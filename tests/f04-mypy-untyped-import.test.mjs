import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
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
const STUB_OUTPUTS = {
  "mypy src":
    "src/loader.py:8: error: Library stubs not installed for \"yaml\"  [import-untyped]\n",
  "mypy": "src/loader.py:8: error: Library stubs not installed for \"yaml\"  [import-untyped]\n",
  "mypy rewritten":
    "src/loader.py:8: error: Library stubs not installed for \"yaml\"  [import-untyped]\n",
  "mypy missing":
    "src/a.py:1: error: Cannot find implementation or library stub for module named \"missing\"  [import-not-found]\n",
  "mypy missing-untyped":
    "src/a.py:1: error: Cannot find implementation or library stub for module named \"missing\"  [import-untyped]\n",
  "python3 -m mypy src":
    "src/loader.py:8: error: Skipping analyzing \"yaml\": module is installed, but missing library stubs or py.typed marker  [import-untyped]\n",
  "mypy clean":
    "src/loader.py:8: error: Library stubs not installed for \"yaml\"  [import-untyped]\n",
  "mypy --help":
    "src/loader.py:8: error: Library stubs not installed for \"yaml\"  [import-untyped]\n",
  "mypy other":
    "src/a.py:1: error: Incompatible return value type (got \"int\", expected \"str\")  [return-value]\n",
  "mypy wrong-exit":
    "src/loader.py:8: error: Library stubs not installed for \"yaml\"  [import-untyped]\n",
};
const EXIT_CODES = {
  "mypy src": 1,
  "mypy": 1,
  "mypy rewritten": 1,
  "mypy missing": 1,
  "mypy missing-untyped": 1,
  "python3 -m mypy src": 1,
  "mypy clean": 0,
  "mypy --help": 1,
  "mypy other": 1,
  "mypy wrong-exit": 0,
};

function withExitCodes(map) {
  const result = {};
  for (const [key, output] of Object.entries(map)) {
    result[key] = { output, exitCode: EXIT_CODES[key] ?? 0 };
  }
  return result;
}

const F04_ENV = stubEnv(withExitCodes(STUB_OUTPUTS));

test("F04 mypy-untyped-import: hit, adjacent silent cases, duplicate suppression and workflow parity with real Pi 1.12.0", () => {
  assertPiBaseline();
  assertHintWithinLimit(T05_HINTS.F04);
  const project = createProject();
  try {
    writeFileSync(join(project.projectDir, "sample.txt"), "hello\n");
    installStubTools(project, ["mypy", "python3"]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "sample.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy src" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy src" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "python3 -m mypy src" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy missing" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy missing-untyped" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy clean" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy --help" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy src && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "set -o pipefail; mypy src | cat" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy $SELECTOR" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy other" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy wrong-exit" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: { ...F04_ENV, SELECTOR: "" } });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 14);
    assert.equal(loaded.providerRequests.length, 14);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 2);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: T05_HINTS.F04 });
    assert.deepEqual(edits[1].replacement.content.at(-1), { type: "text", text: T05_HINTS.F04 });
    assert.equal(edits[0].replacement.content.length, 2);
    assert.equal(edits[1].replacement.content.length, 2);

    const loadedProbeTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedProbeTurnEnds[1].toolResultEntryIds[0]);
    assert.equal(loadedProbeTurnEnds[1].toolResults[0].toolName, "bash");
    assert.equal(loadedProbeTurnEnds[1].toolResults[0].isError, true);
    assert.equal(edits[1].targetId, loadedProbeTurnEnds[3].toolResultEntryIds[0]);
    assert.equal(loadedProbeTurnEnds[3].toolResults[0].isError, true);
    const probeBashResults = loaded.probeRecords.filter(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeBashResults.length, 12);
    assert.equal(probeBashResults[0].structuredContent?.exit_code, 1);
    assert.match(probeBashResults[0].structuredContent?.output ?? "", /\[import-untyped\]/);
    assert.equal(probeBashResults[2].structuredContent?.exit_code, 1);
    assert.match(probeBashResults[2].structuredContent?.output ?? "", /Skipping analyzing/);

    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));

    for (let requestIndex = 0; requestIndex < loaded.providerRequests.length; requestIndex += 1) {
      const hints = findHintBlocksInRequest(loaded, requestIndex);
      if (requestIndex <= 1) assert.equal(hints.length, 0, `request ${requestIndex} should have no hint`);
      else if (requestIndex <= 3) {
        assert.equal(hints.length, 1, `request ${requestIndex} should carry only the first hit hint`);
        assert.deepEqual(hints[0].hints, [{ type: "text", text: T05_HINTS.F04 }]);
      } else {
        assert.equal(hints.length, 2, `request ${requestIndex} should carry exactly two distinct hit hints`);
        assert.deepEqual(hints.map((entry) => entry.hints), [
          [{ type: "text", text: T05_HINTS.F04 }],
          [{ type: "text", text: T05_HINTS.F04 }],
        ]);
      }
    }
  } finally {
    project.cleanup();
  }
});

test("F04 mypy-untyped-import: rewritten arguments and untrusted projects stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["mypy"]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mypy src" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const rewritten = runPi(project, {
      responses,
      env: F04_ENV,
      product: true,
      interfere: { rewriteCommand: "mypy rewritten" },
    });
    assert.equal(rewritten.status, 0, rewritten.stderr);
    assert.equal(contextEditEntries(rewritten).length, 0);
    assert.equal(finalAssistantText(rewritten), QUESTION);
    const rewrittenProbeResult = rewritten.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(rewrittenProbeResult.input.command, "mypy rewritten");
    assert.equal(rewrittenProbeResult.isError, true);

    const untrusted = runPi(project, { responses, env: F04_ENV, product: true, untrusted: true });
    assert.equal(untrusted.status, 0, untrusted.stderr);
    assert.equal(contextEditEntries(untrusted).length, 0);
    assert.equal(finalAssistantText(untrusted), QUESTION);
  } finally {
    project.cleanup();
  }
});
