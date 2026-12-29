import assert from "node:assert/strict";
import test from "node:test";
import { parseGitStatusCommand, parseGitStatusOutput } from "../src/git-status.ts";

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
