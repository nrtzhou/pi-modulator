import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun, writeCommandStub } from "./t09-helpers.mjs";
import {
  createCleanRepo,
  createConflictRepo,
  e03BaseHint,
  e04Hint,
  QUESTION,
  runPairedWithReset,
  SENTINEL,
} from "./t11-helpers.mjs";

test("E03/E04 git status: unmerged takes precedence over mixed index and duplicates stay suppressed", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const cwd = createConflictRepo(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --porcelain=v2" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --porcelain" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    const expected = e03BaseHint("shared.txt");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 1);
    assert.match(edits[0].replacement.content[0].text, /^u UU /m);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[0].toolResultEntryIds[0]);
    for (const turn of turnEnds.slice(0, 3)) {
      assert.equal(turn.toolResults[0].toolName, "bash");
      assert.equal(turn.toolResults[0].isError, false);
    }
    assert.equal(existsSync(join(cwd, "shared.txt")), true);
  } finally {
    project.cleanup();
  }
});

test("E03 git status: mixed and single-kind ordinary changes stay silent while mixed index hits once", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'untracked\\n' > note.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --porcelain" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add note.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status -sb" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'tracked\\n' > tracked.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'other\\n' > other.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --porcelain=v2" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, createCleanRepo, { responses });
    const edits = assertHintDeliveries(baseline, loaded, [e04Hint(1, 1), e04Hint(1, 2)]);
    assert.equal(edits.length, 2);
    assert.match(edits[0].replacement.content[0].text, /A  note\.txt/);
    assert.match(edits[0].replacement.content[1].text, /来源不同/);
    assert.equal(edits[0].replacement.content.at(-1).text.includes("tracked.txt"), false);
    assert.match(edits[1].replacement.content[0].text, /^\? other\.txt$/m);
    assert.equal(edits[1].replacement.content.at(-1).text, e04Hint(1, 2));
    assert.equal(edits[1].replacement.content.at(-1).text.includes("tracked.txt"), false);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[6].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[9].toolResultEntryIds[0]);
    assert.equal(contextEditEntries(baseline).length, 0);
  } finally {
    project.cleanup();
  }
});

test("E03/E04 git status: unknown formats, non-short status, failed/compound commands and rewritten results stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "git", [
      { match: "status --short", output: "debug\nUU conflict\n", exit: 0 },
      { match: "status --porcelain", output: "debug\nA  draft\n?? note\n", exit: 0 },
      { match: "status -s", output: "UU conflict\n", exit: 1 },
      { match: "status --short && echo done", output: "UU conflict\n", exit: 0 },
      { match: "status", output: "UU conflict\n", exit: 0 },
      { match: "status --porcelain=v2", output: "u UU N... missing fields\n", exit: 0 },
      { match: "status -sb", output: "!! UU ignored\n", exit: 0 },
      { match: "status --short --ignored", output: "UU conflict\n", exit: 0 },
      { match: "status --porcelain=v1", output: "U  invalid\n", exit: 0 },
    ]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --porcelain" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status -s" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --porcelain=v2" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status -sb" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short --ignored" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --porcelain=v1" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assertSilentRun(baseline, loaded);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults.length, 9);
    assert.equal(toolResults[2].isError, true);
    assert.equal(toolResults[2].structuredContent?.exit_code, 1);
  } finally {
    project.cleanup();
  }
});

test("E03/E04 git status: untrusted project and rewritten observation stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    createConflictRepo(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const untrusted = runBaselineAndLoaded(project, { responses, untrusted: true });
    assertSilentRun(untrusted.baseline, untrusted.loaded);
    assert.equal(untrusted.loaded.probeRecords.find((record) => record.kind === "tool_result").trusted, false);

    const rewritten = runBaselineAndLoaded(project, {
      responses,
      interfere: { rewriteCommand: "git status --porcelain=v2", rewriteOnce: true },
    });
    assert.equal(contextEditEntries(rewritten.baseline).length, 0);
    assert.equal(contextEditEntries(rewritten.loaded).length, 0);
    assert.deepEqual(normalizedProviderRequests(rewritten.loaded, true), normalizedProviderRequests(rewritten.baseline, true));
    assert.deepEqual(normalizedOriginalEvents(rewritten.loaded), normalizedOriginalEvents(rewritten.baseline));
  } finally {
    project.cleanup();
  }
});
