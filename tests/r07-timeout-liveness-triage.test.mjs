import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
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

function writeHangFixture(project, name, withSuite) {
  const source = withSuite
    ? [
        'import test, { describe } from "node:test";',
        'describe("suite", () => {',
        '  test("first", () => {});',
        '  test("hangs forever", async () => { await new Promise(() => {}); });',
        "});",
      ].join("\n")
    : [
        'import test from "node:test";',
        'test("quick one", () => {});',
        'test("quick two", () => {});',
        'test("hangs forever", async () => { await new Promise(() => {}); });',
      ].join("\n");
  writeFileSync(join(project.projectDir, name), `${source}\n`);
  return name;
}

function timeoutHint(timeoutSeconds, completed, lastLine, openStartLine) {
  const unclosed = openStartLine === undefined ? "" : `，第 ${openStartLine} 行起有未闭合项`;
  return `${SOURCE_LABEL} 命令在 ${timeoutSeconds} 秒时限后被宿主超时终止；超时前可辨测试进度已完成 ${completed} 项（末次进度第 ${lastLine} 行）${unclosed}。不认定末次进度项为卡点。`;
}

function partialOutput(nativeText, timeoutSeconds) {
  const suffix = `\n\nCommand timed out after ${timeoutSeconds} seconds`;
  assert.ok(nativeText.endsWith(suffix), `expected host timeout tail in ${JSON.stringify(nativeText)}`);
  return nativeText.slice(0, nativeText.length - suffix.length);
}

test("R07 timeout-liveness-triage: real node --test host timeouts report last progress and unclosed span with parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const flat = writeHangFixture(project, "hang.mjs", false);
    const suite = writeHangFixture(project, "hang2.mjs", true);
    const tapCommand = "printf 'ok 1 - first\\n# Subtest: pending\\n'; sleep 5";
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `node --test ${flat}`, timeout: 2 } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `node --test ${suite}`, timeout: 2 } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: tapCommand, timeout: 1 } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: tapCommand, timeout: 1 } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: NO_INHERITED_TEST_CONTEXT });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 5);
    assert.equal(loaded.providerRequests.length, 5);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));
    assert.equal(contextEditEntries(baseline).length, 0);

    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 4);
    for (const record of probeResults) {
      assert.equal(record.isError, true);
      assert.equal(record.structuredContent, undefined);
    }
    const flatText = probeResults[0].content[0].text;
    const suiteText = probeResults[1].content[0].text;
    const tapText = probeResults[2].content[0].text;
    assert.match(partialOutput(flatText, 2), /^✔ quick one \([\d.]+ms\)\n✔ quick two \([\d.]+ms\)\n$/);
    assert.match(flatText, /^✔ quick one \([\d.]+ms\)\n✔ quick two \([\d.]+ms\)\n\n\nCommand timed out after 2 seconds$/);
    assert.match(suiteText, /^▶ suite\n {2}✔ first \([\d.]+ms\)\n\n\nCommand timed out after 2 seconds$/);
    assert.equal(partialOutput(tapText, 1), "ok 1 - first\n# Subtest: pending\n");

    const expected = [
      timeoutHint(2, 2, 2),
      timeoutHint(2, 1, 2, 1),
      timeoutHint(1, 1, 2, 2),
    ];
    for (const hint of expected) assert.equal(Buffer.byteLength(hint, "utf8") <= 256, true);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 3, "duplicate identical timeout fact is suppressed and budget keeps three");
    edits.forEach((edit, index) => {
      assert.equal(edit.replacement.content.length, 2);
      assert.equal(edit.replacement.content[0].text, probeResults[index].content[0].text);
      assert.deepEqual(edit.replacement.content[1], { type: "text", text: expected[index] });
      for (const name of ["quick one", "quick two", "hangs forever", "suite", "first", "pending"]) {
        assert.ok(!expected[index].includes(name), `hint must not echo test name ${name}`);
      }
    });
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
    assert.equal(turnEnds.length, 4);
    edits.forEach((edit, index) => assert.equal(edit.targetId, turnEnds[index].toolResultEntryIds[0]));

    assert.deepEqual(
      normalizeNodeTimings(normalizedProviderRequests(loaded, true)),
      normalizeNodeTimings(normalizedProviderRequests(baseline, true)),
    );
    assert.deepEqual(normalizeNodeTimings(normalizedOriginalEvents(loaded)), normalizeNodeTimings(normalizedOriginalEvents(baseline)));
  } finally {
    project.cleanup();
  }
});

test("R07 timeout-liveness-triage: ordinary non-zero exits, log-only timeout text, no progress and success stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "timeout 1 sh -c 'printf \"✔ a (1ms)\\n\"; sleep 5'", timeout: 5 } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf '✔ a (1ms)\\nCommand timed out after 1 seconds\\n'; exit 1", timeout: 2 } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'loading...\\n'; sleep 5", timeout: 1 } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'ok 1 - first\\n'; exit 1", timeout: 2 } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf '✔ a (1ms)\\n'; exit 0", timeout: 2 } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: NO_INHERITED_TEST_CONTEXT });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 6);
    assert.equal(loaded.providerRequests.length, 6);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);

    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 5);
    assert.equal(probeResults[0].isError, true);
    assert.equal(probeResults[0].structuredContent?.exit_code, 124);
    assert.match(probeResults[0].content[0].text, /✔ a \(1ms\)/);
    assert.equal(probeResults[1].isError, true);
    assert.equal(probeResults[1].structuredContent?.exit_code, 1);
    assert.match(probeResults[1].content[0].text, /✔ a \(1ms\)\nCommand timed out after 1 seconds\n\n\nCommand exited with code 1$/);
    assert.equal(probeResults[2].isError, true);
    assert.equal(probeResults[2].structuredContent, undefined);
    assert.match(probeResults[2].content[0].text, /^loading\.\.\.\n\n\nCommand timed out after 1 seconds$/);
    assert.equal(probeResults[3].isError, true);
    assert.equal(probeResults[3].structuredContent?.exit_code, 1);
    assert.match(probeResults[3].content[0].text, /ok 1 - first/);
    assert.equal(probeResults[4].isError, false);
    assert.equal(probeResults[4].structuredContent?.exit_code, 0);

    assert.deepEqual(
      normalizeNodeTimings(normalizedProviderRequests(loaded, true)),
      normalizeNodeTimings(normalizedProviderRequests(baseline, true)),
    );
  } finally {
    project.cleanup();
  }
});

test("R07 timeout-liveness-triage: truncated timeout output and invalid evidence stay silent", () => {
  assertPiBaseline();
  const progressCommand = "printf '✔ a (1ms)\\n'; sleep 5";
  const truncatedCommand = `node -e 'process.stdout.write("x".repeat(70000) + "\\n✔ kept (1ms)\\n"); setTimeout(() => {}, 5000)'`;
  const scenarios = [
    { name: "truncated timeout", command: truncatedCommand, options: {} },
    { name: "untrusted", command: progressCommand, options: { untrusted: true } },
    { name: "blocked", command: progressCommand, options: { interfere: { blockToolCall: true } } },
    {
      name: "rewritten arguments",
      command: "printf 'loading...\\n'; sleep 5",
      options: { interfere: { rewriteCommand: progressCommand } },
    },
    { name: "cancelled", command: progressCommand, options: { interfere: { abortInToolResult: true } } },
    {
      name: "replaced result blocks",
      command: progressCommand,
      options: { order: ["product", "interfere"], interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED_TIMEOUT" }] } },
    },
    {
      name: "redacted details",
      command: progressCommand,
      options: { order: ["interfere", "product"], interfere: { redactDetails: true } },
    },
    {
      name: "flipped error state",
      command: progressCommand,
      options: { order: ["product", "interfere"], interfere: { flipIsError: true } },
    },
  ];
  for (const scenario of scenarios) {
    const project = createProject();
    try {
      const responses = [
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: scenario.command, timeout: 1 } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ];
      const loaded = runPi(project, {
        responses,
        product: true,
        env: NO_INHERITED_TEST_CONTEXT,
        ...scenario.options,
      });
      assert.equal(loaded.status, 0, `${scenario.name}: ${loaded.stderr}`);
      assert.equal(contextEditEntries(loaded).length, 0, scenario.name);
      const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
      if (scenario.name === "truncated timeout") {
        assert.match(probeResult.content[0].text, /\[Showing lines/);
        assert.match(probeResult.content[0].text, /✔ kept \(1ms\)/);
        assert.match(probeResult.content[0].text, /Command timed out after 1 seconds$/);
      }
      if (scenario.name === "rewritten arguments") {
        assert.match(probeResult.content[0].text, /✔ a \(1ms\)/);
        assert.match(probeResult.content[0].text, /Command timed out after 1 seconds$/);
      }
    } finally {
      project.cleanup();
    }
  }
});

test("R07 timeout-liveness-triage: zero-duration timeout evidence is valid and pure appends are preserved", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const progressCommand = "printf '✔ a (1ms)\\n'; sleep 5";
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: progressCommand, timeout: 1 } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: progressCommand, timeout: 1 } }] },
      { kind: "text", text: QUESTION },
    ];
    const loaded = runPi(project, {
      responses,
      product: true,
      env: NO_INHERITED_TEST_CONTEXT,
      order: ["interfere", "product"],
      interfere: { forceZeroDuration: true, appendResultBlock: "EXTRA_APPENDED_BLOCK" },
    });
    assert.equal(loaded.status, 0, loaded.stderr);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1, "zero-duration timeout is valid; identical repeat fact is suppressed");
    assert.equal(edits[0].replacement.content.length, 3);
    assert.match(edits[0].replacement.content[0].text, /Command timed out after 1 seconds$/);
    assert.deepEqual(edits[0].replacement.content[1], { type: "text", text: "EXTRA_APPENDED_BLOCK" });
    assert.deepEqual(edits[0].replacement.content[2], { type: "text", text: timeoutHint(1, 1, 1) });
    const turnEnd = loaded.probeRecords.find((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
    assert.equal(turnEnd.toolResults[0].durationMs, 0);
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});
