import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { F03_HINT } from "../src/rules/pytest-empty-selection.ts";
import { F13_HINT } from "../src/rules/prisma-shadow-database.ts";
import { F14_HINT } from "../src/rules/prisma-failed-migration.ts";
import { MAX_HINT_BYTES, utf8ByteLength } from "../src/limits.ts";
import { createProductSession, assertSourceLabeledHint } from "./t27-harness.mjs";
import { T27_CASES, bash, okBash, read, readEdit, edit, bashTimeout, syntheticNodeReport } from "./t27-cases.mjs";
import { repoRoot } from "./harness.mjs";

const QUESTION_PYTEST_EMPTY = "collected 0 items\n\nno tests ran in 0.01s\n";
const PYTEST_FAIL_FULL = T27_CASES.find((rule) => rule.id === "R08").hit.turns[0].output;
const DIFF3_MARKERS =
  "line1\n<<<<<<< HEAD\nmain line\n||||||| base\nbase line\n=======\nside line\n>>>>>>> side\nline3\n";
const FLUTTER_GENERATED_BASE =
  "// GENERATED CODE - DO NOT MODIFY BY HAND\npart of 'receipt.dart';\n\nReceipt _$ReceiptFromJson(Map<String, dynamic> json) =>\n    Receipt(json['code'] as String);\n";
const FLUTTER_SOURCE_FILE = "part 'receipt.g.dart';\n\nclass Receipt {\n  Receipt(this.code);\n  final String code;\n}\n";
const GENERIC_PACKAGE = JSON.stringify({ name: "demo", type: "module", scripts: { codegen: "node scripts/gen-client.mjs" } });
const GENERIC_GENERATOR = [
  "import { readFileSync, writeFileSync } from 'node:fs';",
  "const schemaUrl = new URL('../schema/routes.json', import.meta.url);",
  "const outUrl = new URL('../src/generated/client.mjs', import.meta.url);",
  "const raw = readFileSync(schemaUrl, 'utf8');",
  "writeFileSync(outUrl, '// @generated DO NOT EDIT\\nexport const routes = ' + raw);",
].join("\n");
const GENERIC_TARGET = '// @generated DO NOT EDIT\nexport const routes = {"routes":["/health"]};\n';

function fresh(options = {}) {
  const session = createProductSession(options);
  session.userMessage("audit");
  return session;
}

function appendRawEntry(session, entry) {
  const last = session.state.branch[session.state.branch.length - 1];
  session.state.branch.push({ parentId: last?.id ?? null, ...entry });
}

test("T27 priority competition: Prisma P3006 beats nested P3018, unmerged beats mixed index, stable ID breaks equal-priority ties", () => {
  const session = fresh();
  const prisma = session.runTurn(bash("npx --no-install prisma migrate dev", "Error: P3006\nshadow db\nError: P3018\nfailed\n", { exitCode: 1 }));
  assert.equal(prisma.hint, F13_HINT);
  assert.notEqual(prisma.hint, F14_HINT);
  assert.ok(!prisma.hint.includes("P3018"));

  const unmerged = session.runTurn(okBash("git status --short", "UU conflict\nM  staged\n?? note\n"));
  assert.ok(unmerged.hint.includes("未合并路径"));
  assert.ok(!unmerged.hint.includes("已暂存"));

  const equalPriority = fresh();
  equalPriority.runTurns([
    read("package.json", JSON.stringify({ dependencies: { next: "^16.0.0" }, devDependencies: { typescript: "^5.9.0" } })),
    read("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } })),
    read("app/orders/page.tsx", "import { cookies } from 'next/headers';\nexport default async function Orders() {\n  return cookies();\n}\n"),
  ]);
  const tie = equalPriority.runTurn(
    edit(
      "app/orders/page.tsx",
      "import { cookies } from 'next/headers';\nexport default async function Orders() {\n  return cookies();\n}\n",
      '"use client";\n// @ts-ignore\nimport { cookies } from \'next/headers\';\nexport default async function Orders() {\n  return cookies();\n}\n',
    ),
  );
  assert.equal(tie.delivered, true);
  assert.ok(tie.hint.includes("TypeScript 抑制指令"), `expected stable ID E08 to win, got ${tie.hint}`);
  assert.ok(!tie.hint.includes("客户端"), `E12 must not be delivered when E08 wins, got ${tie.hint}`);
  assert.equal(tie.entries.length, 1);
  assert.deepEqual(Object.keys(tie.returned), ["entries"]);
});

test("T27 enhancement merge: E07 merges into E03 and R09 merges into R08 without standalone delivery", () => {
  const base = fresh();
  const baseStatus = base.runTurn(okBash("git status --short", "UU shared.txt\n"));
  assert.ok(baseStatus.hint.includes("未合并路径 shared.txt"));
  assert.ok(!baseStatus.hint.includes("基线"));

  const enhanced = fresh();
  enhanced.runTurn(read("shared.txt", DIFF3_MARKERS));
  const enhancedStatus = enhanced.runTurn(okBash("git status --short", "UU shared.txt\n"));
  assert.ok(enhancedStatus.hint.includes("未合并路径 shared.txt"));
  assert.ok(enhancedStatus.hint.includes("基线 L5"));
  assert.ok(enhancedStatus.hint.includes("当前侧 L3"));
  assert.ok(enhancedStatus.hint.includes("传入侧 L7"));
  assert.notEqual(enhancedStatus.hint, baseStatus.hint);
  assert.equal(enhancedStatus.entries.length, 1);

  const e07Alone = fresh();
  e07Alone.runTurn(read("shared.txt", DIFF3_MARKERS));
  const noUnmerged = e07Alone.runTurn(okBash("git status --short", "M  shared.txt\n"));
  assert.equal(noUnmerged.delivered, false);

  const r08Only = fresh();
  const fail = () => bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 });
  const before = "export function sum(a, b) {\n  return a - b;\n}\n";
  const after1 = "export function sum(a, b) {\n  return a + b + 0;\n}\n";
  const after2 = "export function sum(a, b) {\n  return a + b + 1;\n}\n";
  const r08Results = r08Only.runTurns([
    fail(),
    read("src/calc.mjs", before),
    edit("src/calc.mjs", before, after1),
    fail(),
    edit("src/calc.mjs", after1, after2),
    fail(),
  ]);
  const r08Final = r08Results[r08Results.length - 1];
  assert.ok(r08Final.hint.includes("修复尝试 2 次"));
  assert.ok(!r08Final.hint.includes("往返"));

  const roundTrip = fresh();
  const rtResults = roundTrip.runTurns([
    fail(),
    read("src/calc.mjs", before),
    edit("src/calc.mjs", before, after1.replace("a + b + 0", "a + b")),
    fail(),
    edit("src/calc.mjs", after1.replace("a + b + 0", "a + b"), before),
    fail(),
  ]);
  const rtFinal = rtResults[rtResults.length - 1];
  assert.ok(rtFinal.hint.includes("修复尝试 2 次"));
  assert.ok(rtFinal.hint.includes("往返 1 次"));
  assert.ok(rtFinal.hint.includes("回到此前状态"));
  assert.equal(rtFinal.entries.length, 1);

  const r09Alone = fresh();
  r09Alone.runTurns([fail(), fail()]);
  assert.equal(r09Alone.deliveredEntries().length, 0);
});

test("T27 generated provenance: stack-specific rules win over generic E27 without duplicate delivery", () => {
  const flutter = fresh();
  flutter.runTurns([
    read("lib/receipt.g.dart", FLUTTER_GENERATED_BASE),
    read("lib/receipt.dart", FLUTTER_SOURCE_FILE),
  ]);
  const flutterEdit = flutter.runTurn(
    edit("lib/receipt.g.dart", FLUTTER_GENERATED_BASE, FLUTTER_GENERATED_BASE.replace("json['code']", "json['receipt_code']")),
  );
  assert.equal(flutterEdit.delivered, true);
  assert.ok(flutterEdit.hint.includes("part 对应"));
  assert.ok(flutterEdit.hint.includes("lib/receipt.dart"));
  assert.ok(!flutterEdit.hint.includes("可见映射"), `generic E27 wording must not duplicate: ${flutterEdit.hint}`);
  assert.equal(flutterEdit.entries.length, 1);

  const generic = fresh();
  generic.runTurns([
    read("package.json", GENERIC_PACKAGE),
    read("schema/routes.json", '{"routes":["/health"]}\n'),
    read("scripts/gen-client.mjs", GENERIC_GENERATOR),
    read("src/generated/client.mjs", GENERIC_TARGET),
  ]);
  const genericEdit = generic.runTurn(edit("src/generated/client.mjs", GENERIC_TARGET, GENERIC_TARGET.replace('"/health"', '"/healthz"')));
  assert.equal(genericEdit.delivered, true);
  assert.ok(genericEdit.hint.includes("可见映射"));
  assert.ok(genericEdit.hint.includes("schema/routes.json"));
  assert.ok(genericEdit.hint.includes("scripts/gen-client.mjs"));
  assert.equal(genericEdit.entries.length, 1);
});

test("T27 budget: one per turn, at most three per user request, retry/tool/extension entries do not reset, suppressed not queued", () => {
  const session = fresh();
  const command = (key) => bash(`pytest -k ${key}`, "1 deselected in 0.00s\n", { exitCode: 5 });
  const results = session.runTurns([command("a"), command("b"), command("c"), command("d")]);
  assert.deepEqual(results.map((result) => result.delivered), [true, true, true, false]);
  for (const result of results) assert.ok(result.entries.length <= 1);
  assert.equal(session.deliveredEntries().length, 3);

  // Tool text, extension custom_message and another extension's context_edit do not reset the budget.
  appendRawEntry(session, {
    type: "custom_message",
    id: "custom-message-1",
    customType: "other-extension",
    content: "noise text from another extension",
    display: false,
  });
  const lastResultId = results[results.length - 1].targetEntryId;
  appendRawEntry(session, {
    type: "context_edit",
    id: "other-extension-edit",
    targetId: lastResultId,
    replacement: { content: [{ type: "text", text: "other extension rewrite" }] },
  });
  const fifth = session.runTurn(command("e"));
  assert.equal(fifth.delivered, false, "tool text/custom message/other context_edit must not reset the budget");
  assert.equal(session.deliveredEntries().length, 3);

  // Suppressed fourth fact is not re-delivered after a new user request (and history dedupe suppresses the repeat).
  session.userMessage("next request");
  const repeatedFourth = session.runTurn(command("d"));
  assert.equal(repeatedFourth.delivered, false, "suppressed fact must not be re-delivered");
  const sixth = session.runTurn(command("f"));
  assert.equal(sixth.delivered, true);
  assert.equal(session.deliveredEntries().length, 4);
  assert.equal(sixth.hint, F03_HINT);
});

test("T27 budget: hint 256/257 UTF-8 bytes including label and draft exactly 16 KiB / one byte over", () => {
  const f01Hint = (path) => `${SOURCE_LABEL} 此前成功读取的相近路径：${path}（未重新检查，不确认仍存在）。`;
  const candidateFor = (n) => `src/${"a".repeat(n)}.ts`;
  const missingFor = (n) => `src/${"a".repeat(n - 1)}b.ts`;

  const exactSession = fresh();
  exactSession.runTurn(read(candidateFor(125), "export const a = 1;\n"));
  const exact = exactSession.runTurn({
    kind: "read-error",
    path: missingFor(125),
    text: `ENOENT: no such file or directory, open '${exactSession.state.cwd}/${missingFor(125)}'`,
  });
  assert.equal(exact.delivered, true);
  assert.equal(utf8ByteLength(f01Hint(candidateFor(125))), MAX_HINT_BYTES);
  assert.equal(utf8ByteLength(exact.hint), 256);
  assertSourceLabeledHint(exact.hint);

  const overSession = fresh();
  overSession.runTurn(read(candidateFor(126), "export const a = 1;\n"));
  const over = overSession.runTurn({
    kind: "read-error",
    path: missingFor(126),
    text: `ENOENT: no such file or directory, open '${overSession.state.cwd}/${missingFor(126)}'`,
  });
  assert.equal(utf8ByteLength(f01Hint(candidateFor(126))), 257);
  assert.equal(over.delivered, false);

  const buildDraft = (output) => ({
    type: "context_edit",
    targetId: "aaaaaaaa",
    replacement: {
      content: [
        { type: "text", text: `${output}\n\nCommand exited with code 5` },
        { type: "text", text: F03_HINT },
      ],
    },
  });
  const baseOutput = QUESTION_PYTEST_EMPTY;
  const baseBytes = Buffer.byteLength(JSON.stringify(buildDraft(baseOutput)), "utf8");
  const padTo = (targetBytes) => `${baseOutput}${"x".repeat(targetBytes - baseBytes)}`;

  for (const [delta, shouldDeliver] of [[0, true], [1, false]]) {
    const session = fresh();
    const output = padTo(16 * 1024 + delta);
    const result = session.runTurn({
      kind: "bash",
      command: "pytest",
      output,
      exitCode: 5,
      targetEntryId: "aaaaaaaa",
    });
    const draftBytes = Buffer.byteLength(JSON.stringify(buildDraft(output)), "utf8");
    assert.equal(draftBytes, 16 * 1024 + delta);
    if (shouldDeliver) {
      assert.equal(result.delivered, true);
      const actualDraft = {
        type: "context_edit",
        targetId: result.draft.targetId,
        replacement: result.draft.replacement,
      };
      assert.equal(Buffer.byteLength(JSON.stringify(actualDraft), "utf8"), 16 * 1024);
    } else {
      assert.equal(result.delivered, false);
    }
  }
});

test("T27 budget: history window boundary retains 16 verified records and drops the 17th oldest", () => {
  const extraReads = (count) =>
    Array.from({ length: count }, (_, index) => read(`src/other-${index}.ts`, `export const value${index} = ${index};\n`));

  const within = fresh();
  within.runTurn(read("src/pay.ts", "export const price = (n) => n * 2;\n"));
  within.runTurns(extraReads(15));
  const hit = within.runTurn({
    kind: "read-error",
    path: "src/payy.ts",
    text: `ENOENT: no such file or directory, open '${within.state.cwd}/src/payy.ts'`,
  });
  assert.equal(hit.delivered, true, "candidate read is still within the 16-record history window");

  const outside = fresh();
  outside.runTurn(read("src/pay.ts", "export const price = (n) => n * 2;\n"));
  outside.runTurns(extraReads(16));
  const silent = outside.runTurn({
    kind: "read-error",
    path: "src/payy.ts",
    text: `ENOENT: no such file or directory, open '${outside.state.cwd}/src/payy.ts'`,
  });
  assert.equal(silent.delivered, false, "candidate read fell out of the 16-record history window");
});

test("T27 security: sensitive original block, unknown rewrite, pure append, hidden content and invalid evidence", () => {
  const secret = `token=${"ghp_" + "a".repeat(24)}`;
  const sensitive = fresh();
  const sensitiveTurn = sensitive.runTurn(bash("pytest", `${QUESTION_PYTEST_EMPTY}${secret}\n`, { exitCode: 5 }));
  assert.equal(sensitiveTurn.delivered, false, "sensitive content in preserved original block abandons the whole draft");
  assert.equal(sensitive.deliveredEntries().length, 0);
  assert.ok(!sensitiveTurn.hint.includes(secret));

  const clean = fresh();
  const cleanTurn = clean.runTurn(bash("pytest", QUESTION_PYTEST_EMPTY, { exitCode: 5 }));
  assert.equal(cleanTurn.delivered, true);
  assert.ok(!cleanTurn.hint.includes("collected 0 items"), "hint must not echo original output");

  const unknownRewrite = fresh();
  const rewritten = unknownRewrite.runTurn({
    ...bash("pytest", QUESTION_PYTEST_EMPTY, { exitCode: 5 }),
    finalContentBlocks: [{ type: "text", text: "UNKNOWN_REWRITE_OUTPUT" }],
  });
  assert.equal(rewritten.delivered, false, "unknown rewrite of native result must be rejected");

  const pureAppend = fresh();
  const nativeText = `${QUESTION_PYTEST_EMPTY}\n\nCommand exited with code 5`;
  const appended = pureAppend.runTurn({
    ...bash("pytest", QUESTION_PYTEST_EMPTY, { exitCode: 5 }),
    finalContentBlocks: [{ type: "text", text: nativeText }, { type: "text", text: "LENS_DIAGNOSTIC" }],
  });
  assert.equal(appended.delivered, true);
  assert.equal(appended.draft.replacement.content.length, 3);
  assert.deepEqual(appended.draft.replacement.content.slice(0, 2), [
    { type: "text", text: nativeText },
    { type: "text", text: "LENS_DIAGNOSTIC" },
  ]);

  const hidden = fresh();
  const readResult = hidden.runTurn(read("src/pay.ts", "export const price = (n) => n * 2;\n"));
  hidden.hideEntry(readResult.targetEntryId);
  const hiddenTurn = hidden.runTurn({
    kind: "read-error",
    path: "src/payy.ts",
    text: `ENOENT: no such file or directory, open '${hidden.state.cwd}/src/payy.ts'`,
  });
  assert.equal(hiddenTurn.delivered, false, "hidden projection content must not be used or restored");

  const untrusted = fresh({ trusted: false });
  assert.equal(untrusted.runTurn(bash("pytest", QUESTION_PYTEST_EMPTY, { exitCode: 5 })).delivered, false);
  const aborted = fresh({ aborted: true });
  assert.equal(aborted.runTurn(bash("pytest", QUESTION_PYTEST_EMPTY, { exitCode: 5 })).delivered, false);

  const rewrittenArgs = fresh();
  const rewrittenArgsTurn = rewrittenArgs.runTurn({
    ...bash("pytest", QUESTION_PYTEST_EMPTY, { exitCode: 5 }),
    observationInput: { command: "pytest -k rewritten" },
  });
  assert.equal(rewrittenArgsTurn.delivered, false, "execution arguments differing from model request must be rejected");

  const nested = fresh();
  const nestedTurn = nested.runTurn({
    ...bash("pytest", QUESTION_PYTEST_EMPTY, { exitCode: 5 }),
    parentToolCallId: "parent-call",
  });
  assert.equal(nestedTurn.delivered, false, "nested tool call must be rejected");

  const nonBuiltin = fresh({ getAllTools: () => [{ name: "bash", sourceInfo: { source: "extension", path: "ext:bash" } }] });
  assert.equal(nonBuiltin.runTurn(bash("pytest", QUESTION_PYTEST_EMPTY, { exitCode: 5 })).delivered, false);

  const zeroDuration = fresh();
  const zeroTurn = zeroDuration.runTurn({ ...bash("pytest", QUESTION_PYTEST_EMPTY, { exitCode: 5 }), durationMs: 0 });
  assert.equal(zeroTurn.delivered, true, "zero execution duration is valid evidence");

  const readOnly = fresh();
  const readTurn = readOnly.runTurn(read("src/model.ts", "// @ts-ignore\n<<<<<<< HEAD\nconst value = 1;\n"));
  assert.equal(readTurn.delivered, false, "successful read must never receive an appended hint");
});

test("T27 security: cross-package same name and opposite project conventions stay silent", () => {
  const crossPackage = fresh();
  crossPackage.runTurns([
    read("pyproject.toml", '[project]\nname = "root"\ndependencies = ["taxcalc==2.7.1"]\n'),
    read("apps/web/uv.lock", 'version = 1\n[[package]]\nname = "taxcalc"\nversion = "2.7.0"\n'),
  ]);
  const crossEdit = crossPackage.runTurn(
    edit("apps/web/uv.lock", 'version = 1\n[[package]]\nname = "taxcalc"\nversion = "2.7.0"\n', 'version = 1\n[[package]]\nname = "taxcalc"\nversion = "2.7.1"\n'),
  );
  assert.equal(crossEdit.delivered, false, "root manifest must not authorize a different package's uv.lock");

  const angular = fresh();
  const angularBefore = `import { Component } from "@angular/core";\nimport { FormsModule } from "@angular/forms";\n@Component({\n  standalone: true,\n  selector: "app-standalone",\n  template: "<form></form>",\n})\nexport class StandalonePanel {}\n`;
  angular.runTurns([
    read("package.json", JSON.stringify({ dependencies: { "@angular/core": "^19.0.0" } })),
    read("src/standalone.ts", angularBefore),
  ]);
  const angularTurn = angular.runTurn(
    edit("src/standalone.ts", angularBefore, angularBefore.replace('  selector: "app-standalone",', '  selector: "app-standalone",\n  imports: [FormsModule],')),
  );
  assert.equal(angularTurn.delivered, false, "standalone:true is the opposite Angular convention");

  const tailwind = fresh();
  const v3Css = '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n@config "../theme.cjs";\n';
  tailwind.runTurns([
    read("old/package.json", JSON.stringify({ dependencies: { tailwindcss: "^3.4" }, scripts: { watch: "npx tailwindcss -i ./src/input.css -o public/app.css" } })),
    read("old/src/input.css", v3Css),
  ]);
  const tailwindTurn = tailwind.runTurn(
    edit("old/src/input.css", v3Css, "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n"),
  );
  assert.equal(tailwindTurn.delivered, false, "Tailwind v3 entry is the opposite convention");

  const rails = fresh();
  const downBefore = "class Cleanup < ActiveRecord::Migration[7.1]\n  def down\n  end\nend\n";
  rails.runTurns([
    read("Gemfile", 'source "https://rubygems.org"\ngem "rails", "~> 7.1"\n'),
    read("db/migrate/20261224090000_cleanup.rb", downBefore),
  ]);
  const railsTurn = rails.runTurn(
    edit("db/migrate/20261224090000_cleanup.rb", downBefore, "class Cleanup < ActiveRecord::Migration[7.1]\n  def down\n    remove_column :items, :tax, :decimal\n  end\nend\n"),
  );
  assert.equal(railsTurn.delivered, false, "Rails down migration is excluded");
});

test("T27 offline regression and license/modification notes: no upstream runtime, no extra dependencies, traceability recorded", () => {
  const manifest = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  assert.equal(manifest.dependencies, undefined, "no runtime dependencies may be added");
  assert.deepEqual(Object.keys(manifest.peerDependencies ?? {}), ["@earendil-works/pi-coding-agent"]);
  assert.deepEqual(manifest.pi?.extensions, ["./extensions/pi-modulator.ts"]);
  assert.deepEqual(Object.keys(manifest.devDependencies ?? {}).sort(), ["@types/node", "typescript"]);

  const runtimeFiles = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(?:ts|mjs|js)$/.test(name)) runtimeFiles.push(full);
    }
  };
  walk(join(repoRoot, "src"));
  walk(join(repoRoot, "extensions"));
  assert.ok(runtimeFiles.length > 50, "runtime source scan must cover the extension");
  for (const file of runtimeFiles) {
    const text = readFileSync(file, "utf8");
    assert.ok(!text.includes("/data/modulator"), `${file} must not reference upstream runtime path`);
    assert.ok(!/from\s+["']@pathguided/.test(text), `${file} must not import upstream packages`);
    assert.ok(!/from\s+["'][^"']*modulator\/src\//.test(text), `${file} must not import upstream source`);
  }

  const entry = readFileSync(join(repoRoot, "extensions", "pi-modulator.ts"), "utf8");
  assert.ok(entry.includes("../src/pipeline.ts"));
  const ruleFiles = readdirSync(join(repoRoot, "src", "rules")).filter((name) => name.endsWith(".ts"));
  const traced = ruleFiles.filter((name) => readFileSync(join(repoRoot, "src", "rules", name), "utf8").includes("Upstream ID"));
  assert.ok(traced.length >= 70, `upstream ID traceability comments expected across rule modules, got ${traced.length}`);

  // Independent implementation: no upstream LICENSE/NOTICE files copied into the repo.
  assert.equal(existsSync(join(repoRoot, "LICENSE")), false);
  assert.equal(existsSync(join(repoRoot, "NOTICE")), false);
  assert.equal(existsSync(join(repoRoot, "LICENSE.apache-2.0")), false);

  const acceptance = readFileSync(join(repoRoot, "docs", "acceptance.md"), "utf8");
  assert.ok(acceptance.includes("许可与修改说明"), "acceptance checklist must document license/modification notes");
  assert.ok(acceptance.includes("不加载上游运行时"), "acceptance checklist must record upstream runtime isolation");
  assert.ok(acceptance.includes("整包离线回归"), "acceptance checklist must record offline regression commands/results");
});
