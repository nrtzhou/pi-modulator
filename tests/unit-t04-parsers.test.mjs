import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { isHintWithinLimit, MAX_HINT_BYTES } from "../src/limits.ts";
import { parseDirectNodeTestCommand } from "../src/node-test-command.ts";
import { buildNodeTestFailureIndex, NODE_TEST_REPORT_MIN_LINES } from "../src/node-test-report.ts";
import { buildShellOutputCompactHint, evaluateShellOutputCompact } from "../src/rules/shell-output-compact.ts";
import { buildTimeoutLivenessHint, evaluateTimeoutLivenessTriage } from "../src/rules/timeout-liveness-triage.ts";
import { hasUnsafeTextMarkers, verifyBashTimeoutText } from "../src/tools.ts";
import { inspectTestProgress } from "../src/test-progress.ts";

function buildSpecReport({ cases, summaryFail = cases.length, padLines = 0, cancelled = 0, duplicateSummary = false, trailing = "" }) {
  const lines = cases.map((_, index) => `✖ case ${index} (1ms)`);
  const summary = [
    `ℹ tests ${summaryFail + cancelled}`,
    "ℹ suites 0",
    "ℹ pass 0",
    `ℹ fail ${summaryFail}`,
    `ℹ cancelled ${cancelled}`,
    "ℹ skipped 0",
    "ℹ todo 0",
    "ℹ duration_ms 1",
  ];
  lines.push(...summary);
  if (duplicateSummary) lines.push(...summary);
  lines.push("", "✖ failing tests:", "");
  cases.forEach((errorLine, index) => {
    lines.push(`test at a.test.mjs:${index + 1}:1`, `✖ case ${index} (1ms)`, `  ${errorLine}`);
    if (index === 0) for (let pad = 0; pad < padLines; pad += 1) lines.push("  pad");
    lines.push("");
  });
  if (trailing) lines.push(trailing);
  return lines.join("\n");
}

function logicalLines(text) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function reportAtLines(targetLines, cases) {
  for (let pad = 0; pad <= 200; pad += 1) {
    const report = buildSpecReport({ cases, padLines: pad });
    if (logicalLines(report).length === targetLines) return report;
  }
  throw new Error(`cannot build report with ${targetLines} lines`);
}

function assertCategorySummary(index) {
  assert.ok(index.totalLines > NODE_TEST_REPORT_MIN_LINES);
  assert.equal(index.summaryFail, index.failureCount);
  const total = index.categories.reduce((sum, category) => sum + category.count, 0);
  assert.equal(total, index.failureCount);
}

test("node-test-report: exact 120 line threshold stays silent and 121 lines index every detail once from line 1", () => {
  const cases = ["AssertionError [ERR_ASSERTION]: expected", "AssertionError [ERR_ASSERTION]: expected", "AssertionError [ERR_ASSERTION]: expected", "Error: boom"];
  const short = reportAtLines(NODE_TEST_REPORT_MIN_LINES, cases);
  assert.equal(logicalLines(short).length, NODE_TEST_REPORT_MIN_LINES);
  assert.equal(buildNodeTestFailureIndex(short), null);

  const long = reportAtLines(NODE_TEST_REPORT_MIN_LINES + 1, cases);
  const index = buildNodeTestFailureIndex(long);
  assert.notEqual(index, null);
  assertCategorySummary(index);
  const lines = logicalLines(long);
  const firstAssertionLine = lines.findIndex((line) => line === "  AssertionError [ERR_ASSERTION]: expected") + 1;
  const firstErrorLine = lines.findIndex((line) => line === "  Error: boom") + 1;
  assert.equal(firstAssertionLine > 1, true);
  assert.deepEqual(index.categories, [
    { category: "AssertionError", count: 3, firstLine: firstAssertionLine },
    { category: "Error", count: 1, firstLine: firstErrorLine },
  ]);
});

test("node-test-report: rejects summary mismatch, duplicate summary, unknown reporter, one category, insufficient repetition and unknown detail formats", () => {
  const four = ["AssertionError [ERR_ASSERTION]: a", "AssertionError [ERR_ASSERTION]: b", "AssertionError [ERR_ASSERTION]: c", "Error: boom"];
  assert.equal(buildNodeTestFailureIndex(buildSpecReport({ cases: four, summaryFail: 5, padLines: 40 })), null);
  assert.equal(buildNodeTestFailureIndex(buildSpecReport({ cases: four, padLines: 40, duplicateSummary: true })), null);
  assert.equal(buildNodeTestFailureIndex(buildSpecReport({ cases: four, padLines: 40, cancelled: 1 })), null);

  const tap = ["TAP version 13", ...Array.from({ length: 130 }, (_, index) => `ok ${index + 1} - case`), "# tests 130", "# pass 130", "# fail 0"].join("\n");
  assert.equal(buildNodeTestFailureIndex(tap), null);

  const oneCategory = buildSpecReport({ cases: Array.from({ length: 8 }, () => "AssertionError [ERR_ASSERTION]: a"), padLines: 20 });
  assert.equal(buildNodeTestFailureIndex(oneCategory), null);
  const twoAndTwo = buildSpecReport({
    cases: ["AssertionError [ERR_ASSERTION]: a", "AssertionError [ERR_ASSERTION]: b", "Error: c", "Error: d"],
    padLines: 30,
  });
  assert.equal(buildNodeTestFailureIndex(twoAndTwo), null);

  const thrownString = buildSpecReport({ cases: ["AssertionError [ERR_ASSERTION]: a", "AssertionError [ERR_ASSERTION]: b", "AssertionError [ERR_ASSERTION]: c", "'test timed out after 1ms'"], padLines: 40 });
  assert.equal(buildNodeTestFailureIndex(thrownString), null);

  const trailing = buildSpecReport({ cases: four, padLines: 40, trailing: "garbage" });
  assert.equal(buildNodeTestFailureIndex(trailing), null);
});

test("node-test-command: accepts only direct node --test with optional simple relative test files", () => {
  for (const command of ["node --test", "node --test many.test.mjs", "node --test tests/a.test.mjs b.test.js", "node --test ./many.test.mjs", "node --test suite.mts"]) {
    assert.notEqual(parseDirectNodeTestCommand(command), null, command);
  }
  for (const command of [
    "node --test --test-reporter=tap many.test.mjs",
    "node --test --watch many.test.mjs",
    "node --test many.test.mjs | cat",
    "set -o pipefail; node --test many.test.mjs | cat",
    "node --test many.test.mjs && echo done",
    "node --test $FILE",
    "node --test ../many.test.mjs",
    "node --test /tmp/many.test.mjs",
    "node --test tests/",
    "node many.test.mjs",
    "npm test",
    "npx node --test",
    "NODE_OPTIONS=--x node --test",
    "node --help",
    "echo node --test",
  ]) {
    assert.equal(parseDirectNodeTestCommand(command), null, command);
  }
});

test("test-progress: recognizes Node spec, TAP, Go and pytest progress and tracks unclosed spans", () => {
  assert.deepEqual(inspectTestProgress("✔ quick one (0.8ms)\n✔ quick two (0.1ms)\n"), { completed: 2, lastProgressLine: 2, openStartLine: undefined });
  assert.deepEqual(inspectTestProgress("▶ suite\n  ✔ first (0.78ms)\n"), { completed: 1, lastProgressLine: 2, openStartLine: 1 });
  assert.deepEqual(inspectTestProgress("ok 1 - first\n# Subtest: hanging\nok 2 - inner\n"), { completed: 2, lastProgressLine: 3, openStartLine: 2 });
  assert.deepEqual(inspectTestProgress("=== RUN TestA\n--- PASS: TestA (0.00s)\n=== RUN TestB\n"), { completed: 1, lastProgressLine: 3, openStartLine: 3 });
  assert.deepEqual(inspectTestProgress("tests/test_a.py::test_one PASSED\ntests/test_a.py::test_two FAILED\n"), { completed: 2, lastProgressLine: 2, openStartLine: undefined });
  assert.deepEqual(inspectTestProgress("﹣ skipped (0.1ms) # SKIP\n✔ todo (0.08ms) # TODO\n"), { completed: 2, lastProgressLine: 2, openStartLine: undefined });
  assert.equal(inspectTestProgress("loading...\nstill working\n"), null);
  assert.equal(inspectTestProgress(""), null);
  assert.deepEqual(inspectTestProgress("✔ a (1ms)\n✖ failing tests:\n\n✖ a (1ms)\n"), { completed: 1, lastProgressLine: 1, openStartLine: undefined });
});

test("verifyBashTimeoutText: accepts only native host timeout shape with explicit matching limit", () => {
  const observation = (text, input = { command: "sleep 5", timeout: 2 }, extra = {}) => ({
    toolName: "bash",
    toolCallId: "call-1",
    input,
    inputKey: "{}",
    content: [{ type: "text", text }],
    details: {},
    structured: undefined,
    isError: true,
    ...extra,
  });
  assert.deepEqual(verifyBashTimeoutText(observation("ok\n\n\nCommand timed out after 2 seconds")), { output: "ok\n", timeoutSeconds: 2 });
  assert.deepEqual(verifyBashTimeoutText(observation("Command timed out after 1 seconds", { command: "sleep", timeout: 1 })), { output: "", timeoutSeconds: 1 });
  assert.equal(verifyBashTimeoutText(observation("ok\nCommand timed out after 2 seconds")), null);
  assert.equal(verifyBashTimeoutText(observation("ok\n\n\nCommand aborted")), null);
  assert.equal(verifyBashTimeoutText(observation("ok\n\n\nCommand timed out after 2 seconds", { command: "sleep", timeout: 1 })), null);
  assert.equal(verifyBashTimeoutText(observation("ok\n\n\nCommand timed out after 2 seconds", { command: "sleep", timeout: 0 })), null);
  assert.equal(verifyBashTimeoutText(observation("ok\n\n\nCommand timed out after 2 seconds", { command: "sleep" })), null);
  assert.equal(verifyBashTimeoutText(observation("ok\n\n\nCommand timed out after 2 seconds", { command: "sleep", timeout: 2 }, { structured: { output: "ok\n", exit_code: 2 } })), null);
  assert.equal(verifyBashTimeoutText(observation("ok\n\n\nCommand timed out after 2 seconds", { command: "sleep", timeout: 2 }, { isError: false })), null);
  assert.equal(hasUnsafeTextMarkers("[Showing last 50.0KB of line 2 (line is 68.4KB). Full output: /tmp/x.log]\nCommand timed out after 1 seconds"), true);
  assert.equal(hasUnsafeTextMarkers("[Showing lines 2-2 of 2 (50.0KB limit). Full output: /tmp/x.log]"), true);
  assert.equal(hasUnsafeTextMarkers("[Showing lines 1-90 of 200. Full output: /tmp/x.log]"), true);
  assert.equal(hasUnsafeTextMarkers("✔ ok (1ms)"), false);
});

test("rule hints stay within 256 UTF-8 bytes and over-limit category lists stay silent", () => {
  const compactHint = buildShellOutputCompactHint({
    totalLines: 196,
    summaryFail: 9,
    failureCount: 9,
    categories: [
      { category: "AssertionError", count: 8, firstLine: 23 },
      { category: "Error", count: 1, firstLine: 63 },
    ],
  });
  assert.equal(compactHint, `${SOURCE_LABEL} 输出内 9 处失败：AssertionError ×8（首处 L23），Error ×1（首处 L63）。仅按类别，不推定同根。`);
  assert.equal(Buffer.byteLength(compactHint, "utf8") <= MAX_HINT_BYTES, true);
  const timeoutHint = buildTimeoutLivenessHint(2, { completed: 2, lastProgressLine: 2, openStartLine: 1 });
  assert.equal(Buffer.byteLength(timeoutHint, "utf8") <= MAX_HINT_BYTES, true);

  const longNames = ["CustomValidationError", "DatabaseConstraintError", "NetworkTransportError", "SerializationFormatError", "AuthorizationPolicyError", "ConfigurationSchemaError"];
  const cases = [];
  for (const name of longNames) for (let index = 0; index < 3; index += 1) cases.push(`${name}: boom`);
  const report = buildSpecReport({ cases, padLines: 40 });
  assert.ok(report.split("\n").length > NODE_TEST_REPORT_MIN_LINES);
  const longHint = buildShellOutputCompactHint({
    totalLines: report.split("\n").length,
    summaryFail: cases.length,
    failureCount: cases.length,
    categories: longNames.map((name, index) => ({ category: name, count: 3, firstLine: 20 + index })),
  });
  assert.equal(isHintWithinLimit(longHint), false);
  assert.equal(
    evaluateShellOutputCompact({
      toolName: "bash",
      isError: true,
      exitCode: 1,
      bashOutput: report,
      input: { command: "node --test a.test.mjs" },
      timeoutSeconds: undefined,
    }),
    null,
  );
});

test("timeout rule ignores non-bash, non-timeout and missing-progress evidence", () => {
  const baseTurn = { toolName: "bash", isError: true, exitCode: undefined, bashOutput: "✔ a (1ms)\n", input: { command: "x", timeout: 1 } };
  assert.equal(evaluateTimeoutLivenessTriage({ ...baseTurn, timeoutSeconds: undefined }), null);
  assert.equal(evaluateTimeoutLivenessTriage({ ...baseTurn, timeoutSeconds: 1, bashOutput: "loading...\n" }), null);
  assert.equal(evaluateTimeoutLivenessTriage({ ...baseTurn, toolName: "read", timeoutSeconds: 1 }), null);
  const hit = evaluateTimeoutLivenessTriage({ ...baseTurn, timeoutSeconds: 1 });
  assert.equal(hit?.ruleId, "R07");
  assert.equal(hit?.upstreamId, "timeout-liveness-triage");
  assert.equal(hit?.hint, timeoutHintForUnit(1, 1, 1));
});

function timeoutHintForUnit(timeoutSeconds, completed, lastLine) {
  return `${SOURCE_LABEL} 命令在 ${timeoutSeconds} 秒时限后被宿主超时终止；超时前可辨测试进度已完成 ${completed} 项（末次进度第 ${lastLine} 行）。不认定末次进度项为卡点。`;
}
