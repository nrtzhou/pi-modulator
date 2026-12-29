import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";

function turn(overrides = {}) {
  return {
    targetEntryId: "target-1",
    messageEntryId: "message-1",
    toolCallId: "call-1",
    toolName: "write",
    input: { path: "src/app.ts", content: "const value = 1;\n" },
    inputKey: "{}",
    contentBlocks: [{ type: "text", text: "Successfully wrote to src/app.ts" }],
    details: undefined,
    structured: undefined,
    isError: false,
    durationMs: 1,
    exitCode: undefined,
    bashOutput: undefined,
    timeoutSeconds: undefined,
    branch: [],
    contextEntries: [],
    contextMessages: [],
    ...overrides,
  };
}

function writeTurn(path, content, overrides = {}) {
  return turn({
    toolName: "write",
    input: { path, content },
    contentBlocks: [{ type: "text", text: `Successfully wrote to ${path}` }],
    ...overrides,
  });
}

function ruleIds(candidates) {
  return candidates.map((candidate) => candidate.ruleId);
}

test("E01 recover-truncated-write: a complete successful write ending in an unclosed brace reports its path, line and structure", () => {
  const result = evaluateRules(writeTurn("src/app.ts", "export function run() {\n  return 1;\n"));
  assert.equal(result.length, 1);
  const [candidate] = result;
  assert.equal(candidate.ruleId, "E01");
  assert.equal(candidate.upstreamId, "recover-truncated-write");
  assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
  assert.match(candidate.hint, /src\/app\.ts/);
  assert.match(candidate.hint, /第 1 行/);
  assert.match(candidate.hint, /花括号/);
  assert.ok(!candidate.hint.includes("损坏"));
  assert.ok(!candidate.hint.includes("磁盘"));
  assert.ok(!candidate.hint.includes("return 1"));
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
});

test("E02 diff-hygiene: a successful edit adding conflict markers or focused tests reports the new file line", () => {
  const conflict = evaluateRules(
    turn({
      toolName: "edit",
      input: {
        path: "src/app.ts",
        edits: [{ oldText: "const a = 1;\n", newText: "const a = 1;\n<<<<<<< HEAD\nconst b = 2;\n" }],
      },
      contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/app.ts." }],
      details: {
        diff: "  1 const a = 1;\n+ 2 <<<<<<< HEAD\n+ 3 const b = 2;\n  2 const c = 3;",
        patch:
          "--- src/app.ts\n+++ src/app.ts\n@@ -1,2 +1,4 @@\n const a = 1;\n+<<<<<<< HEAD\n+const b = 2;\n const c = 3;\n",
        firstChangedLine: 2,
      },
    }),
  );
  assert.equal(conflict.length, 1);
  assert.equal(conflict[0].ruleId, "E02");
  assert.equal(conflict[0].upstreamId, "diff-hygiene");
  assert.ok(conflict[0].hint.startsWith(SOURCE_LABEL));
  assert.match(conflict[0].hint, /src\/app\.ts/);
  assert.match(conflict[0].hint, /第 2 行/);
  assert.match(conflict[0].hint, /合并冲突标记/);
  assert.ok(!conflict[0].hint.includes("<<<<<<<"));
  assert.ok(!conflict[0].hint.includes("const b = 2"));

  const focus = evaluateRules(
    turn({
      toolName: "edit",
      input: {
        path: "tests/app.test.ts",
        edits: [{ oldText: "const a = 1;\n", newText: "it.only('case', () => {});\n" }],
      },
      contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in tests/app.test.ts." }],
      details: {
        diff: "- 1 const a = 1;\n+ 1 it.only('case', () => {});",
        patch:
          "--- tests/app.test.ts\n+++ tests/app.test.ts\n@@ -1,1 +1,1 @@\n-const a = 1;\n+it.only('case', () => {});\n",
        firstChangedLine: 1,
      },
    }),
  );
  assert.equal(focus.length, 1);
  assert.equal(focus[0].ruleId, "E02");
  assert.match(focus[0].hint, /tests\/app\.test\.ts/);
  assert.match(focus[0].hint, /第 1 行/);
  assert.match(focus[0].hint, /聚焦测试标记/);
  assert.ok(Buffer.byteLength(focus[0].hint, "utf8") <= 256);
});

function diffEntry(sign, line, text) {
  return `${sign}${String(line).padStart(2, " ")} ${text}`;
}

function wholeEditTurn(path, oldLines, newLines, overrides = {}) {
  const oldText = `${oldLines.join("\n")}\n`;
  const newText = `${newLines.join("\n")}\n`;
  const edits = [{ oldText, newText }];
  const patch = [
    `--- ${path}`,
    `+++ ${path}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    ...oldLines.map((line) => `-${line}`),
    ...newLines.map((line) => `+${line}`),
    "",
  ].join("\n");
  const diff = [
    ...oldLines.map((line, index) => diffEntry("-", index + 1, line)),
    ...newLines.map((line, index) => diffEntry("+", index + 1, line)),
  ].join("\n");
  return editTurn({ path, edits, patch, diff, firstChangedLine: 1, ...overrides });
}

function editTurn({ path, edits, patch, diff, firstChangedLine, ...overrides }) {
  return turn({
    toolName: "edit",
    input: { path, edits },
    contentBlocks: [{ type: "text", text: `Successfully replaced ${edits.length} block(s) in ${path}.` }],
    details: { patch, diff, firstChangedLine },
    ...overrides,
  });
}

test("E01 recover-truncated-write: brackets, strings, comments, JSON, Python and Go unclosed structures report the opening line", () => {
  const cases = [
    ["src/a.ts", "call(\n", "圆括号", 1],
    ["src/a.ts", "const x = [\n", "方括号", 1],
    ["src/a.ts", "export const text = 'abc", "字符串", 1],
    ["src/a.ts", "export function f() {\n  /* start", "块注释", 2],
    ["src/a.ts", "const t = `line\nnext", "字符串", 1],
    ["src/App.tsx", "export function App() {\n  return <div>Hello</div>;\n", "花括号", 1],
    ["src/data.json", '{"value": [1, 2', "方括号", 1],
    ["src/script.py", "def run(:\n    value = (1, 2\n", "圆括号", 2],
    ["src/main.go", "package main\nfunc main() {\n\tprintln(1)\n", "花括号", 2],
  ];
  for (const [path, content, label, line] of cases) {
    const [candidate] = evaluateRules(writeTurn(path, content));
    assert.ok(candidate, `expected hit for ${path}`);
    assert.equal(candidate.ruleId, "E01");
    assert.match(candidate.hint, new RegExp(`第 ${line} 行`));
    assert.ok(candidate.hint.includes(label), `${candidate.hint} should include ${label}`);
    assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
  }
});

test("E01 recover-truncated-write: balanced writes, edit fragments, ambiguous or unrecognized syntax and safe examples stay silent", () => {
  const silentTurns = [
    writeTurn("src/app.ts", "export function run() {\n  return { value: [1, 2] };\n}\n"),
    writeTurn("src/app.ts", "const sample = \"{ not structure }\";\nconst re = /\\{/;\n// }\n"),
    writeTurn("src/data.json", '{"value": [1, 2]}\n'),
    writeTurn("src/script.py", "def run():\n    text = '''multi\nline'''\n    return text\n"),
    writeTurn("src/main.go", "package main\nvar raw = `multi\nline`\n"),
    writeTurn("src/readme.md", "# Title\n```js\nfunction f() {\n```\n"),
    writeTurn("src/app.ts", "const s = \"unterminated\nconst x = 1;\n"),
    writeTurn("src/app.ts", "const x = { a: 1 } };\n"),
    writeTurn("src/app.ts", "const x = 1;\nx++ / 2\n"),
    writeTurn("src/app.tsx", "export const C = () => <div>it's fine</div>;\n"),
    writeTurn("src/data.json", "{'single': 1}\n"),
    turn({
      toolName: "edit",
      input: { path: "src/app.ts", edits: [{ oldText: "const a = 1;\n", newText: "const a = {\n" }] },
      contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/app.ts." }],
    }),
  ];
  for (const item of silentTurns) {
    assert.deepEqual(ruleIds(evaluateRules(item)), []);
  }
});

test("E01 recover-truncated-write: non-write, failed, malformed, rewritten or existing diagnostic writes stay silent", () => {
  const valid = writeTurn("src/app.ts", "export function run() {\n");
  const silent = [
    { ...valid, isError: true },
    { ...valid, toolName: "edit" },
    { ...valid, input: { path: "src/app.ts", content: 42 } },
    writeTurn("../app.ts", "export function run() {\n"),
    writeTurn("/tmp/app.ts", "export function run() {\n"),
    writeTurn(".hidden/app.ts", "export function run() {\n"),
    writeTurn("secrets/app.ts", "export function run() {\n"),
    writeTurn("src/app.ts", "export function run() {\n", {
      contentBlocks: [
        { type: "text", text: "REPLACED success" },
        { type: "text", text: "unclosed brace" },
      ],
    }),
    writeTurn("src/app.ts", "export function run() {\n", {
      contentBlocks: [
        { type: "text", text: "Successfully wrote to src/app.ts" },
        { type: "text", text: "SyntaxError: Unexpected end of input" },
      ],
    }),
    writeTurn("src/app.ts", "export function run() {\n", {
      contentBlocks: [
        { type: "text", text: "Successfully wrote to src/app.ts" },
        { type: "text", text: "file appears truncated or syntactically incomplete" },
      ],
    }),
    writeTurn("src/app.ts", "export function run() {\n", {
      contentBlocks: [
        { type: "text", text: "Successfully wrote to src/app.ts" },
        { type: "text", text: "resolved without diagnostics" },
      ],
    }),
  ];
  for (const item of silent.slice(0, -1)) {
    assert.deepEqual(ruleIds(evaluateRules(item)), []);
  }
  // An ordinary appended note is not an equivalent diagnostic, so the unclosed write still hits.
  assert.deepEqual(ruleIds(evaluateRules(silent.at(-1))), ["E01"]);
});

test("E01 recover-truncated-write: long safe paths exceeding the 256-byte hint limit stay silent", () => {
  const longPath = `src/${"a".repeat(90)}.ts`;
  const candidate = evaluateRules(writeTurn(longPath, "export function run() {\n"));
  assert.deepEqual(ruleIds(candidate.length === 0 ? [] : [candidate]), []);
});

test("E02 diff-hygiene: conflict marker and focused-test variants in JS/TS test files report the added new-file line", () => {
  const conflictHead = evaluateRules(wholeEditTurn("src/app.ts", ["const a = 1;"], ["const a = 1;", "<<<<<<< HEAD", "const b = 2;"]));
  assert.deepEqual(ruleIds(conflictHead), ["E02"]);
  assert.match(conflictHead[0].hint, /src\/app\.ts/);
  assert.match(conflictHead[0].hint, /第 2 行/);
  assert.match(conflictHead[0].hint, /合并冲突标记/);

  const conflictTail = evaluateRules(wholeEditTurn("src/app.ts", ["const a = 1;"], ["const a = 1;", ">>>>>>> feature"]));
  assert.deepEqual(ruleIds(conflictTail), ["E02"]);
  assert.match(conflictTail[0].hint, /第 2 行/);

  const dotPath = evaluateRules(wholeEditTurn("./src/app.ts", ["const a = 1;"], ["const a = 1;", "<<<<<<< HEAD"]));
  assert.deepEqual(ruleIds(dotPath), ["E02"]);
  assert.match(dotPath[0].hint, /src\/app\.ts/);
  assert.ok(!dotPath[0].hint.includes("./src"));

  const variants = [
    ["tests/app.test.ts", "test.only('case', () => {});"],
    ["tests/app.test.ts", "describe.only('suite', () => {});"],
    ["tests/app.test.ts", "fit('case', () => {});"],
    ["tests/app.test.ts", "fdescribe('suite', () => {});"],
    ["packages/a/__tests__/app.ts", "await it.concurrent.only('case', () => {});"],
    ["spec/app.spec.js", "context.only('case', () => {});"],
    ["src/widget_test.ts", "it.only('case', () => {});"],
  ];
  for (const [path, line] of variants) {
    const hit = evaluateRules(wholeEditTurn(path, ["const a = 1;"], ["const a = 1;", line]));
    assert.deepEqual(ruleIds(hit), ["E02"], `expected focus hit for ${path}`);
    assert.ok(hit[0].hint.includes(path));
    assert.match(hit[0].hint, /第 2 行/);
    assert.match(hit[0].hint, /聚焦测试标记/);
    assert.ok(!hit[0].hint.includes("case"));
    assert.ok(Buffer.byteLength(hit[0].hint, "utf8") <= 256);
  }
});

test("E02 diff-hygiene: ordinary skips/todos, non-test files, non-script tests, headings and unchanged markers stay silent", () => {
  const silentTurns = [
    wholeEditTurn("tests/app.test.ts", ["const a = 1;"], ["const a = 1;", "test.skip('case', () => {});"]),
    wholeEditTurn("tests/app.test.ts", ["const a = 1;"], ["const a = 1;", "it.todo('case');"]),
    wholeEditTurn("tests/app.test.ts", ["const a = 1;"], ["const a = 1;", "describe.skip('suite', () => {});"]),
    wholeEditTurn("tests/app.test.ts", ["const a = 1;"], ["const a = 1;", "xtest('case', () => {});"]),
    wholeEditTurn("src/app.ts", ["const a = 1;"], ["const a = 1;", "it.only('case', () => {});"]),
    wholeEditTurn("tests/app.py", ["value = 1"], ["value = 1", "it.only('case', () => {})"]),
    wholeEditTurn("src/readme.md", ["# Title"], ["# Title", "======="]),
    wholeEditTurn("src/conflicted.ts", ["<<<<<<< HEAD"], ["<<<<<<< feature"]),
    wholeEditTurn("src/conflicted.ts", ["<<<<<<< HEAD", "const x = 1;"], ["const x = 1;"]),
    wholeEditTurn("tests/app.test.ts", ["it.only('a', () => {});"], ["it.only('b', () => {});"]),
    editTurn({
      path: "src/conflicted.ts",
      edits: [{ oldText: "const one = 1;\n", newText: "const one = 2;\n" }],
      patch:
        "--- src/conflicted.ts\n+++ src/conflicted.ts\n@@ -1,3 +1,3 @@\n <<<<<<< HEAD\n-const one = 1;\n+const one = 2;\n >>>>>>> feature\n",
      diff: " 1 <<<<<<< HEAD\n-2 const one = 1;\n+2 const one = 2;\n 3 >>>>>>> feature",
      firstChangedLine: 2,
    }),
  ];
  for (const item of silentTurns) {
    assert.deepEqual(ruleIds(evaluateRules(item)), []);
  }
});

test("E02 diff-hygiene: example strings, template literals and block comments containing marker lines stay silent", () => {
  const cases = [
    wholeEditTurn("src/app.ts", ["const a = 1;"], ['const sample = "<<<<<<< HEAD";', "const a = 1;"]),
    wholeEditTurn("tests/app.test.ts", ["const a = 1;"], ["const sample = \"it.only('x')\";", "const a = 1;"]),
    wholeEditTurn("tests/app.test.ts", ["const a = 1;"], ["const tpl = `", "it.only('x', () => {});", "`;", "const a = 1;"]),
    wholeEditTurn("src/app.ts", ["const a = 1;"], ["const tpl = `", "<<<<<<< HEAD", "`;", "const a = 1;"]),
    wholeEditTurn("tests/app.test.ts", ["const a = 1;"], ["/*", "it.only('x', () => {});", "*/", "const a = 1;"]),
    wholeEditTurn("src/app.ts", ["const a = 1;"], ["/*", "<<<<<<< HEAD", "*/", "const a = 1;"]),
    wholeEditTurn("src/app.ts", ["const a = 1;"], ["const re = /\\{/;", "const a = 1;"]),
  ];
  for (const item of cases) {
    assert.deepEqual(ruleIds(evaluateRules(item)), []);
  }
});

test("E02 diff-hygiene: same-named test files in different packages report only the edited relative path; adding a second marker beyond existing reports the new line", () => {
  const packagesA = evaluateRules(
    wholeEditTurn("packages/a/tests/same.test.ts", ["const a = 1;"], ["const a = 2;", "it.only('a', () => {});"]),
  );
  assert.deepEqual(ruleIds(packagesA), ["E02"]);
  assert.ok(packagesA[0].hint.includes("packages/a/tests/same.test.ts"));
  assert.ok(!packagesA[0].hint.includes("packages/b/"));

  const packagesB = evaluateRules(wholeEditTurn("packages/b/tests/same.test.ts", ["const a = 1;"], ["const a = 2;"]));
  assert.deepEqual(ruleIds(packagesB), []);

  const secondFocus = evaluateRules(
    wholeEditTurn("tests/app.test.ts", ["it.only('a', () => {});"], ["it.only('a', () => {});", "test.only('b', () => {});"]),
  );
  assert.deepEqual(ruleIds(secondFocus), ["E02"]);
  assert.match(secondFocus[0].hint, /第 2 行/);

  const secondConflict = evaluateRules(
    wholeEditTurn("src/app.ts", ["<<<<<<< HEAD", "const a = 1;"], ["<<<<<<< HEAD", "const a = 1;", ">>>>>>> feature"]),
  );
  assert.deepEqual(ruleIds(secondConflict), ["E02"]);
  assert.match(secondConflict[0].hint, /第 3 行/);
});

test("E02 diff-hygiene: malformed or mismatched edit evidence, unknown native results and invalid writes stay silent", () => {
  const baseOld = ["const a = 1;"];
  const baseNew = ["const a = 1;", "<<<<<<< HEAD"];
  const valid = wholeEditTurn("src/app.ts", baseOld, baseNew);
  const tamperedPatch = {
    ...valid,
    input: { path: "src/app.ts", edits: [{ oldText: "const a = 1;\n", newText: "const a = 1;\nconst b = 2;\n" }] },
    details: {
      patch: "--- src/app.ts\n+++ src/app.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+<<<<<<< HEAD\n",
      diff: "  1 const a = 1;\n+ 2 <<<<<<< HEAD",
      firstChangedLine: 2,
    },
  };
  const silent = [
    { ...valid, details: undefined },
    { ...valid, details: { ...valid.details, patch: undefined } },
    { ...valid, details: { ...valid.details, diff: undefined } },
    { ...valid, details: { ...valid.details, firstChangedLine: undefined } },
    { ...valid, details: { ...valid.details, patch: valid.details.patch.replace("--- src/app.ts", "--- src/other.ts").replace("+++ src/app.ts", "+++ src/other.ts") } },
    { ...valid, details: { ...valid.details, firstChangedLine: 99 } },
    { ...valid, details: { ...valid.details, diff: valid.details.diff.replace("+ 2 <<<<<<< HEAD", "+ 2 const other = 9;") } },
    tamperedPatch,
    {
      ...valid,
      input: { path: "src/app.ts", edits: [{ oldText: "const a = 1;\nconst z = 9;\n", newText: "const a = 1;\n<<<<<<< HEAD\n" }] },
    },
    { ...valid, contentBlocks: [{ type: "text", text: "Successfully replaced 2 block(s) in src/app.ts." }] },
    { ...valid, contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/other.ts." }] },
    { ...valid, isError: true },
    { ...valid, toolName: "read", input: { path: "src/app.ts" } },
    {
      ...valid,
      details: {
        patch: "--- src/app.ts\n+++ src/app.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+<<<<<<< HEAD\n",
        diff: "  1 const a = 1;\n+ 2 <<<<<<< HEAD",
        firstChangedLine: 2,
      },
      input: { path: "src/app.ts", edits: [{ oldText: "const a = 1;\n", newText: "const a = 1;\n" }] },
    },
    {
      ...valid,
      details: {
        patch: "--- src/app.ts\n+++ src/app.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+<<<<<<< HEAD\n",
        diff: "  1 const a = 1;\n+ 2 <<<<<<< HEAD",
        firstChangedLine: 2,
      },
      input: { path: "src/app.ts", edits: [] },
    },
    {
      ...valid,
      contentBlocks: [
        { type: "text", text: "Successfully replaced 1 block(s) in src/app.ts." },
        { type: "text", text: "existing merge conflict marker diagnostic" },
      ],
    },
    {
      ...valid,
      details: {
        patch:
          "--- src/app.ts\n+++ src/app.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+<<<<<<< HEAD\n@@ -3,1 +6,1 @@\n-x\n+y\n",
        diff: "  1 const a = 1;\n+ 2 <<<<<<< HEAD\n- 3 x\n+ 6 y",
        firstChangedLine: 2,
      },
    },
  ];
  silent.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `silent case ${index}`);
  });

  assert.deepEqual(ruleIds(evaluateRules(wholeEditTurn("src/app.ts", baseOld, ["const a = 1;"]))), []);
  assert.deepEqual(ruleIds(evaluateRules(valid)), ["E02"]);
  // A patch that omits the marker that the newText contains does not report the marker.
  const omittedMarker = evaluateRules({
    ...valid,
    input: { path: "src/app.ts", edits: [{ oldText: "const a = 1;\n", newText: "const a = 1;\n<<<<<<< HEAD\nconst b = 2;\n" }] },
    details: {
      patch: "--- src/app.ts\n+++ src/app.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n",
      diff: "  1 const a = 1;\n+ 2 const b = 2;",
      firstChangedLine: 2,
    },
  });
  assert.deepEqual(ruleIds(omittedMarker), []);
});

test("E02 diff-hygiene: successful writes report new markers, and prior observed or uncertain state suppresses pre-existing markers", () => {
  const focus = evaluateRules(writeTurn("tests/app.test.ts", "it.only('case', () => {});\n"));
  assert.deepEqual(ruleIds(focus), ["E02"]);
  assert.match(focus[0].hint, /tests\/app\.test\.ts/);
  assert.match(focus[0].hint, /第 1 行/);
  assert.match(focus[0].hint, /聚焦测试标记/);

  const conflict = evaluateRules(writeTurn("src/app.ts", "const a = 1;\n<<<<<<< HEAD\n"));
  assert.deepEqual(ruleIds(conflict), ["E02"]);
  assert.match(conflict[0].hint, /第 2 行/);
  assert.match(conflict[0].hint, /合并冲突标记/);

  const skip = evaluateRules(writeTurn("tests/app.test.ts", "test.skip('case', () => {});\n"));
  assert.deepEqual(ruleIds(skip), []);
  const example = evaluateRules(
    writeTurn("tests/app.test.ts", "const example = \"it.only('x')\";\nconst tpl = `\n  it.only('y', () => {});\n`;\n"),
  );
  assert.deepEqual(ruleIds(example), []);

  const priorPathReadRecord = {
    entryId: "prior-read",
    toolCallId: "prior-call",
    toolName: "read",
    isError: false,
    exitCode: null,
    facts: [],
    targetPath: "tests/app.test.ts",
  };
  const uncertain = evaluateRules(
    writeTurn("tests/app.test.ts", "it.only('case', () => {});\n", { priorHistory: [priorPathReadRecord] }),
  );
  assert.deepEqual(ruleIds(uncertain), []);

  const unrelatedPriorReadRecord = { ...priorPathReadRecord, targetPath: "src/other.ts", entryId: "other-read" };
  const firstSeenWrite = evaluateRules(
    writeTurn("tests/app.test.ts", "it.only('case', () => {});\n", { priorHistory: [unrelatedPriorReadRecord] }),
  );
  assert.deepEqual(ruleIds(firstSeenWrite), ["E02"]);

  const invalidWrites = [
    writeTurn("../tests/app.test.ts", "it.only('case', () => {});\n"),
    writeTurn("/tmp/app.test.ts", "it.only('case', () => {});\n"),
    writeTurn("tests/secret.test.ts", "it.only('case', () => {});\n"),
    writeTurn("tests/app.test.ts", "it.only('case', () => {});\n", {
      contentBlocks: [{ type: "text", text: "Successfully wrote to tests/app.test.ts" }, { type: "text", text: "focused test already detected" }],
    }),
    { ...writeTurn("tests/app.test.ts", "it.only('case', () => {});\n"), isError: true },
  ];
  for (const item of invalidWrites) {
    assert.deepEqual(ruleIds(evaluateRules(item)), []);
  }
});

test("E01 and E02: a focused test write ending in an unclosed brace yields both candidates with E02 taking precedence", () => {
  const candidates = evaluateRules(writeTurn("tests/app.test.ts", "it.only('case', () => {\n"));
  assert.deepEqual(ruleIds(candidates), ["E02", "E01"]);
  assert.ok(candidates[0].priority > candidates[1].priority);
  assert.ok(candidates[0].factKey.startsWith("E02:diff-hygiene:"));
  assert.ok(candidates[1].factKey.startsWith("E01:recover-truncated-write:"));
  assert.equal(candidates[0].factKey, evaluateRules(writeTurn("tests/app.test.ts", "it.only('case', () => {\n"))[0].factKey);
});

test("E02 diff-hygiene: multi-edit host patches with separate hunks and shifted new-file positions are cross-checked and reported", () => {
  const multi = editTurn({
    path: "src/app.ts",
    edits: [
      { oldText: "const a = 1;\n", newText: "const a = 1;\n<<<<<<< HEAD\n" },
      { oldText: "const d = 4;\n", newText: "const d = 4;\n>>>>>>> feature\n" },
    ],
    patch:
      "--- src/app.ts\n+++ src/app.ts\n" +
      "@@ -1,2 +1,3 @@\n const a = 1;\n+<<<<<<< HEAD\n const b = 2;\n" +
      "@@ -3,2 +4,3 @@\n const c = 3;\n const d = 4;\n+>>>>>>> feature\n",
    diff:
      " 1 const a = 1;\n+ 2 <<<<<<< HEAD\n 2 const b = 2;\n 3 const c = 3;\n 4 const d = 4;\n+ 6 >>>>>>> feature",
    firstChangedLine: 2,
  });
  const result = evaluateRules(multi);
  assert.deepEqual(ruleIds(result), ["E02"]);
  assert.match(result[0].hint, /src\/app\.ts/);
  assert.match(result[0].hint, /第 2 行/);
  assert.match(result[0].hint, /合并冲突标记/);

  const badContinuity = {
    ...multi,
    details: {
      ...multi.details,
      patch:
        "--- src/app.ts\n+++ src/app.ts\n" +
        "@@ -1,2 +1,3 @@\n const a = 1;\n+<<<<<<< HEAD\n const b = 2;\n" +
        "@@ -3,2 +9,3 @@\n const c = 3;\n const d = 4;\n+>>>>>>> feature\n",
      diff:
        " 1 const a = 1;\n+ 2 <<<<<<< HEAD\n 2 const b = 2;\n 3 const c = 3;\n 4 const d = 4;\n+11 >>>>>>> feature",
    },
  };
  assert.deepEqual(ruleIds(evaluateRules(badContinuity)), []);
});
