import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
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
  runPi,
  SOURCE_LABEL,
} from "./harness.mjs";
import { createT03ProjectFiles, runT03 } from "./t03-harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

function assertParity(baseline, loaded) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
  assert.equal(finalAssistantText(loaded), finalAssistantText(baseline));
  assert.equal(finalAssistantText(loaded), QUESTION);
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, false));
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
}

function assertSilentLoaded(run) {
  assert.equal(run.status, 0, run.stderr);
  assert.equal(contextEditEntries(run).length, 0);
  assert.equal(finalAssistantText(run), QUESTION);
}

function runPair(project, prepare, options) {
  prepare();
  const baseline = runT03(project, { ...options, product: false });
  prepare();
  const loaded = runT03(project, { ...options, product: true });
  return { baseline, loaded };
}

function assertHintEntry(edit, expectations) {
  assert.equal(edit.type, "context_edit");
  const blocks = edit.replacement.content;
  assert.ok(blocks.length >= 2);
  assert.equal(blocks[0].type, "text");
  assert.ok(blocks[0].text.startsWith("Successfully "));
  const hint = blocks.at(-1).text;
  assert.ok(hint.startsWith(SOURCE_LABEL));
  for (const pattern of expectations) assert.match(hint, pattern);
  assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
  return hint;
}

function writeCall(path, content) {
  return { kind: "toolCalls", calls: [{ name: "write", args: { path, content } }] };
}

function editCall(path, oldText, newText) {
  return { kind: "toolCalls", calls: [{ name: "edit", args: { path, edits: [{ oldText, newText }] } }] };
}

test("E01 recover-truncated-write: real write with an unclosed brace delivers one source-labeled hint without changing workflow", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    createT03ProjectFiles(project);
    const responses = [
      writeCall("src/broken.ts", "export function run() {\n  return 1;\n"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, () => {}, { responses });
    assertParity(baseline, loaded);
    assert.equal(loaded.status, 0, loaded.stderr);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const hint = assertHintEntry(edits[0], [/src\/broken\.ts/, /第 1 行/, /花括号/]);
    assert.ok(!hint.includes("return 1"));
    assert.ok(!hint.includes("损坏"));
    assert.ok(!hint.includes("磁盘"));
    assert.equal(edits[0].replacement.content.length, 2);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 1);
  } finally {
    project.cleanup();
  }
});

test("E01/E02: balanced writes, edit fragments, ordinary skips/todos, existing markers and example strings stay silent with workflow parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    mkdirSync(join(project.projectDir, "tests"), { recursive: true });
    const prepare = () => {
      writeFileSync(join(srcDir, "existing.ts"), "const value = 1;\n");
      writeFileSync(join(srcDir, "conflicted.ts"), "<<<<<<< HEAD\nconst value = 1;\n>>>>>>> feature\n");
      writeFileSync(join(srcDir, "existing.ts.orig"), "<<<<<<< HEAD\nconst backup = 1;\n");
      writeFileSync(join(project.projectDir, "tests", "app.test.ts"), "const spec = 1;\n");
    };
    const responses = [
      writeCall("src/good.ts", "export function ok() {\n  return 1;\n}\n"),
      editCall("src/existing.ts", "const value = 1;\n", "const value = {\n"),
      editCall("src/conflicted.ts", "const value = 1;\n", "const value = 2;\n"),
      editCall("tests/app.test.ts", "const spec = 1;\n", "const spec = 1;\ntest.skip('case', () => {});\ntest.todo('later');\n"),
      editCall(
        "tests/app.test.ts",
        "const spec = 1;\n",
        "const sample = \"it.only('x')\";\nconst tpl = `\n  it.only('y', () => {});\n`;\nconst spec = 1;\n",
      ),
      writeCall("tests/skip.test.ts", "test.skip('case', () => {});\n"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, prepare, { responses });
    assertParity(baseline, loaded);
    assert.equal(contextEditEntries(loaded).length, 0);
  } finally {
    project.cleanup();
  }
});

test("E02 diff-hygiene: consecutive real edits report drifted conflict and focused-test line numbers without leaking source lines", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    mkdirSync(join(project.projectDir, "tests"), { recursive: true });
    const prepare = () => {
      writeFileSync(join(srcDir, "app.ts"), "const one = 1;\nconst two = 2;\nconst three = 3;\n");
      writeFileSync(join(project.projectDir, "tests", "app.test.ts"), "const spec = 1;\nconst other = 2;\n");
    };
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/app.ts" } }] },
      editCall("src/app.ts", "const one = 1;\n", "const a = 1;\nconst b = 2;\n"),
      editCall("src/app.ts", "const three = 3;\n", "const three = 3;\n<<<<<<< HEAD\nconst four = 4;\n"),
      editCall("tests/app.test.ts", "const spec = 1;\n", "const spec = 1;\nit.only('case', () => {});\n"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, prepare, { responses });
    assertParity(baseline, loaded);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 2);
    const conflictHint = assertHintEntry(edits[0], [/src\/app\.ts/, /第 5 行/, /合并冲突标记/]);
    assert.ok(!conflictHint.includes("<<<<<<<"));
    assert.ok(!conflictHint.includes("const four"));
    const focusHint = assertHintEntry(edits[1], [/tests\/app\.test\.ts/, /第 2 行/, /聚焦测试标记/]);
    assert.ok(!focusHint.includes("it.only"));
    assert.ok(!focusHint.includes("case"));
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 2);
  } finally {
    project.cleanup();
  }
});

test("E02 diff-hygiene: real writes report new focus and conflict markers, while prior reads suppress existing markers and unknown writes invalidate that state", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    mkdirSync(join(project.projectDir, "tests"), { recursive: true });
    const legacyContent = "<<<<<<< HEAD\nconst legacy = 1;\n";
    const prepare = () => {
      writeFileSync(join(srcDir, "legacy.ts"), legacyContent);
    };
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/legacy.ts" } }] },
      writeCall("src/legacy.ts", legacyContent),
      writeCall("tests/focus.test.ts", "it.only('case', () => {});\n"),
      writeCall("src/conflict.ts", "const a = 1;\n<<<<<<< HEAD\n"),
      writeCall(join(project.projectDir, "src", "legacy.ts"), legacyContent),
      writeCall("src/legacy.ts", legacyContent),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, prepare, { responses });
    assertParity(baseline, loaded);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 2);
    assertHintEntry(edits[0], [/tests\/focus\.test\.ts/, /第 1 行/, /聚焦测试标记/]);
    assertHintEntry(edits[1], [/src\/conflict\.ts/, /第 2 行/, /合并冲突标记/]);
  } finally {
    project.cleanup();
  }
});

test("E01/E02: evidence invalidation (untrusted, replaced or redacted results, existing diagnostic, other boundary proposal) stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    mkdirSync(join(project.projectDir, "tests"), { recursive: true });
    const prepare = () => {
      writeFileSync(join(srcDir, "app.ts"), "const a = 1;\n");
      writeFileSync(join(project.projectDir, "tests", "app.test.ts"), "const spec = 1;\n");
    };
    const responses = [
      writeCall("src/broken.ts", "export function run() {\n"),
      editCall("tests/app.test.ts", "const spec = 1;\n", "const spec = 1;\n<<<<<<< HEAD\n"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];

    prepare();
    const untrusted = runT03(project, { responses, untrusted: true, probe: false });
    assertSilentLoaded(untrusted);

    prepare();
    const replaced = runT03(project, { responses, interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED_RESULT" }] }, probe: false });
    assertSilentLoaded(replaced);

    prepare();
    const redacted = runT03(project, { responses, interfere: { redactDetails: true }, probe: false });
    assertSilentLoaded(redacted);

    prepare();
    const proposed = runPi(project, { responses, order: ["interfere", "product"], interfere: { proposeEntry: true }, probe: false });
    assertSilentLoaded(proposed);

    prepare();
    const existing = runT03(project, {
      responses,
      interfere: { appendResultBlock: "SyntaxError: unclosed brace; merge conflict marker found" },
    });
    assertSilentLoaded(existing);
    const results = existing.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(results.length, 2);
    for (const result of results) assert.equal(result.content.length, 2);

    prepare();
    const blocked = runT03(project, { responses, interfere: { blockToolCall: true }, probe: false });
    assertSilentLoaded(blocked);

    prepare();
    const cancelled = runT03(project, { responses, interfere: { abortInToolResult: true }, probe: false });
    assert.equal(cancelled.status, 0, cancelled.stderr);
    assert.equal(contextEditEntries(cancelled).length, 0);
  } finally {
    project.cleanup();
  }
});

test("E01 and E02 precedence: a focused test write ending in an unclosed brace delivers only the line-localized E02 hint", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    createT03ProjectFiles(project);
    mkdirSync(join(project.projectDir, "tests"), { recursive: true });
    const responses = [
      writeCall("tests/focus.test.ts", "it.only('case', () => {\n"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, () => {}, { responses });
    assertParity(baseline, loaded);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const hint = assertHintEntry(edits[0], [/tests\/focus\.test\.ts/, /第 1 行/, /聚焦测试标记/]);
    assert.ok(!hint.includes("未闭合"));
    assert.ok(!hint.includes("花括号"));
  } finally {
    project.cleanup();
  }
});

test("E01/E02: sensitive content or an over-16 KiB context_edit draft stays silent without trimming the original result", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    mkdirSync(join(project.projectDir, "tests"), { recursive: true });
    const prepare = () => {
      writeFileSync(join(srcDir, "app.ts"), "const a = 1;\n");
      writeFileSync(join(project.projectDir, "tests", "app.test.ts"), "const spec = 1;\n");
    };
    const responses = [
      writeCall("src/broken.ts", "export function run() {\n"),
      editCall("tests/app.test.ts", "const spec = 1;\n", "const spec = 1;\n<<<<<<< HEAD\n"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    for (const appended of [`token=${"ghp_" + "a".repeat(24)}`, "x".repeat(17 * 1024)]) {
      prepare();
      const run = runT03(project, { responses, interfere: { appendResultBlock: appended } });
      assertSilentLoaded(run);
      const results = run.probeRecords.filter((record) => record.kind === "tool_result");
      assert.equal(results.length, 2);
      for (const result of results) {
        assert.equal(result.content.length, 2);
        assert.equal(result.content[1].text, appended);
      }
    }
  } finally {
    project.cleanup();
  }
});
