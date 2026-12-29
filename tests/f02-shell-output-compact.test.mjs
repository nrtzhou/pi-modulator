import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
  runPi,
  SOURCE_LABEL,
} from "./harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const NO_INHERITED_TEST_CONTEXT = { NODE_TEST_CONTEXT: undefined, NODE_TEST_WORKER_ID: undefined };

function normalizeNodeTimings(value) {
  const encoded = JSON.stringify(value)
    .replace(/\(\d+(?:\.\d+)?m?s\)/g, "(TIME)")
    .replace(/duration_ms \d+(?:\.\d+)?/g, "duration_ms TIME");
  return JSON.parse(encoded);
}

function reportLines(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function firstMatchLine(text, pattern) {
  const index = reportLines(text).findIndex((line) => pattern.test(line));
  return index >= 0 ? index + 1 : -1;
}

function writeManyFixture(project, name = "many.test.mjs") {
  const lines = [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    "function total(n) { return n; }",
  ];
  for (let value = 1; value <= 8; value += 1) {
    if (value === 3) lines.push('test("parse", () => { throw new Error("parse failed"); });');
    lines.push(`test("total ${value}", () => assert.strictEqual(total(${value}), 0));`);
  }
  writeFileSync(join(project.projectDir, name), `${lines.join("\n")}\n`);
  return name;
}

function writePaddedFixture(project, name, assertions, errors, pad) {
  const lines = ['import test from "node:test";', 'import assert from "node:assert/strict";'];
  for (let index = 1; index <= assertions; index += 1) {
    lines.push(`test("a${index}", () => assert.strictEqual(${index}, 0));`);
  }
  for (let index = 1; index <= errors; index += 1) {
    lines.push(`test("err${index}", () => { throw new Error("boom\\n" + "x\\n".repeat(${pad}) + "end"); });`);
  }
  writeFileSync(join(project.projectDir, name), `${lines.join("\n")}\n`);
  return name;
}

function writeSingleCategoryFixture(project, name = "single.test.mjs") {
  const lines = ['import test from "node:test";', 'import assert from "node:assert/strict";'];
  for (let index = 1; index <= 8; index += 1) {
    lines.push(`test("a${index}", () => assert.strictEqual(${index}, 0));`);
  }
  writeFileSync(join(project.projectDir, name), `${lines.join("\n")}\n`);
  return name;
}

function writeTruncatedFixture(project, name = "trunc.test.mjs") {
  const lines = ['import test from "node:test";', 'import assert from "node:assert/strict";'];
  for (let index = 1; index <= 4; index += 1) {
    lines.push(`test("a${index}", () => assert.strictEqual(${index}, 0));`);
  }
  lines.push('test("err", () => { throw new Error("start\\n" + "y".repeat(80000) + "\\nend"); });');
  writeFileSync(join(project.projectDir, name), `${lines.join("\n")}\n`);
  return name;
}

function writeSensitiveFixture(project, name = "secret.test.mjs") {
  const lines = ['import test from "node:test";', 'import assert from "node:assert/strict";'];
  for (let index = 1; index <= 4; index += 1) {
    lines.push(`test("a${index}", () => assert.strictEqual(${index}, 0));`);
  }
  lines.push(`test("err", () => { throw new Error("token=${"ghp_" + "a".repeat(24)}"); });`);
  writeFileSync(join(project.projectDir, name), `${lines.join("\n")}\n`);
  return name;
}

function findPadForLines(project, name, assertions, errors, targetLines) {
  for (let pad = 0; pad <= 80; pad += 1) {
    writePaddedFixture(project, name, assertions, errors, pad);
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    delete childEnv.NODE_TEST_WORKER_ID;
    const result = spawnSync(process.execPath, ["--test", name], { cwd: project.projectDir, env: childEnv, encoding: "utf8" });
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
    if (reportLines(output).length === targetLines) return pad;
  }
  throw new Error(`could not reach ${targetLines} lines for ${name}`);
}

function syntheticReport({ assertions, errors, summaryFail, padLines = 0 }) {
  const cases = [];
  for (let index = 0; index < assertions; index += 1) {
    cases.push("AssertionError [ERR_ASSERTION]: expected values");
  }
  for (let index = 0; index < errors; index += 1) {
    cases.push("Error: boom");
  }
  const lines = cases.map((_, index) => `✖ case ${index} (1ms)`);
  lines.push(
    `ℹ tests ${summaryFail}`,
    "ℹ suites 0",
    "ℹ pass 0",
    `ℹ fail ${summaryFail}`,
    "ℹ cancelled 0",
    "ℹ skipped 0",
    "ℹ todo 0",
    "ℹ duration_ms 1",
    "",
    "✖ failing tests:",
    "",
  );
  cases.forEach((errorLine, index) => {
    lines.push(`test at a.test.mjs:${index + 1}:1`, `✖ case ${index} (1ms)`, `  ${errorLine}`);
    for (let pad = 0; pad < padLines; pad += 1) lines.push("  pad");
    lines.push("");
  });
  return `${lines.join("\n")}`;
}

function installNodeStub(project) {
  const stubPath = join(project.binDir, "node");
  writeFileSync(
    stubPath,
    '#!/bin/sh\nif [ "$1" = "--test" ] && [ -n "$NODE_STUB_DIR" ] && [ -f "$NODE_STUB_DIR/$2.out" ]; then\n  cat "$NODE_STUB_DIR/$2.out"\n  exit "$(cat "$NODE_STUB_DIR/$2.exit")"\nfi\nexec "$REAL_NODE" "$@"\n',
  );
  chmodSync(stubPath, 0o755);
  const dir = join(project.logsDir, "node-stub");
  mkdirSync(dir, { recursive: true });
  return { dir, write(name, text, exitCode) {
    const target = join(dir, `${name}.out`);
    writeFileSync(join(project.projectDir, name), "// stub fixture\n");
    writeFileSync(target, text);
    writeFileSync(join(dir, `${name}.exit`), String(exitCode));
  } };
}

test("F02 shell-output-compact: real node --test 8+1 report indexes 9 failures once and keeps workflow parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const fixture = writeManyFixture(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `node --test ${fixture}` } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `node --test ${fixture}` } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: NO_INHERITED_TEST_CONTEXT });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 3);
    assert.equal(loaded.providerRequests.length, 3);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 2);
    assert.equal(probeResults[0].isError, true);
    assert.equal(probeResults[0].structuredContent?.exit_code, 1);
    assert.equal(probeResults[0].details?.truncation, undefined);
    const rawOutput = probeResults[0].structuredContent?.output ?? "";
    assert.ok(reportLines(rawOutput).length > 120, "real report must exceed 120 lines");
    const assertionLine = firstMatchLine(rawOutput, /^\s+AssertionError\b/);
    const errorLine = firstMatchLine(rawOutput, /^\s+Error:/);
    assert.ok(assertionLine > 1 && errorLine > assertionLine, "line numbers are 1-based from the original output");

    const expectedHint = `${SOURCE_LABEL} 输出内 9 处失败：AssertionError ×8（首处 L${assertionLine}），Error ×1（首处 L${errorLine}）。仅按类别，不推定同根。`;
    assert.equal(Buffer.byteLength(expectedHint, "utf8") <= 256, true);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1, "the identical repeat fact is suppressed");
    assert.equal(edits[0].replacement.content.length, 2);
    assert.equal(edits[0].replacement.content[0].text, rawOutput + "\n\nCommand exited with code 1");
    assert.deepEqual(edits[0].replacement.content[1], { type: "text", text: expectedHint });
    assert.ok(!expectedHint.includes("parse failed"));
    assert.ok(!expectedHint.includes("boom"));
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
    assert.equal(edits[0].targetId, turnEnds[0].toolResultEntryIds[0]);
    assert.equal(turnEnds[0].toolResults[0].toolName, "bash");
    assert.equal(turnEnds[0].toolResults[0].isError, true);

    assert.deepEqual(
      normalizeNodeTimings(normalizedProviderRequests(loaded, true)),
      normalizeNodeTimings(normalizedProviderRequests(baseline, true)),
    );
    assert.deepEqual(normalizeNodeTimings(normalizedOriginalEvents(loaded)), normalizeNodeTimings(normalizedOriginalEvents(baseline)));
  } finally {
    project.cleanup();
  }
});

test("F02 shell-output-compact: real adjacent reports stay silent for short, single-red, one-category and insufficient repetition", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const one = "one.test.mjs";
    writeFileSync(
      join(project.projectDir, one),
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("only", () => assert.strictEqual(1, 0));\n',
    );
    const threshold120 = "pad120.test.mjs";
    findPadForLines(project, threshold120, 4, 1, 120);
    const singleCategory = writeSingleCategoryFixture(project);
    const twoAndTwo = "twotwo.test.mjs";
    writePaddedFixture(project, twoAndTwo, 2, 2, 30);

    const commands = [one, threshold120, singleCategory, twoAndTwo].map((fixture) => ({
      kind: "toolCalls",
      calls: [{ name: "bash", args: { command: `node --test ${fixture}` } }],
    }));
    const responses = [...commands, { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: NO_INHERITED_TEST_CONTEXT });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 5);
    assert.equal(loaded.providerRequests.length, 5);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);
    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 4);
    for (const record of probeResults) {
      assert.equal(record.isError, true);
      assert.equal(record.structuredContent?.exit_code, 1);
    }
    const lineCounts = probeResults.map((record) => reportLines(record.structuredContent?.output ?? "").length);
    assert.ok(lineCounts[0] < 120, "single TDD red is short");
    assert.equal(lineCounts[1], 120, "exactly 120 lines stays silent");
    assert.ok(lineCounts[2] > 120, "single category report is long");
    assert.ok(lineCounts[3] > 120, "two categories with max count 2 is long");
    assert.deepEqual(
      normalizeNodeTimings(normalizedProviderRequests(loaded, true)),
      normalizeNodeTimings(normalizedProviderRequests(baseline, true)),
    );
  } finally {
    project.cleanup();
  }
});

test("F02 shell-output-compact: 121-line boundary hits with 1-based detail line numbers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const fixture = "pad121.test.mjs";
    findPadForLines(project, fixture, 4, 1, 121);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `node --test ${fixture}` } }] },
      { kind: "text", text: QUESTION },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: NO_INHERITED_TEST_CONTEXT });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    const rawOutput = probeResult.structuredContent?.output ?? "";
    assert.equal(reportLines(rawOutput).length, 121);
    const assertionLine = firstMatchLine(rawOutput, /^\s+AssertionError\b/);
    const errorLine = firstMatchLine(rawOutput, /^\s+Error:/);
    const hint = `${SOURCE_LABEL} 输出内 5 处失败：AssertionError ×4（首处 L${assertionLine}），Error ×1（首处 L${errorLine}）。仅按类别，不推定同根。`;
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: hint });
    assert.ok(!hint.includes("a1") && !hint.includes("err1"));
  } finally {
    project.cleanup();
  }
});

test("F02 shell-output-compact: fixed report replay hits valid output and rejects summary mismatch and unknown reporter", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const stub = installNodeStub(project);
    const valid = syntheticReport({ assertions: 3, errors: 1, summaryFail: 4, padLines: 30 });
    assert.ok(reportLines(valid).length > 120);
    const mismatch = syntheticReport({ assertions: 3, errors: 1, summaryFail: 5, padLines: 30 });
    assert.ok(reportLines(mismatch).length > 120);
    const tap = [
      "TAP version 13",
      ...Array.from({ length: 130 }, (_, index) => `ok ${index + 1} - case ${index + 1}`),
      "# tests 130",
      "# pass 130",
      "# fail 0",
    ].join("\n");
    stub.write("valid.test.mjs", `${valid}\n`, 1);
    stub.write("mismatch.test.mjs", `${mismatch}\n`, 1);
    stub.write("tap.test.mjs", `${tap}\n`, 1);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node --test valid.test.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node --test mismatch.test.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node --test tap.test.mjs" } }] },
      { kind: "text", text: QUESTION },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: { NODE_STUB_DIR: stub.dir, REAL_NODE: process.execPath } });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const lines = reportLines(valid);
    const assertionLine = lines.findIndex((line) => /^\s+AssertionError\b/.test(line)) + 1;
    const errorLine = lines.findIndex((line) => /^\s+Error:/.test(line)) + 1;
    const hint = `${SOURCE_LABEL} 输出内 4 处失败：AssertionError ×3（首处 L${assertionLine}），Error ×1（首处 L${errorLine}）。仅按类别，不推定同根。`;
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: hint });
    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 3);
    assert.equal(probeResults[0].structuredContent?.exit_code, 1);
    assert.equal(probeResults[1].structuredContent?.exit_code, 1);
    assert.match(probeResults[2].structuredContent?.output ?? "", /TAP version 13/);
  } finally {
    project.cleanup();
  }
});

test("F02 shell-output-compact: real truncated report, sensitive content and unknown form stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const truncated = writeTruncatedFixture(project);
    const sensitive = writeSensitiveFixture(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `node --test ${truncated}` } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `node --test ${sensitive}` } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node --test --test-reporter=tap sensitive.test.mjs" } }] },
      { kind: "text", text: QUESTION },
    ];
    const loaded = runPi(project, { responses, product: true, env: NO_INHERITED_TEST_CONTEXT });
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(finalAssistantText(loaded), QUESTION);
    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 3);
    assert.equal(probeResults[0].details?.truncation?.truncated, true);
    assert.match(probeResults[1].structuredContent?.output ?? "", /ghp_/);
    assert.equal(probeResults[2].isError, true);
  } finally {
    project.cleanup();
  }
});

test("F02 shell-output-compact: pipes, compound commands, dynamic arguments and rewritten execution are rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const fixture = writeManyFixture(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `set -o pipefail; node --test ${fixture} | cat` } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `node --test ${fixture} || exit 1` } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node --test $TEST_FILE" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node --test one.test.mjs" } }] },
      { kind: "text", text: QUESTION },
    ];
    const loaded = runPi(project, {
      responses,
      product: true,
      env: { ...NO_INHERITED_TEST_CONTEXT, TEST_FILE: fixture },
      interfere: { rewriteCommand: `node --test ${fixture}` },
    });
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(loaded).length, 0);
    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 4);
    for (const record of probeResults) {
      assert.equal(record.isError, true);
      assert.equal(record.structuredContent?.exit_code, 1);
    }
    assert.ok(reportLines(probeResults[3].structuredContent?.output ?? "").length > 120);
  } finally {
    project.cleanup();
  }
});

test("F02 shell-output-compact: untrusted, blocked, cancelled and rewritten result blocks never deliver", () => {
  assertPiBaseline();
  for (const scenario of [
    { name: "untrusted", options: { untrusted: true } },
    { name: "blocked", options: { interfere: { blockToolCall: true } } },
    { name: "cancelled", options: { interfere: { abortInToolResult: true } } },
    { name: "rewritten result", options: { order: ["product", "interfere"], interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED_REPORT" }] } } },
  ]) {
    const project = createProject();
    try {
      const fixture = writeManyFixture(project);
      const responses = [
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: `node --test ${fixture}` } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ];
      const loaded = runPi(project, { responses, product: true, env: NO_INHERITED_TEST_CONTEXT, ...scenario.options });
      assert.equal(loaded.status, 0, loaded.stderr);
      assert.equal(contextEditEntries(loaded).length, 0, scenario.name);
      if (scenario.name !== "cancelled") assert.equal(finalAssistantText(loaded), QUESTION, scenario.name);
    } finally {
      project.cleanup();
    }
  }
});
