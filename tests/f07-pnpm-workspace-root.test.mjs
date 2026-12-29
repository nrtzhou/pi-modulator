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
const ROOT_ERROR =
  "ERR_PNPM_ADDING_TO_ROOT Running this command will add the dependency to the workspace root, which might not be what you want - if you really meant it, make it explicit by running this command again with the -w flag (or --workspace-root).\n";
const F07_ENV = stubEnv({
  "pnpm add yaml": { output: ROOT_ERROR, exitCode: 1 },
  "pnpm add": { output: ROOT_ERROR, exitCode: 1 },
  "pnpm add -D yaml": { output: `Error: ${ROOT_ERROR}`, exitCode: 1 },
  "pnpm add -w yaml": { output: ROOT_ERROR, exitCode: 1 },
  "pnpm add --workspace-root yaml": { output: ROOT_ERROR, exitCode: 1 },
  "pnpm add -g yaml": { output: ROOT_ERROR, exitCode: 1 },
  "pnpm add --global yaml": { output: ROOT_ERROR, exitCode: 1 },
  "pnpm add network": {
    output: "Error: ERR_PNPM_FETCH_404 GET https://registry.example/yaml: Not Found - 404\n",
    exitCode: 1,
  },
  "pnpm add generic": {
    output: "Error: ERR_PNPM_NO_MATCHING_VERSION No matching version found for yaml@^99\n",
    exitCode: 1,
  },
  "pnpm install": { output: ROOT_ERROR, exitCode: 1 },
  "pnpm add clean-exit": { output: ROOT_ERROR, exitCode: 0 },
  "pnpm add --help": { output: ROOT_ERROR, exitCode: 1 },
  "pnpm add doc": { output: "See ERR_PNPM_ADDING_TO_ROOT in the documentation\n", exitCode: 1 },
  "pnpm add rewritten": { output: ROOT_ERROR, exitCode: 1 },
});

const COMMANDS = [
  "pnpm add yaml",
  "pnpm add yaml",
  "pnpm add -D yaml",
  "pnpm add -w yaml",
  "pnpm add --workspace-root yaml",
  "pnpm add -g yaml",
  "pnpm add --global yaml",
  "pnpm add network",
  "pnpm add generic",
  "pnpm install",
  "pnpm add clean-exit",
  "pnpm add --help",
  "pnpm add doc",
  "pnpm add yaml && echo done",
  "set -o pipefail; pnpm add yaml | cat",
  "pnpm add $DEP",
];

test("F07 pnpm-workspace-root: root add error hit, adjacent silence, duplicate suppression and workflow parity with real Pi 1.12.0", () => {
  assertPiBaseline();
  assertHintWithinLimit(T05_HINTS.F07);
  const project = createProject();
  try {
    installStubTools(project, ["pnpm"]);
    const responses = [
      ...COMMANDS.map((command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] })),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env: { ...F07_ENV, DEP: "" },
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
    assert.equal(edits.length, 2);
    for (const edit of edits) {
      assert.equal(edit.replacement.content.length, 2);
      assert.deepEqual(edit.replacement.content.at(-1), { type: "text", text: T05_HINTS.F07 });
    }
    const loadedProbeTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedProbeTurnEnds[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, loadedProbeTurnEnds[2].toolResultEntryIds[0]);
    assert.equal(loadedProbeTurnEnds[0].toolResults[0].toolName, "bash");
    assert.equal(loadedProbeTurnEnds[0].toolResults[0].isError, true);

    const probeBashResults = loaded.probeRecords.filter(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeBashResults[0].structuredContent?.exit_code, 1);
    assert.match(probeBashResults[0].structuredContent?.output ?? "", /ERR_PNPM_ADDING_TO_ROOT/);
    assert.match(probeBashResults[2].structuredContent?.output ?? "", /^Error: ERR_PNPM_ADDING_TO_ROOT/);

    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));

    for (let requestIndex = 0; requestIndex < loaded.providerRequests.length; requestIndex += 1) {
      const hints = findHintBlocksInRequest(loaded, requestIndex);
      if (requestIndex === 0) assert.equal(hints.length, 0);
      else if (requestIndex <= 2) assert.equal(hints.length, 1);
      else {
        assert.equal(hints.length, 2);
        assert.deepEqual(hints.map((entry) => entry.hints), [
          [{ type: "text", text: T05_HINTS.F07 }],
          [{ type: "text", text: T05_HINTS.F07 }],
        ]);
      }
    }
  } finally {
    project.cleanup();
  }
});

test("F07 pnpm-workspace-root: rewritten arguments and untrusted projects stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["pnpm"]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pnpm add yaml" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const rewritten = runPi(project, {
      responses,
      env: F07_ENV,
      product: true,
      interfere: { rewriteCommand: "pnpm add rewritten" },
    });
    assert.equal(rewritten.status, 0, rewritten.stderr);
    assert.equal(contextEditEntries(rewritten).length, 0);
    assert.equal(finalAssistantText(rewritten), QUESTION);
    const rewrittenProbeResult = rewritten.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(rewrittenProbeResult.input.command, "pnpm add rewritten");
    assert.equal(rewrittenProbeResult.isError, true);

    const untrusted = runPi(project, { responses, env: F07_ENV, product: true, untrusted: true });
    assert.equal(untrusted.status, 0, untrusted.stderr);
    assert.equal(contextEditEntries(untrusted).length, 0);
    assert.equal(finalAssistantText(untrusted), QUESTION);
  } finally {
    project.cleanup();
  }
});
