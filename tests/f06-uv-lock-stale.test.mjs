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
const CHECK_DIAG =
  "error: The lockfile at `uv.lock` needs to be updated, but `--check` was provided.\n";
const LOCKED_DIAG =
  "error: The lockfile at `uv.lock` needs to be updated, but `--locked` was provided.\n";
const F06_ENV = stubEnv({
  "uv lock --check": { output: CHECK_DIAG, exitCode: 1 },
  "uv sync --locked": { output: LOCKED_DIAG, exitCode: 1 },
  "uv run --locked python script.py": { output: LOCKED_DIAG, exitCode: 1 },
  "uv lock --check --offline": { output: LOCKED_DIAG, exitCode: 1 },
  "uv sync --locked --offline": { output: CHECK_DIAG, exitCode: 1 },
  "uv sync --offline": { output: LOCKED_DIAG, exitCode: 1 },
  "uv lock --offline": { output: CHECK_DIAG, exitCode: 1 },
  "uv run python script.py --locked": { output: LOCKED_DIAG, exitCode: 1 },
  "uv run --offline --locked python script.py": { output: LOCKED_DIAG, exitCode: 1 },
  "uv add --locked pkg": { output: LOCKED_DIAG, exitCode: 1 },
  "uv lock --check --help": { output: CHECK_DIAG, exitCode: 1 },
  "uv lock --check zero-exit": { output: CHECK_DIAG, exitCode: 0 },
  "uv lock --check otherlock": {
    output: "error: The lockfile at `other.lock` needs to be updated, but `--check` was provided.\n",
    exitCode: 1,
  },
  "uv lock --check wrong-flag": {
    output: "error: The lockfile at `uv.lock` needs to be updated, but `--frozen` was provided.\n",
    exitCode: 1,
  },
  "uv lock": { output: CHECK_DIAG, exitCode: 1 },
  "uv lock --check rewritten": { output: CHECK_DIAG, exitCode: 1 },
});

const COMMANDS = [
  "uv lock --check",
  "uv lock --check",
  "uv sync --locked",
  "uv run --locked python script.py",
  "uv lock --check --offline",
  "uv sync --locked --offline",
  "uv sync --offline",
  "uv lock --offline",
  "uv run python script.py --locked",
  "uv run --offline --locked python script.py",
  "uv add --locked pkg",
  "uv lock --check --help",
  "uv lock --check zero-exit",
  "uv lock --check otherlock",
  "uv lock --check wrong-flag",
  "uv lock --check && echo done",
  "set -o pipefail; uv lock --check | cat",
  "uv lock $FLAG",
];

test("F06 uv-lock-stale: option-matched hit, mismatched diagnoses silence, duplicate suppression and workflow parity with real Pi 1.12.0", () => {
  assertPiBaseline();
  assertHintWithinLimit(T05_HINTS.F06);
  const project = createProject();
  try {
    installStubTools(project, ["uv"]);
    const responses = [
      ...COMMANDS.map((command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] })),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env: { ...F06_ENV, FLAG: "" },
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
      assert.deepEqual(edit.replacement.content.at(-1), { type: "text", text: T05_HINTS.F06 });
    }
    const loadedProbeTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedProbeTurnEnds[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, loadedProbeTurnEnds[2].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, loadedProbeTurnEnds[3].toolResultEntryIds[0]);
    assert.equal(loadedProbeTurnEnds[0].toolResults[0].toolName, "bash");
    assert.equal(loadedProbeTurnEnds[0].toolResults[0].isError, true);

    const probeBashResults = loaded.probeRecords.filter(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeBashResults[0].structuredContent?.exit_code, 1);
    assert.match(probeBashResults[0].structuredContent?.output ?? "", /`--check` was provided/);
    assert.match(probeBashResults[2].structuredContent?.output ?? "", /`--locked` was provided/);
    assert.equal(probeBashResults[12].structuredContent?.exit_code, 0);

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
          [{ type: "text", text: T05_HINTS.F06 }],
          [{ type: "text", text: T05_HINTS.F06 }],
          [{ type: "text", text: T05_HINTS.F06 }],
        ]);
      }
    }
  } finally {
    project.cleanup();
  }
});

test("F06 uv-lock-stale: rewritten arguments and untrusted projects stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["uv"]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "uv lock --check" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const rewritten = runPi(project, {
      responses,
      env: F06_ENV,
      product: true,
      interfere: { rewriteCommand: "uv lock --check rewritten" },
    });
    assert.equal(rewritten.status, 0, rewritten.stderr);
    assert.equal(contextEditEntries(rewritten).length, 0);
    assert.equal(finalAssistantText(rewritten), QUESTION);
    const rewrittenProbeResult = rewritten.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(rewrittenProbeResult.input.command, "uv lock --check rewritten");
    assert.equal(rewrittenProbeResult.isError, true);

    const untrusted = runPi(project, { responses, env: F06_ENV, product: true, untrusted: true });
    assert.equal(untrusted.status, 0, untrusted.stderr);
    assert.equal(contextEditEntries(untrusted).length, 0);
    assert.equal(finalAssistantText(untrusted), QUESTION);
  } finally {
    project.cleanup();
  }
});
