import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
  runPi,
} from "./harness.mjs";
import { assertHintWithinLimit, installStubTools, stubEnv, T05_HINTS } from "./t05-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const CONCISE_INIT =
  "pkg/__init__.py:1:18: F401 `.api.Client` imported but unused\nFound 1 error.\n";
const FULL_INIT =
  "F401 `.api.Client` imported but unused\n --> pkg/__init__.py:2:18\n  |\nFound 1 error.\n";
const OTHER_F401 = "other.py:1:1: F401 `x` imported but unused\nFound 1 error.\n";
const F05_ENV = stubEnv({
  "ruff check pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check --output-format full pkg": { output: FULL_INIT, exitCode: 1 },
  "uv run ruff check pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check other": { output: OTHER_F401, exitCode: 1 },
  "ruff check mixed": {
    output: `${OTHER_F401}pkg/__init__.py:2:1: E501 line too long\n`,
    exitCode: 1,
  },
  "ruff check separated": {
    output: "F401 `x` imported but unused\n\n --> pkg/__init__.py:1:1\n",
    exitCode: 1,
  },
  "ruff check nearby": {
    output: "F401 `x` imported but unused\n --> other.py:1:1\npkg/__init__.py:2:18: E501 line too long\n",
    exitCode: 1,
  },
  "ruff check --fix pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check --fix-only pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check --add-noqa pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check --diff pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check --statistics pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check --watch pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check -w pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check clean-exit": { output: CONCISE_INIT, exitCode: 0 },
  "ruff check exit-two": { output: CONCISE_INIT, exitCode: 2 },
  "ruff check --help": { output: CONCISE_INIT, exitCode: 1 },
  "ruff format pkg": { output: CONCISE_INIT, exitCode: 1 },
  "ruff check rewritten": { output: CONCISE_INIT, exitCode: 1 },
});

const COMMANDS = [
  "ruff check pkg",
  "ruff check pkg",
  "ruff check --output-format full pkg",
  "uv run ruff check pkg",
  "ruff check other",
  "ruff check mixed",
  "ruff check separated",
  "ruff check nearby",
  "ruff check --fix pkg",
  "ruff check --fix-only pkg",
  "ruff check --add-noqa pkg",
  "ruff check --diff pkg",
  "ruff check --statistics pkg",
  "ruff check --watch pkg",
  "ruff check -w pkg",
  "ruff check clean-exit",
  "ruff check exit-two",
  "ruff check --help",
  "ruff format pkg",
  "ruff check pkg && echo done",
  "set -o pipefail; ruff check pkg | cat",
  "ruff check $TARGET",
];

test("F05 ruff-package-export: hit formats, adjacent diagnostics silence, duplicate suppression and workflow parity with real Pi 1.12.0", () => {
  assertPiBaseline();
  assertHintWithinLimit(T05_HINTS.F05);
  const project = createProject();
  try {
    installStubTools(project, ["ruff", "uv"]);
    const responses = [
      ...COMMANDS.map((command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] })),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env: { ...F05_ENV, TARGET: "" },
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, COMMANDS.length + 1);
    assert.equal(loaded.providerRequests.length, COMMANDS.length + 1);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 3);
    for (const edit of edits) {
      assert.equal(edit.replacement.content.length, 2);
      assert.deepEqual(edit.replacement.content.at(-1), { type: "text", text: T05_HINTS.F05 });
    }
    const loadedProbeTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedProbeTurnEnds[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, loadedProbeTurnEnds[2].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, loadedProbeTurnEnds[3].toolResultEntryIds[0]);
    assert.equal(loadedProbeTurnEnds[0].toolResults[0].isError, true);
    assert.equal(loadedProbeTurnEnds[2].toolResults[0].isError, true);
    assert.equal(loadedProbeTurnEnds[3].toolResults[0].toolName, "bash");

    const probeBashResults = loaded.probeRecords.filter(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeBashResults[0].structuredContent?.exit_code, 1);
    assert.match(probeBashResults[0].structuredContent?.output ?? "", /__init__\.py.*F401 .*imported but unused/);
    assert.equal(probeBashResults[16].structuredContent?.exit_code, 2);

    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));

    for (let requestIndex = 0; requestIndex < loaded.providerRequests.length; requestIndex += 1) {
      const hints = findHintBlocksInRequest(loaded, requestIndex);
      if (requestIndex === 0) assert.equal(hints.length, 0);
      else if (requestIndex <= 2) assert.equal(hints.length, 1);
      else if (requestIndex === 3) assert.equal(hints.length, 2);
      else {
        assert.equal(hints.length, 3);
        assert.deepEqual(hints.map((entry) => entry.hints), [
          [{ type: "text", text: T05_HINTS.F05 }],
          [{ type: "text", text: T05_HINTS.F05 }],
          [{ type: "text", text: T05_HINTS.F05 }],
        ]);
      }
    }
  } finally {
    project.cleanup();
  }
});

test("F05 ruff-package-export: rewritten arguments and untrusted projects stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["ruff"]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "ruff check pkg" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const rewritten = runPi(project, {
      responses,
      env: F05_ENV,
      product: true,
      interfere: { rewriteCommand: "ruff check rewritten" },
    });
    assert.equal(rewritten.status, 0, rewritten.stderr);
    assert.equal(contextEditEntries(rewritten).length, 0);
    assert.equal(finalAssistantText(rewritten), QUESTION);
    const rewrittenProbeResult = rewritten.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(rewrittenProbeResult.input.command, "ruff check rewritten");
    assert.equal(rewrittenProbeResult.isError, true);

    const untrusted = runPi(project, { responses, env: F05_ENV, product: true, untrusted: true });
    assert.equal(untrusted.status, 0, untrusted.stderr);
    assert.equal(contextEditEntries(untrusted).length, 0);
    assert.equal(finalAssistantText(untrusted), QUESTION);
  } finally {
    project.cleanup();
  }
});
