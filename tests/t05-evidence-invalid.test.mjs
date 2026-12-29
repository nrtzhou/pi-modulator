import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  runBaselineAndLoaded,
  runPi,
} from "./harness.mjs";
import { installStubTools, stubEnv } from "./t05-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const COMMANDS = [
  "mypy src",
  "ruff check pkg",
  "uv lock --check",
  "pnpm add yaml",
  "pnpm install --frozen-lockfile",
];
const BASE_OUTPUTS = {
  "mypy src": {
    output: "src/loader.py:8: error: Library stubs not installed for \"yaml\"  [import-untyped]\n",
    exitCode: 1,
  },
  "ruff check pkg": {
    output: "pkg/__init__.py:1:18: F401 `.api.Client` imported but unused\nFound 1 error.\n",
    exitCode: 1,
  },
  "uv lock --check": {
    output: "error: The lockfile at `uv.lock` needs to be updated, but `--check` was provided.\n",
    exitCode: 1,
  },
  "pnpm add yaml": {
    output: "ERR_PNPM_ADDING_TO_ROOT Running this command will add the dependency to the workspace root\n",
    exitCode: 1,
  },
  "pnpm install --frozen-lockfile": {
    output: "Error: ERR_PNPM_OUTDATED_LOCKFILE\n\n  × installing dependencies\n",
    exitCode: 1,
  },
};

function toolResponses(timeout = false) {
  return [
    ...COMMANDS.map((command) => ({
      kind: "toolCalls",
      calls: [{ name: "bash", args: timeout ? { command, timeout: 1 } : { command } }],
    })),
    { kind: "text", text: QUESTION },
    { kind: "text", text: SENTINEL },
  ];
}

function mapOutputs(transform) {
  const entries = {};
  for (const [key, value] of Object.entries(BASE_OUTPUTS)) {
    entries[key] = { output: transform(value.output), exitCode: value.exitCode };
  }
  return stubEnv(entries);
}

test("T05 rules: sensitive content in any target result suppresses the whole draft for all five IDs", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["mypy", "ruff", "uv", "pnpm"]);
    const env = mapOutputs((output) => `${output}token=${"ghp_" + "a".repeat(24)}\n`);
    const responses = toolResponses();
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.providerRequests.length, COMMANDS.length + 1);
  } finally {
    project.cleanup();
  }
});

test("T05 rules: truncated output is rejected as incomplete evidence for all five IDs", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["mypy", "ruff", "uv", "pnpm"]);
    const entries = {};
    for (const [key, value] of Object.entries(BASE_OUTPUTS)) {
      entries[key] = { ...value, padCount: 70000 };
    }
    const env = stubEnv(entries);
    const responses = toolResponses();
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(finalAssistantText(loaded), QUESTION);
    const probeResults = loaded.probeRecords.filter(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeResults.length, COMMANDS.length);
    for (const result of probeResults) {
      assert.equal(result.details?.truncation?.truncated, true);
    }
  } finally {
    project.cleanup();
  }
});

test("T05 rules: final state conflict after observation blocks delivery for all five IDs", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["mypy", "ruff", "uv", "pnpm"]);
    const env = stubEnv(BASE_OUTPUTS);
    const responses = toolResponses();
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env,
      order: ["product", "interfere"],
      interfere: { flipIsError: true },
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});

test("T05 rules: timed-out executions are rejected for all five IDs", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["mypy", "ruff", "uv", "pnpm"]);
    const env = { ...stubEnv(BASE_OUTPUTS), T05_STUB_SLEEP_MS: "2000" };
    const responses = toolResponses(true);
    const loaded = runPi(project, { responses, env, product: true });
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.providerRequests.length, COMMANDS.length + 1);
    const probeResults = loaded.probeRecords.filter(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeResults.length, COMMANDS.length);
    for (const result of probeResults) {
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent, undefined);
      assert.match(result.content?.[0]?.text ?? "", /Command timed out after 1 seconds/);
    }
  } finally {
    project.cleanup();
  }
});

test("T05 rules: cancelled runs stay silent for all five IDs", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["mypy", "ruff", "uv", "pnpm"]);
    const env = stubEnv(BASE_OUTPUTS);
    for (const command of COMMANDS) {
      const responses = [
        { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ];
      const loaded = runPi(project, {
        responses,
        env,
        product: true,
        interfere: { abortInToolResult: true },
      });
      assert.equal(loaded.status, 0, `${command}: ${loaded.stderr}`);
      assert.equal(contextEditEntries(loaded).length, 0, `${command} should stay silent after cancellation`);
    }
  } finally {
    project.cleanup();
  }
});
