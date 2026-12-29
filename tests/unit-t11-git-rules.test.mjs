import assert from "node:assert/strict";
import test from "node:test";
import { parseGitStatusCommand, parseGitStatusOutput } from "../src/git-status.ts";
import { parseDiff3ConflictMarkers } from "../src/rules/diff3-conflict.ts";
import { parseGitCleanPreviewCommand, parseGitCleanPreviewTargets } from "../src/rules/git-clean-preview.ts";
import { E04_RULE_ID, E04_UPSTREAM_ID, evaluateGitMixedIndex } from "../src/rules/git-mixed-index.ts";
import { E03_RULE_ID, E03_UPSTREAM_ID, evaluateGitUnmerged } from "../src/rules/git-unmerged.ts";
import { E05_HINT, E05_RULE_ID, evaluateGitStageReview } from "../src/rules/git-stage-review.ts";
import { isHintWithinLimit } from "../src/limits.ts";

const HASH = "9".repeat(40);
const HASH64 = "a".repeat(64);

test("T11 git status parser: short and porcelain v1/v2 classify staged, unstaged, untracked and unmerged entries", () => {
  for (const command of [
    ["git", "status", "--short"],
    ["git", "status", "-s"],
    ["git", "status", "-sb"],
    ["git", "status", "-bs"],
    ["git", "status", "--short", "--branch"],
    ["git", "status", "--porcelain"],
    ["git", "status", "--porcelain=v1"],
    ["git", "status", "--porcelain=v1", "-b"],
    ["git", "status", "--porcelain=v2"],
    ["git", "status", "--porcelain=v2", "--branch"],
  ]) {
    assert.notEqual(parseGitStatusCommand(command), null, command.join(" "));
  }
  for (const command of [
    ["git", "status"],
    ["git", "status", "--long"],
    ["git", "status", "-s", "--porcelain=v2"],
    ["git", "status", "-s", "--ignored"],
    ["git", "status", "-z"],
    ["git", "status", "--help"],
    ["git", "-c", "color.ui=false", "status", "-s"],
    ["git", "diff"],
  ]) {
    assert.equal(parseGitStatusCommand(command), null, command.join(" "));
  }

  const short = parseGitStatusOutput("short", "## main\nA  draft\nMM edit\n m vendor/lib\n ? vendor/other\n?? note\n!! ignored\n");
  assert.notEqual(short, null);
  assert.equal(short.hasChanges, true);
  assert.equal(short.unmergedPaths.length, 0);
  assert.equal(short.stagedCount, 2);
  assert.equal(short.unstagedCount, 3);
  assert.equal(short.untrackedCount, 1);

  for (const xy of ["DD", "AU", "UD", "UA", "DU", "AA", "UU"]) {
    const parsed = parseGitStatusOutput("porcelain-v1", `${xy} conflict\nM  staged\n?? note\n`);
    assert.notEqual(parsed, null, xy);
    assert.deepEqual(parsed.unmergedPaths, ["conflict"], xy);
    assert.equal(parsed.stagedCount, 1, xy);
    assert.equal(parsed.untrackedCount, 1, xy);
  }
  assert.deepEqual(parseGitStatusOutput("short", " M tracked.txt\n")?.unmergedPaths, []);
  assert.equal(parseGitStatusOutput("short", "!! UU ignored\n")?.hasChanges, false);
  assert.equal(parseGitStatusOutput("short", "")?.hasChanges, false);

  const v1Rename = parseGitStatusOutput("porcelain-v1", "R  old -> new\n");
  assert.equal(v1Rename?.stagedCount, 1);
  assert.equal(v1Rename?.unstagedCount, 0);

  const v2 = parseGitStatusOutput(
    "porcelain-v2",
    [
      "# branch.oid 1234567",
      "# branch.head main",
      `1 A. N... 100644 100644 100644 ${HASH} ${HASH} draft.txt`,
      `2 R. N... 100644 100644 100644 ${HASH} ${HASH} R100 new.txt\told.txt`,
      "? note.txt",
      "! ignored.txt",
    ].join("\n"),
  );
  assert.notEqual(v2, null);
  assert.equal(v2.mode, "porcelain-v2");
  assert.equal(v2.stagedCount, 2);
  assert.equal(v2.untrackedCount, 1);
  assert.equal(v2.unmergedPaths.length, 0);

  const v2Conflict = parseGitStatusOutput(
    "porcelain-v2",
    `u UU N... 100644 100644 100644 100644 ${HASH} ${HASH} ${HASH} with space.txt\n? note.txt\n`,
  );
  assert.deepEqual(v2Conflict?.unmergedPaths, ["with space.txt"]);
  const v2Conflict64 = parseGitStatusOutput(
    "porcelain-v2",
    `u AA N... 100644 100644 100644 100644 ${HASH64} ${HASH64} ${HASH64} added.txt`,
  );
  assert.deepEqual(v2Conflict64?.unmergedPaths, ["added.txt"]);
});

test("T11 git status parser: mixed output, unknown markers and malformed porcelain stay silent", () => {
  const invalid = [
    ["short", "debug\nUU conflict\n"],
    ["short", "warning: UU conflict\n"],
    ["short", "UU\n"],
    ["short", "U  invalid\n"],
    ["short", " M valid\nUU conflict extra\nbad line\n"],
    ["porcelain-v1", "?? \n"],
    ["porcelain-v1", "UU conflict\n\nunknown\n"],
    ["porcelain-v2", "# unknown header\n"],
    ["porcelain-v2", "1 XX N... 100644 100644 100644 hash hash path\n"],
    ["porcelain-v2", "1 M. N... 100644 100644 100644 short hash path\n"],
    ["porcelain-v2", "2 R. N... 100644 bad hash hash path\n"],
    ["porcelain-v2", "u UU N... 100644 100644 100644 100644 hash hash hash\n"],
    ["porcelain-v2", "u UU N... 100644 100644 100644 100644 hash hash hash path\n"],
    ["porcelain-v2", "u MM N... 100644 100644 100644 100644 " + `${HASH} ${HASH} ${HASH} path\n`],
    ["porcelain-v2", "UU path\n"],
    ["porcelain-v2", "# branch.head main\n? \n"],
    ["porcelain-v2", "debug\n"],
  ];
  for (const [mode, output] of invalid) {
    assert.equal(parseGitStatusOutput(mode, output), null, `${mode}: ${JSON.stringify(output)}`);
  }
});

test("T11 git clean preview parser: English and Chinese target lines only, dry-run forms and unknown formats", () => {
  for (const command of [
    ["git", "clean", "-n"],
    ["git", "clean", "-nd"],
    ["git", "clean", "-ndx"],
    ["git", "clean", "-ndX", "-f"],
    ["git", "clean", "--dry-run", "-d"],
    ["git", "clean", "-n", "--", "dir"],
    ["git", "clean", "-nd", "scratch.txt"],
  ]) {
    assert.equal(parseGitCleanPreviewCommand(command), true, command.join(" "));
  }
  for (const command of [
    ["git", "clean"],
    ["git", "clean", "-fd"],
    ["git", "clean", "-f", "-d"],
    ["git", "clean", "-i"],
    ["git", "clean", "-ni"],
    ["git", "clean", "-e", "*.log", "-nd"],
    ["git", "clean", "--force", "-n"],
    ["git", "clean", "-nd", "--help"],
  ]) {
    assert.equal(parseGitCleanPreviewCommand(command), false, command.join(" "));
  }
  assert.deepEqual(parseGitCleanPreviewTargets("Would remove a\nWould remove dir/\n"), ["a", "dir/"]);
  assert.deepEqual(parseGitCleanPreviewTargets("将删除 dir/\n将删除 scratch.txt\n"), ["dir/", "scratch.txt"]);
  for (const output of [
    "",
    "warning: Would remove a\n",
    "Would remove\n",
    "Would remove a\nSkipping repository nested\n",
    "Would remove a\n\nWeird line\n",
    "Removing a\n",
  ]) {
    assert.equal(parseGitCleanPreviewTargets(output), null, JSON.stringify(output));
  }
});

function syntheticStatusTurn(command, output, overrides = {}) {
  return {
    targetEntryId: "entry",
    messageEntryId: "message",
    toolCallId: "call",
    toolName: "bash",
    input: { command },
    inputKey: JSON.stringify({ command }),
    contentBlocks: [{ type: "text", text: output }],
    details: undefined,
    structured: { output, exit_code: 0 },
    isError: false,
    durationMs: 1,
    exitCode: 0,
    bashOutput: output,
    timeoutSeconds: undefined,
    branch: [],
    contextEntries: [],
    contextMessages: [],
    priorHistory: [],
    ...overrides,
  };
}

test("T11 git rules: E03 outranks E04 on the same status and fixed hints stay within byte limits", () => {
  assert.ok(isHintWithinLimit(E05_HINT));
  const unmerged = syntheticStatusTurn("git status --short", "UU conflict\nM  staged\n?? note\n");
  const e03 = evaluateGitUnmerged(unmerged);
  const e04 = evaluateGitMixedIndex(unmerged);
  assert.notEqual(e03, null);
  assert.equal(e04, null);
  assert.equal(e03.ruleId, E03_RULE_ID);
  assert.equal(e03.upstreamId, E03_UPSTREAM_ID);
  assert.ok(e03.priority > 60);
  assert.ok(isHintWithinLimit(e03.hint));
  assert.ok(e03.hint.startsWith("[pi-modulator · 观察，非工具原文]"));

  const mixed = syntheticStatusTurn("git status --short", "M  staged\n?? note\n");
  const mixedCandidate = evaluateGitMixedIndex(mixed);
  assert.notEqual(mixedCandidate, null);
  assert.equal(mixedCandidate.ruleId, E04_RULE_ID);
  assert.equal(mixedCandidate.upstreamId, E04_UPSTREAM_ID);
  assert.ok(mixedCandidate.priority < e03.priority);
  assert.ok(isHintWithinLimit(mixedCandidate.hint));
  assert.ok(mixedCandidate.hint.startsWith("[pi-modulator · 观察，非工具原文]"));

  const safePath = syntheticStatusTurn("git status --short", "UU src/conflict.ts\n");
  assert.match(evaluateGitUnmerged(safePath).hint, /src\/conflict\.ts/);
  const unsafePath = syntheticStatusTurn("git status --short", "UU .hidden\n");
  assert.match(evaluateGitUnmerged(unsafePath).hint, /显示 1 个未合并路径；/);
  const failed = syntheticStatusTurn("git status --short", "UU conflict\n", { isError: true, exitCode: 1 });
  assert.equal(evaluateGitUnmerged(failed), null);
  const compound = syntheticStatusTurn("git status --short && true", "UU conflict\n");
  assert.equal(evaluateGitUnmerged(compound), null);
});

test("T11 diff3 parser: complete three-way hunks expose base/ours/theirs line ranges and reject partial markers", () => {
  const one = [
    "line1",
    "<<<<<<< HEAD",
    "main line",
    "||||||| base",
    "base line",
    "=======",
    "side line",
    ">>>>>>> side",
    "line3",
  ].join("\n");
  assert.deepEqual(parseDiff3ConflictMarkers(one, 1), [
    {
      ours: { startLine: 3, endLine: 3 },
      base: { startLine: 5, endLine: 5 },
      theirs: { startLine: 7, endLine: 7 },
    },
  ]);
  const withFooter = `${one}\n\n[Showing lines 1-9 of 9. Use offset=5 to continue]`;
  assert.deepEqual(parseDiff3ConflictMarkers(withFooter, 4), [
    {
      ours: { startLine: 6, endLine: 6 },
      base: { startLine: 8, endLine: 8 },
      theirs: { startLine: 10, endLine: 10 },
    },
  ]);
  const two = [
    "<<<<<<< HEAD",
    "ours-a",
    "||||||| base",
    "base-a",
    "=======",
    "theirs-a",
    ">>>>>>> side",
    "middle",
    "<<<<<<< HEAD",
    "ours-b1",
    "ours-b2",
    "||||||| base",
    "base-b1",
    "base-b2",
    "=======",
    "theirs-b1",
    "theirs-b2",
    ">>>>>>> side",
  ].join("\n");
  assert.deepEqual(parseDiff3ConflictMarkers(two, 1), [
    { ours: { startLine: 2, endLine: 2 }, base: { startLine: 4, endLine: 4 }, theirs: { startLine: 6, endLine: 6 } },
    { ours: { startLine: 10, endLine: 11 }, base: { startLine: 13, endLine: 14 }, theirs: { startLine: 16, endLine: 17 } },
  ]);
  const emptySides = ["<<<<<<< HEAD", "||||||| base", "base line", "=======", ">>>>>>> side"].join("\n");
  assert.deepEqual(parseDiff3ConflictMarkers(emptySides, 1), [
    { ours: null, base: { startLine: 3, endLine: 3 }, theirs: null },
  ]);

  for (const text of [
    "",
    "line1\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> side\n",
    "line1\n<<<<<<< HEAD\nours\n||||||| base\nbase\n=======\ntheirs\n",
    "<<<<<<< HEAD\nours\n>>>>>>> side\n",
    "<<<<<<< HEAD\nours\n||||||| base\nbase\n=======\ntheirs\n=======\n>>>>>>> side\n",
    "<<<<<<< HEAD\nours\n>>>>>>> side\n||||||| base\n",
    "=======\n",
    "||||||| stray\n",
    ">>>>>>> stray\n",
    "<<<<<<<< not-a-marker\n>>>>>>> side\n",
  ]) {
    assert.equal(parseDiff3ConflictMarkers(text, 1), null, JSON.stringify(text));
  }
  assert.equal(parseDiff3ConflictMarkers(one, 0), null);
  assert.equal(parseDiff3ConflictMarkers(42, 1), null);
});

function projectedHistory(records) {
  const contextEntries = [];
  const contextMessages = [];
  for (const record of records) {
    const content = record.contentBlocks ?? [{ type: "text", text: record.text }];
    if (record.visible !== false) {
      contextEntries.push({
        sourceEntry: {
          type: "message",
          id: record.entryId,
          message: { role: "toolResult", content },
        },
        messages: [{ role: "toolResult", toolCallId: record.toolCallId, toolName: record.toolName, isError: record.isError, content }],
      });
    } else {
      contextEntries.push({ sourceEntry: { type: "message", id: record.entryId }, messages: [] });
    }
    if (record.projectedCall !== false) {
      contextMessages.push({
        role: "assistant",
        content: [{ type: "toolCall", id: record.toolCallId, name: record.toolName, arguments: record.args }],
      });
    }
    if (record.visible !== false) {
      contextMessages.push({
        role: "toolResult",
        toolCallId: record.toolCallId,
        toolName: record.toolName,
        isError: record.isError,
        content,
      });
    }
  }
  return {
    contextEntries,
    contextMessages,
    priorHistory: records.map((record) => ({
      entryId: record.entryId,
      toolCallId: record.toolCallId,
      toolName: record.toolName,
      isError: record.isError,
      exitCode: record.exitCode,
      facts: [],
      ...(record.targetPath !== undefined ? { targetPath: record.targetPath } : {}),
    })),
  };
}

test("T11 history rules: hidden or rewritten prior projections invalidate E05 baseline and E07 marker evidence", () => {
  const markers = [
    "<<<<<<< HEAD",
    "main",
    "||||||| base",
    "base",
    "=======",
    "side",
    ">>>>>>> side",
  ].join("\n");
  const readRecord = {
    entryId: "read-1",
    toolCallId: "call-read",
    toolName: "read",
    isError: false,
    exitCode: null,
    targetPath: "shared.txt",
    args: { path: "shared.txt" },
    text: markers,
  };
  const status = syntheticStatusTurn("git status --short", "UU shared.txt\n");
  const visibleRead = evaluateGitUnmerged({ ...status, ...projectedHistory([readRecord]) });
  assert.match(visibleRead.hint, /基线 L4、当前侧 L2、传入侧 L6/);
  const hiddenRead = evaluateGitUnmerged({ ...status, ...projectedHistory([{ ...readRecord, visible: false }]) });
  assert.match(hiddenRead.hint, /显示未合并路径 shared\.txt；/);
  assert.equal(hiddenRead.hint.includes("基线"), false);
  const rewrittenRead = evaluateGitUnmerged({
    ...status,
    ...projectedHistory([{ ...readRecord, args: { path: "other.txt" } }]),
  });
  assert.equal(rewrittenRead.hint.includes("基线"), false);

  const priorStatus = {
    entryId: "status-1",
    toolCallId: "call-status",
    toolName: "bash",
    isError: false,
    exitCode: 0,
    args: { command: "git status --short" },
    text: " M tracked.txt\n",
  };
  const addTurn = syntheticStatusTurn("git add -A", "", { contentBlocks: [{ type: "text", text: "(no output)" }] });
  const visibleBaseline = evaluateGitStageReview({ ...addTurn, ...projectedHistory([priorStatus]) });
  assert.notEqual(visibleBaseline, null);
  assert.equal(visibleBaseline.ruleId, E05_RULE_ID);
  const knownWrite = {
    entryId: "write-1",
    toolCallId: "call-write",
    toolName: "write",
    isError: false,
    exitCode: null,
    args: { path: "tracked.txt", content: "new\n" },
    text: "Wrote tracked.txt\n",
  };
  assert.notEqual(evaluateGitStageReview({ ...addTurn, ...projectedHistory([priorStatus, knownWrite]) }), null);
  assert.equal(
    evaluateGitStageReview({
      ...addTurn,
      ...projectedHistory([priorStatus, { ...knownWrite, args: { path: ".hidden", content: "new\n" } }]),
    }),
    null,
  );
  assert.equal(evaluateGitStageReview({ ...addTurn, ...projectedHistory([{ ...priorStatus, visible: false }]) }), null);
  assert.equal(
    evaluateGitStageReview({
      ...addTurn,
      ...projectedHistory([{ ...priorStatus, args: { command: "echo not-status" } }]),
    }),
    null,
  );
});
