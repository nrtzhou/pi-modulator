import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  findHintBlocksInRequest,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { assertHintDeliveries } from "./t09-helpers.mjs";
import {
  createConflictRepo,
  e03BaseHint,
  e07Hint,
  QUESTION,
  SENTINEL,
  writeProjectFile,
} from "./t11-helpers.mjs";

test("E07 diff3-conflict: complete markers read before same-path unmerged status are merged into E03 only", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    createConflictRepo(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "shared.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    const base = e03BaseHint("shared.txt");
    const enhanced = e07Hint("shared.txt", "L5", "L3", "L7");
    assert.notEqual(enhanced, base);
    assert.ok(Buffer.byteLength(enhanced, "utf8") <= 256);
    const edits = assertHintDeliveries(baseline, loaded, [enhanced]);
    assert.equal(edits.length, 1);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /^UU shared\.txt$/m);
    assert.match(blocks[1].text, /基线 L5、当前侧 L3、传入侧 L7/);
    assert.equal(blocks[1].text.includes("main line"), false);
    assert.equal(blocks[1].text.includes("side line"), false);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[1].toolResultEntryIds[0]);
    assert.equal(turnEnds[1].toolResults[0].toolName, "bash");
    assert.equal(turnEnds[0].toolResults[0].toolName, "read");
    const readResult = loaded.probeRecords.filter((record) => record.kind === "tool_result")[0];
    assert.match(readResult.content[0].text, /^<<<<<<< /m);
    assert.match(readResult.content[0].text, /^\|\|\|\|\|\|\| /m);
    assert.match(readResult.content[0].text, /^=======$/m);
    assert.match(readResult.content[0].text, /^>>>>>>> /m);
    const readEdit = contextEditEntries(loaded).filter((edit) => edit.targetId === turnEnds[0].toolResultEntryIds[0]);
    assert.equal(readEdit.length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    assert.equal(contextEditEntries(baseline).length, 0);
  } finally {
    project.cleanup();
  }
});

test("E07 diff3-conflict: two-way markers without a base section stay at base E03", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    createConflictRepo(project, { diff3: false });
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "shared.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    const edits = assertHintDeliveries(baseline, loaded, [e03BaseHint("shared.txt")]);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].replacement.content[1].text.includes("基线"), false);
    assert.equal(edits[0].replacement.content[0].text.includes("|||||||"), false);
  } finally {
    project.cleanup();
  }
});

test("E07 diff3-conflict: unknown intermediate operation invalidates previous read markers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    createConflictRepo(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "shared.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'extra\\n' > extra.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    const edits = assertHintDeliveries(baseline, loaded, [e03BaseHint("shared.txt")]);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].replacement.content[1].text.includes("基线"), false);
    assert.match(edits[0].replacement.content[0].text, /^UU shared\.txt$/m);
  } finally {
    project.cleanup();
  }
});

test("E07 diff3-conflict: markers read from a different path do not enhance the unmerged path", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const cwd = createConflictRepo(project);
    writeProjectFile(
      project,
      cwd,
      "notes.txt",
      "line1\n<<<<<<< HEAD\nours\n||||||| base\nbase\n=======\ntheirs\n>>>>>>> side\nline9\n",
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "notes.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git status --short" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    const edits = assertHintDeliveries(baseline, loaded, [e03BaseHint("shared.txt")]);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].replacement.content[1].text.includes("基线"), false);
  } finally {
    project.cleanup();
  }
});
