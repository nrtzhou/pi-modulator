import assert from "node:assert/strict";
import test from "node:test";
import { parseGitStatusCommand, parseGitStatusOutput } from "../src/git-status.ts";
import { parseGitCleanPreviewCommand, parseGitCleanPreviewTargets } from "../src/rules/git-clean-preview.ts";
import { E04_RULE_ID, E04_UPSTREAM_ID, evaluateGitMixedIndex } from "../src/rules/git-mixed-index.ts";
import { E03_RULE_ID, E03_UPSTREAM_ID, evaluateGitUnmerged } from "../src/rules/git-unmerged.ts";
import { E05_HINT } from "../src/rules/git-stage-review.ts";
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
  assert.notEqual(e04, null);
  assert.equal(e03.ruleId, E03_RULE_ID);
  assert.equal(e03.upstreamId, E03_UPSTREAM_ID);
  assert.equal(e04.ruleId, E04_RULE_ID);
  assert.equal(e04.upstreamId, E04_UPSTREAM_ID);
  assert.ok(e03.priority > e04.priority);
  for (const candidate of [e03, e04]) {
    assert.ok(isHintWithinLimit(candidate.hint));
    assert.ok(candidate.hint.startsWith("[pi-modulator · 观察，非工具原文]"));
  }

  const safePath = syntheticStatusTurn("git status --short", "UU src/conflict.ts\n");
  assert.match(evaluateGitUnmerged(safePath).hint, /src\/conflict\.ts/);
  const unsafePath = syntheticStatusTurn("git status --short", "UU .hidden\n");
  assert.match(evaluateGitUnmerged(unsafePath).hint, /显示 1 个未合并路径；/);
  const failed = syntheticStatusTurn("git status --short", "UU conflict\n", { isError: true, exitCode: 1 });
  assert.equal(evaluateGitUnmerged(failed), null);
  const compound = syntheticStatusTurn("git status --short && true", "UU conflict\n");
  assert.equal(evaluateGitUnmerged(compound), null);
});
