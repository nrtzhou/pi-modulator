import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { isHintWithinLimit } from "../src/limits.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { R08_PRIORITY, R08_RULE_ID, R08_UPSTREAM_ID, evaluateStuckRepairTabuLedger } from "../src/rules/stuck-repair-tabu-ledger.ts";
import { PYTEST_FAIL_OUTPUT, PYTEST_PASS_OUTPUT, r08Hint, r09Hint } from "./t14-helpers.mjs";
import {
  PYTEST_OTHER_FAIL_OUTPUT,
  PYTEST_SAME_NAME_OTHER_PACKAGE,
  bashRecord,
  editRecord,
  failureTurn,
  nodeFailOutput,
  readRecord,
  withId,
  writeRecord,
} from "./t14-unit-fixtures.mjs";

test("T14 R08 ledger: repeated same failure after distinct modifications reports attempts; direct reruns, scope changes and same-name packages stay silent", () => {
  const f0 = bashRecord("f0", "pytest tests", PYTEST_FAIL_OUTPUT, 1);
  const m1 = editRecord("m1", "src/calc.mjs", "return a - b;", "return a + b;");
  const hit1 = evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, m1]));
  assert.notEqual(hit1, null);
  assert.equal(hit1.ruleId, R08_RULE_ID);
  assert.equal(hit1.upstreamId, R08_UPSTREAM_ID);
  assert.equal(hit1.priority, R08_PRIORITY);
  assert.equal(hit1.hint, r08Hint(1));
  assert.ok(hit1.hint.startsWith(SOURCE_LABEL));
  assert.ok(isHintWithinLimit(hit1.hint));
  const viaRules = evaluateRules(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, m1]));
  assert.deepEqual(viaRules.map((candidate) => candidate.ruleId), ["R08"]);

  const f1 = withId(f0, "f1");
  const directRerun = evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, m1, f1]));
  assert.equal(directRerun.factKey, hit1.factKey, "rerun without modification keeps the same fact and count");
  assert.equal(evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [])), null);
  assert.equal(evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0])), null, "direct rerun after first failure is not a repair");

  const m2 = editRecord("m2", "src/calc.mjs", "return a + b;", "return a * b;");
  const hit2 = evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, m1, f1, m2]));
  assert.notEqual(hit2, null);
  assert.equal(hit2.hint, r08Hint(2));
  assert.notEqual(hit2.factKey, hit1.factKey);
  assert.equal(hit2.priority, R08_PRIORITY);

  const scopeChange = evaluateStuckRepairTabuLedger(failureTurn("pytest tests/other", PYTEST_FAIL_OUTPUT, [f0, m1]));
  assert.equal(scopeChange, null, "different command scope is a different verification");
  const sameNameOtherPackage = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_SAME_NAME_OTHER_PACKAGE, [f0, m1]),
  );
  assert.equal(sameNameOtherPackage, null, "same test name in another package does not match");
  const failureFeatureChanged = evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_OTHER_FAIL_OUTPUT, [f0, m1]));
  assert.equal(failureFeatureChanged, null);

  const nodeF0 = bashRecord("nf0", "node --test tests/a.test.mjs", nodeFailOutput("same", "tests/a.test.mjs", 3), 1);
  const nodeM1 = editRecord("nm1", "src/a.mjs", "const a = 1;", "const a = 2;");
  const nodeHit = evaluateStuckRepairTabuLedger(
    failureTurn("node --test tests/a.test.mjs", nodeFailOutput("same", "tests/a.test.mjs", 20, "7.7"), [nodeF0, nodeM1]),
  );
  assert.notEqual(nodeHit, null, "node test line drift still matches");
  assert.equal(nodeHit.hint, r08Hint(1));
});

test("T14 R08 ledger: success recovery resets the streak; zero-test exits do not and failed edits/extra commands stay bounded", () => {
  const f0 = bashRecord("f0", "pytest tests", PYTEST_FAIL_OUTPUT, 1);
  const m1 = editRecord("m1", "src/calc.mjs", "return a - b;", "return a + b;");
  const pass = bashRecord("pass", "pytest tests", PYTEST_PASS_OUTPUT, 0);
  const m2 = editRecord("m2", "src/calc.mjs", "return a + b;", "return a * b;");
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, m1, pass, m2])),
    null,
    "a passing run of the same command resets the failure streak",
  );
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, m1, pass, m2])),
    null,
    "the first failure after recovery is a new baseline",
  );
  const fAfter1 = withId(f0, "f-after-1");
  const m3 = editRecord("m3", "src/calc.mjs", "return a * b;", "return a / b;");
  const afterRecovery = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, m1, pass, m2, fAfter1, m3]),
  );
  assert.notEqual(afterRecovery, null);
  assert.equal(afterRecovery.hint, r08Hint(1), "the count restarts after recovery");

  const zeroTestExit = bashRecord("zero", "pytest tests", "no tests ran in 0.01s\n", 0);
  const zeroDidNotReset = evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, m1, zeroTestExit]));
  assert.notEqual(zeroDidNotReset, null, "zero-test exit 0 is not a passing baseline");

  const failedEdit = {
    ...editRecord("failed-edit", "src/calc.mjs", "missing", "x"),
    isError: true,
    text: "Could not find text in src/calc.mjs.",
  };
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, failedEdit])),
    null,
    "failed edits do not count as modifications",
  );

  const read = readRecord("read", "src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n");
  assert.notEqual(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, read, m1])),
    null,
    "reads and known read-only git commands are neutral",
  );
  const gitStatus = bashRecord("status", "git status --short", " M src/calc.mjs\n", 0);
  assert.notEqual(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, gitStatus, m1])),
    null,
  );

  const unknownCommand = bashRecord("unknown", "printf 'touched'\n", "touched", 0);
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, unknownCommand, m1])),
    null,
    "an unknown command between failures breaks the verified chain",
  );
  const writeMod = writeRecord("write", "src/calc.mjs", "export function sum(a, b) {\n  return a + b;\n}\n");
  assert.notEqual(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, writeMod])),
    null,
    "verified writes count as modifications",
  );
});

test("T14 R08 ledger: hidden or rewritten projections and the 16-result window invalidate evidence without side effects", () => {
  const f0 = bashRecord("f0", "pytest tests", PYTEST_FAIL_OUTPUT, 1);
  const m1 = editRecord("m1", "src/calc.mjs", "return a - b;", "return a + b;");
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [{ ...f0, visible: false }, m1])),
    null,
    "hidden prior failure projection is not reused",
  );
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, { ...m1, projectedArgs: { path: "src/other.mjs", edits: m1.args.edits } }])),
    null,
    "rewritten prior edit projection invalidates history",
  );
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [{ ...f0, projectedArgs: { command: "echo not-pytest" } }, m1])),
    null,
    "rewritten prior bash command invalidates history",
  );
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, { ...m1, visible: false }])),
    null,
    "hidden modification is not counted",
  );
  const fillers = Array.from({ length: 14 }, (_, index) =>
    readRecord(`r${index}`, `src/f${index}.mjs`, `export const f${index} = ${index};\n`),
  );
  const fullWindow = [f0, m1, ...fillers];
  assert.equal(fullWindow.length, 16);
  assert.notEqual(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, fullWindow)),
    null,
    "failure at the oldest slot of the 16-result window is still visible",
  );
  const dropped = [m1, ...fillers, readRecord("extra", "src/extra.mjs", "export const extra = 1;\n")];
  assert.equal(dropped.length, 16);
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, dropped)),
    null,
    "failure dropped out of the 16-result window stops counting",
  );

  const history = [f0, m1];
  const turn = failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, history);
  const before = JSON.stringify({ history, entries: turn.contextEntries, messages: turn.contextMessages });
  const first = evaluateStuckRepairTabuLedger(turn);
  const second = evaluateStuckRepairTabuLedger(turn);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify({ history, entries: turn.contextEntries, messages: turn.contextMessages }), before);
});

test("T14 R09 oscillation: verified round-trip edits merge a current change summary into the same R08 hint", () => {
  const initial = "export function sum(a, b) {\n  return a - b;\n}\n";
  const read = readRecord("read", "src/calc.mjs", initial);
  const f0 = bashRecord("f0", "pytest tests", PYTEST_FAIL_OUTPUT, 1);
  const m1 = editRecord("m1", "src/calc.mjs", "return a - b;", "return a + b;");
  const m2 = editRecord("m2", "src/calc.mjs", "return a + b;", "return a - b;");

  const f1 = withId(f0, "f1");
  const oscillating = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [read, f0, m1, f1, m2]),
  );
  assert.notEqual(oscillating, null);
  assert.equal(oscillating.ruleId, R08_RULE_ID);
  assert.equal(oscillating.upstreamId, R08_UPSTREAM_ID, "R09 never emits a standalone candidate");
  assert.equal(oscillating.hint, r09Hint(2, "src/calc.mjs", 1, "已回到修改前内容"));
  assert.ok(isHintWithinLimit(oscillating.hint));
  assert.ok(oscillating.hint.startsWith(SOURCE_LABEL));
  assert.equal(oscillating.hint.includes("return a"), false);
  assert.equal(evaluateRules(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [read, f0, m1, f1, m2])).length, 1);

  const nonOscillating = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [
      read,
      f0,
      m1,
      f1,
      editRecord("m2b", "src/calc.mjs", "return a + b;", "return a * b;"),
    ]),
  );
  assert.notEqual(nonOscillating, null);
  assert.equal(nonOscillating.hint, r08Hint(2));
  assert.notEqual(nonOscillating.hint, oscillating.hint, "the same failure with round-trip evidence carries the extra change fact");
  assert.equal(nonOscillating.ruleId, oscillating.ruleId);

  const inverseWithoutRead = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, m1, f1, m2]),
  );
  assert.notEqual(inverseWithoutRead, null);
  assert.equal(inverseWithoutRead.hint, r09Hint(2, "src/calc.mjs", 1, "已回到修改前内容"));

  const partialOscillation = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [
      readRecord("read2", "src/calc.mjs", "line one\nline two\n"),
      f0,
      {
        ...editRecord("m3", "src/calc.mjs", "line one", "line one changed"),
        args: { path: "src/calc.mjs", edits: [{ oldText: "line one", newText: "line one changed" }, { oldText: "line two", newText: "line two changed" }] },
        text: "Successfully replaced 2 block(s) in src/calc.mjs.",
      },
      f1,
      editRecord("m4", "src/calc.mjs", "line one changed", "line one"),
    ]),
  );
  assert.notEqual(partialOscillation, null);
  assert.equal(partialOscillation.hint, r09Hint(2, "src/calc.mjs", 1, "仍有修改保留"));

  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [read, m1, m2])),
    null,
    "oscillation without an established R08 repair ledger is silent",
  );
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_OTHER_FAIL_OUTPUT, [read, f0, m1, f0, m2])),
    null,
    "changing the failure feature drops the R08/R09 hint",
  );
  assert.equal(
    evaluateStuckRepairTabuLedger(failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [read, f0, m1, m2]))?.hint,
    r09Hint(1, "src/calc.mjs", 1, "已回到修改前内容"),
    "oscillation within one repair interval still counts as one attempt",
  );

  const longPath = `src/${"a".repeat(150)}.mjs`;
  const longInitial = "const value = 1;\n";
  const longOscillation = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [
      readRecord("read-long", longPath, longInitial),
      f0,
      editRecord("m-long1", longPath, "const value = 1;", "const value = 2;"),
      f1,
      editRecord("m-long2", longPath, "const value = 2;", "const value = 1;"),
    ]),
  );
  assert.notEqual(longOscillation, null);
  assert.ok(isHintWithinLimit(longOscillation.hint));
  assert.equal(longOscillation.hint.includes(longPath), false);
  assert.match(longOscillation.hint, /已验证修改往返 1 次/);
});

test("T14 R09 oscillation evidence: writes, returned states, multiple paths and invalidations stay bounded and observational", () => {
  const initialA = "const a = 1;\n";
  const initialB = "const b = 1;\n";
  const readA = readRecord("read-a", "src/a.mjs", initialA);
  const readB = readRecord("read-b", "src/b.mjs", initialB);
  const f0 = bashRecord("f0", "pytest tests", PYTEST_FAIL_OUTPUT, 1);
  const f1 = withId(f0, "f1");
  const f2 = withId(f0, "f2");
  const f3 = withId(f0, "f3");
  const writeX = writeRecord("wx", "src/a.mjs", "const a = 2;\n");
  const writeBack = writeRecord("wb", "src/a.mjs", initialA);
  const writeHit = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [readA, f0, writeX, f1, writeBack]),
  );
  assert.equal(writeHit.hint, r09Hint(2, "src/a.mjs", 1));
  const directRerun = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [readA, f0, writeX, f1, writeBack, f2]),
  );
  assert.equal(directRerun.factKey, writeHit.factKey, "enhanced fact is deduplicated on direct reruns");
  assert.equal(directRerun.hint, writeHit.hint);

  const m1 = editRecord("m1", "src/a.mjs", "const a = 1;", "const a = 2;");
  const m2 = editRecord("m2", "src/a.mjs", "const a = 2;", "const a = 3;");
  const m3 = editRecord("m3", "src/a.mjs", "const a = 3;", "const a = 2;");
  const returned = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [readA, f0, m1, f1, m2, f2, m3]),
  );
  assert.equal(returned.hint, r09Hint(3, "src/a.mjs", 1, "回到此前状态"));

  const m1a = editRecord("m1a", "src/a.mjs", "const a = 1;", "const a = 2;");
  const m1b = editRecord("m1b", "src/b.mjs", "const b = 1;", "const b = 2;");
  const m2a = editRecord("m2a", "src/a.mjs", "const a = 2;", "const a = 1;");
  const m2b = editRecord("m2b", "src/b.mjs", "const b = 2;", "const b = 1;");
  const multi = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [readA, readB, f0, m1a, m1b, f1, m2a, m2b]),
  );
  assert.equal(
    multi.hint,
    `${SOURCE_LABEL} 同一验证失败特征在修复尝试 2 次后仍重复出现；当前变化：src/b.mjs 等 2 个文件 往返 2 次（已回到修改前内容，未重新检查）。`,
  );

  const nonOscM2 = editRecord("m2c", "src/a.mjs", "const a = 2;", "const a = 3;");
  const hiddenReadBase = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [{ ...readA, visible: false }, f0, m1, f1, nonOscM2]),
  );
  assert.equal(hiddenReadBase.hint, r08Hint(2), "hidden read prevents oscillating summary but keeps base R08");
  assert.equal(
    evaluateStuckRepairTabuLedger(
      failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [f0, { ...readA, visible: false }, m1]),
    ),
    null,
    "hidden record between failure and edit breaks the chain",
  );
  assert.equal(
    evaluateStuckRepairTabuLedger(
      failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [readA, f0, m1, f1, { ...m2, visible: false }]),
    ),
    null,
    "hidden latest modification invalidates the timeline",
  );
  assert.equal(
    evaluateStuckRepairTabuLedger(
      failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [
        readA,
        f0,
        m1,
        f1,
        { ...m2, projectedArgs: { path: "src/other.mjs", edits: m2.args.edits } },
      ]),
    ),
    null,
    "rewritten latest edit projection invalidates the timeline",
  );

  const secret = `ghp_${"a".repeat(24)}`;
  const secretRead = readRecord("secret-read", "src/a.mjs", `const token = "${secret}";\n`);
  const sensitiveBase = evaluateStuckRepairTabuLedger(
    failureTurn("pytest tests", PYTEST_FAIL_OUTPUT, [secretRead, f0, m1, f1, nonOscM2]),
  );
  assert.equal(sensitiveBase.hint, r08Hint(2));
  assert.equal(sensitiveBase.hint.includes(secret), false);

  for (const hint of [writeHit.hint, returned.hint, multi.hint]) {
    assert.ok(isHintWithinLimit(hint));
    assert.equal(/请|建议|停止|放弃|转向|必须/.test(hint), false, `hint must stay observational: ${hint}`);
  }
});
