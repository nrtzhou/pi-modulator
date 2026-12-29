import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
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
  e06Hint,
  QUESTION,
  runPairedWithReset,
  SENTINEL,
  writeProjectFile,
} from "./t11-helpers.mjs";

function createRepoWithScratch(project) {
  const cwd = createCleanRepo(project);
  writeProjectFile(project, cwd, "scratch.txt", "scratch\n");
  return cwd;
}

function createRepoWithUntracked(project) {
  const cwd = createRepoWithScratch(project);
  writeProjectFile(project, cwd, "dir/temp.txt", "temp\n");
  return cwd;
}

test("E06 git-clean-preview: real English dry-run preview hits, duplicates suppress, actual delete and empty preview stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -n && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -nd" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -ndx" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git add scratch.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -nd" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git rm --cached scratch.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'second\\n' > extra.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean --dry-run -d" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, createRepoWithScratch, {
      responses,
      env: { LC_ALL: "C", LANG: "C" },
    });
    const edits = assertHintDeliveries(baseline, loaded, [e06Hint(1), e06Hint(2)]);
    assert.equal(edits.length, 2);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(edits[0].replacement.content.at(-1).text.includes("scratch.txt"), false);
    assert.equal(edits[1].replacement.content.at(-1).text.includes("extra.txt"), false);
    assert.match(edits[0].replacement.content[0].text, /^Would remove scratch\.txt$/m);
    assert.match(edits[1].replacement.content[0].text, /Would remove extra\.txt/);
    assert.match(edits[1].replacement.content[0].text, /Would remove scratch\.txt/);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[1].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[7].toolResultEntryIds[0]);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 8);
    assert.equal(existsSync(join(project.projectDir, "scratch.txt")), true);
    assert.equal(existsSync(join(project.projectDir, "extra.txt")), true);
  } finally {
    project.cleanup();
  }
});

test("E06 git-clean-preview: verified Chinese locale preview hits without modifying Git config", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -nd" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, createRepoWithUntracked, {
      responses,
      env: { LC_ALL: "zh_CN.UTF-8", LANG: "zh_CN.UTF-8" },
    });
    const edits = assertHintDeliveries(baseline, loaded, [e06Hint(2)]);
    assert.equal(edits.length, 1);
    assert.match(edits[0].replacement.content[0].text, /^将删除 dir\/$/m);
    assert.match(edits[0].replacement.content[0].text, /^将删除 scratch\.txt$/m);
    assert.equal(edits[0].replacement.content.at(-1).text.includes("scratch.txt"), false);
    assert.equal(existsSync(join(project.projectDir, "scratch.txt")), true);
    assert.equal(existsSync(join(project.projectDir, "dir", "temp.txt")), true);
  } finally {
    project.cleanup();
  }
});

test("E06 git-clean-preview: unknown formats, warning-prefixed, empty preview, failed, real-delete and interactive commands stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "git", [
      { match: "clean -nd", output: "warning: Would remove scratch.txt\n", exit: 0 },
      { match: "clean --dry-run", output: "Would remove\n", exit: 0 },
      { match: "clean -ndx", output: "Would remove scratch.txt\nSkipping repository nested\n", exit: 0 },
      { match: "clean -n", output: "Would remove scratch.txt\n", exit: 1 },
      { match: "clean -fd", output: "Would remove scratch.txt\n", exit: 0 },
      { match: "clean -ni", output: "Would remove scratch.txt\n", exit: 0 },
      { match: "clean -e foo -nd", output: "Would remove scratch.txt\n", exit: 0 },
      { match: "clean --dry-run -d", output: "Nothing to remove.\n", exit: 0 },
      { match: "clean -nd -- scratch.txt", output: "Would remove scratch.txt\n", exit: 0 },
      { match: "clean -n --dry-run", output: "", exit: 0 },
    ]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -nd" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean --dry-run" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -ndx" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -n" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -fd" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -ni" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -e foo -nd" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean --dry-run -d" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -nd -- scratch.txt && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -n --dry-run" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assertSilentRun(baseline, loaded);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults.length, 10);
    assert.equal(toolResults[3].isError, true);
    assert.equal(toolResults[3].structuredContent?.exit_code, 1);
  } finally {
    project.cleanup();
  }
});

test("E06 git-clean-preview: untrusted project stays silent for a valid preview", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "git", [
      { match: "clean -nd", output: "Would remove scratch.txt\n", exit: 0 },
    ]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git clean -nd" } }] },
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
