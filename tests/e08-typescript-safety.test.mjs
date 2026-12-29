import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { editTurn, makeTurn, ruleIds } from "./e08-e12-helpers.mjs";

const TS_PACKAGE = { path: "package.json", text: JSON.stringify({ devDependencies: { typescript: "^5.9.0" } }) };
const TSCONFIG = { path: "tsconfig.json", text: JSON.stringify({ compilerOptions: { strict: true } }) };

function tsEdit({ path = "src/model.ts", before, after, reads = [TS_PACKAGE], ...overrides }) {
  return editTurn({ path, before, after, reads, ...overrides });
}

test("E08 typescript-safety: newly added ts-ignore, ts-nocheck and escape assertions hit with a bounded source-labeled hint", () => {
  const cases = [
    ["const order = decode(value);\n", "// @ts-ignore\nconst order = decode(value);\n", [TS_PACKAGE]],
    ["const order = decode(value);\n", "/// @ts-ignore: legacy\nconst order = decode(value);\n", [TSCONFIG]],
    ["const order = decode(value);\n", "// @ts-nocheck\nconst order = decode(value);\n", [TS_PACKAGE]],
    ["const order = decode(value);\n", "const order = value as any;\n", [TSCONFIG]],
    ["const order = decode(value);\n", "const order = value as unknown as Order;\n", [TS_PACKAGE]],
    ["const x = 1;\n", "const x = 1; // @ts-ignore\n", [TS_PACKAGE]],
    ["const order = decode(value);\n", "const order = value as any;\n", [TSCONFIG], "./src/model.ts"],
  ];
  for (const [before, after, reads, rawPath] of cases) {
    const path = rawPath ?? "src/model.ts";
    const [candidate, ...rest] = evaluateRules(tsEdit({ path: rawPath ?? "src/model.ts", before, after, reads }));
    assert.ok(candidate, `expected E08 hit for ${after}`);
    assert.equal(rest.length, 0);
    assert.equal(candidate.ruleId, "E08");
    assert.equal(candidate.upstreamId, "typescript-safety");
    assert.equal(typeof candidate.priority, "number");
    assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
    assert.match(candidate.hint, /src\/model\.ts/);
    assert.ok(!candidate.hint.includes("./src"));
    assert.ok(!candidate.hint.includes("decode"));
    assert.ok(!candidate.hint.includes("unknown"));
    assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
  }
});

test("E08 typescript-safety: an existing escape elsewhere does not hide a new one, while unchanged or replaced escapes stay silent", () => {
  const base = "const old = legacy as any;\nconst order = decode(value);\n";
  const added = "const old = legacy as any;\nconst order = value as any;\n";
  assert.deepEqual(ruleIds(evaluateRules(tsEdit({ before: base, after: added }))), ["E08"]);

  const unchanged = "const old = legacy as any;\nconst order = decode(value);\n";
  const unrelated = "const old = legacy as any;\nconst order = decode(value, 2);\n";
  assert.deepEqual(ruleIds(evaluateRules(tsEdit({ before: unchanged, after: unrelated }))), []);

  assert.deepEqual(
    ruleIds(evaluateRules(tsEdit({ before: "const x = value as any;\n", after: "const x = value as unknown as Order;\n" }))),
    [],
  );
  assert.deepEqual(
    ruleIds(evaluateRules(tsEdit({ before: "const x = value as any;\n", after: "// @ts-ignore\nconst x = value;\n" }))),
    [],
  );
});

test("E08 typescript-safety: strings, template examples, block comments, other directives and non-escape assertions stay silent", () => {
  const before = "const value = decode(input);\n";
  const silentAfter = [
    'const sample = "// @ts-ignore as any";\nconst value = decode(input);\n',
    "const sample = 'as unknown as Order';\nconst value = decode(input);\n",
    "const sample = `\n// @ts-ignore\nvalue as any\n`;\nconst value = decode(input);\n",
    "/* @ts-ignore */\nconst value = decode(input);\n",
    "// @ts-expect-error\nconst value = decode(input);\n",
    "const value = decode(input) as string;\n",
    "const value = decode(input) as unknown;\n",
    "const value = decode(input) satisfies Order;\n",
  ];
  for (const after of silentAfter) {
    assert.deepEqual(ruleIds(evaluateRules(tsEdit({ before, after }))), [], after);
  }
});

test("E08 typescript-safety: project identity requires a visible TypeScript manifest and source scope", () => {
  const before = "const order = decode(value);\n";
  const after = "const order = value as any;\n";
  const silentProjects = [
    [],
    [{ path: "package.json", text: JSON.stringify({ dependencies: { react: "^19" } }) }],
    [{ path: "package.json", text: JSON.stringify({ devDependencies: { typescript: "" } }) }],
    [{ path: "package.json", text: "{" }],
    [{ path: "tsconfig.json", text: "not json" }],
    [{ path: "tsconfig.json", text: "[]" }],
  ];
  for (const reads of silentProjects) {
    assert.deepEqual(ruleIds(evaluateRules(tsEdit({ before, after, reads }))), [], JSON.stringify(reads));
  }
  assert.deepEqual(ruleIds(evaluateRules(tsEdit({ before, after, reads: [TSCONFIG] }))), ["E08"]);
  assert.deepEqual(ruleIds(evaluateRules(tsEdit({ before, after, reads: [TS_PACKAGE] }))), ["E08"]);

  for (const path of ["src/model.js", "src/model.d.ts", "tests/model.ts", "src/model.test.ts", "src/node_modules/a.ts", "src/.hidden/model.ts"]) {
    assert.deepEqual(ruleIds(evaluateRules(tsEdit({ path, before, after }))), [], path);
  }
});

test("E08 typescript-safety: stale, missing, partial or tampered edit evidence stays silent", () => {
  const before = "const order = decode(value);\n";
  const after = "const order = value as any;\n";
  const valid = tsEdit({ before, after });

  const silent = [
    { ...valid, isError: true },
    { ...valid, toolName: "write" },
    { ...valid, details: undefined },
    { ...valid, details: { ...valid.details, patch: undefined } },
    { ...valid, details: { ...valid.details, diff: undefined } },
    { ...valid, details: { ...valid.details, firstChangedLine: 99 } },
    { ...valid, details: { ...valid.details, patch: valid.details.patch.replace("-const order = decode(value);", "-const order = decode(other);") } },
    { ...valid, contentBlocks: [{ type: "text", text: "Successfully replaced 2 block(s) in src/model.ts." }] },
    { ...valid, contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/other.ts." }] },
    tsEdit({ before, after, reads: [TS_PACKAGE, { path: "src/model.ts", text: "const order = somethingElse();\n" }] }),
    tsEdit({ before, after, reads: [TS_PACKAGE, { path: "src/model.ts", text: "const order = decode(value);\n\n[2 more lines in file. Use offset=2 to continue.]" }] }),
    tsEdit({ before, after, reads: [TS_PACKAGE, { path: "src/model.ts", text: "" }] }),
    makeTurn({ input: valid.input, contentBlocks: valid.contentBlocks, details: valid.details, reads: [TS_PACKAGE] }),
  ];
  silent.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `silent case ${index}`);
  });

  // A prior write to the edited path invalidates the earlier read snapshot.
  const written = makeTurn({
    input: valid.input,
    contentBlocks: valid.contentBlocks,
    details: valid.details,
    records: [
      { entryId: "r1", toolCallId: "c1", toolName: "read", targetPath: "package.json", args: { path: "package.json" }, text: TS_PACKAGE.text },
      { entryId: "r2", toolCallId: "c2", toolName: "read", targetPath: "src/model.ts", args: { path: "src/model.ts" }, text: before },
      { entryId: "w1", toolCallId: "c3", toolName: "write", targetPath: "src/model.ts", args: { path: "src/model.ts", content: before }, text: "Successfully wrote to src/model.ts" },
    ],
  });
  assert.deepEqual(ruleIds(evaluateRules(written)), []);
});

test("E08 typescript-safety: long safe paths exceeding the 256-byte hint limit stay silent", () => {
  const path = `src/${"a".repeat(90)}.ts`;
  const before = "const order = decode(value);\n";
  const after = "const order = value as any;\n";
  const result = evaluateRules(tsEdit({ path, before, after }));
  assert.deepEqual(ruleIds(result.length === 0 ? [] : [result]), []);
});
