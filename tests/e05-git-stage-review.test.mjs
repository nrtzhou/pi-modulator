import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  findHintBlocksInRequest,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun, writeCommandStub } from "./t09-helpers.mjs";
import {
  createCleanRepo,
  E05_HINT,
  QUESTION,
  runPairedWithReset,
  SENTINEL,
} from "./t11-helpers.mjs";

test("E05 git-stage-review: broad add after visible dirty status hits without inferring indexed files", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -A" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'change\\n' >> tracked.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -A tracked.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'unknown\\n' > other.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -A" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git diff --cached" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -A" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git commit -q -m staged" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'more\\n' >> tracked.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add --all" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, createCleanRepo, {
      responses,
      env: {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "diff.mnemonicPrefix",
        GIT_CONFIG_VALUE_0: "true",
      },
    });
    const edits = assertHintDeliveries(baseline, loaded, [E05_HINT, E05_HINT]);
    assert.equal(edits.length, 2);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(edits[0].replacement.content.at(-1).text.includes("tracked.txt"), false);
    assert.equal(edits[1].replacement.content.at(-1).text.includes("other.txt"), false);
    assert.equal(edits[0].replacement.content.at(-1).text, E05_HINT);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[10].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[14].toolResultEntryIds[0]);
    const diffResult = loaded.probeRecords.filter((record) => record.kind === "tool_result")[9];
    assert.equal(diffResult.isError, false);
    assert.match(diffResult.content[0].text, /tracked\.txt/);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 10).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 11).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1).length, 2);
  } finally {
    project.cleanup();
  }
});

test("E05 git-stage-review: clean baseline, path-limited, pre-add checks, failed add and invalid status stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "git", [
      { match: "status --short", output: " M tracked.txt\n", exit: 0 },
      { match: "status --porcelain", output: "", exit: 0 },
      { match: "status -sb", output: "debug\n M tracked.txt\n", exit: 0 },
      { match: "add -A tracked.txt", output: "", exit: 0 },
      { match: "add -n -A", output: "", exit: 0 },
      { match: "add -p", output: "", exit: 0 },
      { match: "add -A", output: "", exit: 0 },
      { match: "add --all", output: "fatal: simulated failure\n", exit: 1 },
    ]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -A tracked.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -n -A" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -p" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -A && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --porcelain" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -A" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add --all" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status -sb" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -A" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assertSilentRun(baseline, loaded);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults.length, 14);
    assert.equal(toolResults[7].isError, false);
    assert.equal(toolResults[11].isError, true);
    assert.equal(toolResults[11].structuredContent?.exit_code, 1);
    assert.equal(toolResults[12].isError, false);
  } finally {
    project.cleanup();
  }
});

test("E05 git-stage-review: untrusted project stays silent even with dirty status before broad add", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add -A" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, untrusted: true });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.probeRecords.find((record) => record.kind === "tool_result").trusted, false);
  } finally {
    project.cleanup();
  }
});
