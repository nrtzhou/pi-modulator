import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  F03_HINT,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
  runPi,
} from "./harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const EMPTY_OUTPUT = "collected 0 items\n\n============================ no tests ran in 0.01s ============================\n";

function singleTurnResponses(command = "pytest", calls = null) {
  return [
    calls ? { kind: "toolCalls", calls } : { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
    { kind: "text", text: QUESTION },
    { kind: "text", text: SENTINEL },
  ];
}

function assertSilentParity(baseline, loaded) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(contextEditEntries(loaded).length, 0);
  assert.equal(finalAssistantText(baseline), finalAssistantText(loaded));
}

test("F03 pytest-empty-selection: untrusted project does not deliver", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses: singleTurnResponses(), env, untrusted: true });
    assertSilentParity(baseline, loaded);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: blocked tool call never runs or delivers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      interfere: { blockToolCall: true },
    });
    assertSilentParity(baseline, loaded);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: cancelled run does not deliver even when turn outcome is still completed", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      interfere: { abortInToolResult: true },
    });
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: rewritten execution arguments fail verification", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("pytest"),
      env,
      interfere: { rewriteCommand: "pytest -k rewritten" },
    });
    assertSilentParity(baseline, loaded);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: invalid rewritten evidence does not poison a later valid run", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const baseline = runPi(project, { responses, env, product: false, interfere: { rewriteCommand: "pytest -k rewritten", rewriteOnce: true } });
    const loaded = runPi(project, { responses, env, product: true, interfere: { rewriteCommand: "pytest -k rewritten", rewriteOnce: true } });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F03_HINT });
    const probeTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, probeTurnEnds[1].toolResultEntryIds[0]);
    assert.notEqual(edits[0].targetId, probeTurnEnds[0].toolResultEntryIds[0]);
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: same-name custom tool override is rejected by source verification", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      interfere: { overrideBash: true },
    });
    assertSilentParity(baseline, loaded);
    const fakeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(fakeResult.toolName, "bash");
    assert.equal(fakeResult.isError, true);
    assert.equal(fakeResult.structuredContent?.exit_code, 5);
    const toolsRecord = loaded.probeRecords.find((record) => record.kind === "session_start");
    const bashTools = toolsRecord.tools.filter((tool) => tool.name === "bash");
    assert.equal(bashTools.length, 1);
    assert.notEqual(bashTools[0].sourceInfo?.source, "builtin");
    assert.notEqual(bashTools[0].sourceInfo?.path, "builtin:bash");
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: timed-out tool execution is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = { ...project.writeStubOutput(EMPTY_OUTPUT, 5), PYTEST_STUB_SLEEP: "5" };
    const responses = singleTurnResponses("pytest");
    responses[0].calls = [{ name: "bash", args: { command: "pytest", timeout: 1 } }];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env });
    assertSilentParity(baseline, loaded);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.isError, true);
    assert.equal(probeResult.structuredContent, undefined);
    assert.match(probeResult.content?.[0]?.text ?? "", /Command timed out after 1 seconds/);
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: final state conflict after observation is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      order: ["product", "interfere"],
      interfere: { flipIsError: true },
    });
    assertSilentParity(baseline, loaded);
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: zero-duration execution is valid evidence", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      order: ["interfere", "product"],
      interfere: { forceZeroDuration: true },
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F03_HINT });
    const probeTurnEnd = loaded.probeRecords.find((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
    assert.equal(probeTurnEnd.toolResults[0].durationMs, 0);
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: parallel same-name tool calls deliver nothing", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const calls = [
      { name: "bash", args: { command: "pytest" } },
      { name: "bash", args: { command: "pytest -k parallel" } },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("unused", calls),
      env,
    });
    assertSilentParity(baseline, loaded);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: nested tool calls are ignored and do not deliver", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "nested", args: {} }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env,
      tools: "read,edit,write,bash,nested",
      interfere: { nestedTool: true },
    });
    assertSilentParity(baseline, loaded);
    assert.ok(loaded.probeRecords.some((record) => record.kind === "tool_result" && record.parentToolCallId));
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: existing boundary proposal blocks delivery without overwriting it", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      order: ["interfere", "product"],
      interfere: { proposeEntry: true },
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(contextEditEntries(baseline).length, 0);
    const otherProposals = loaded.jsonEvents
      .filter((event) => event.type === "entry_appended")
      .map((event) => event.entry)
      .filter((entry) => entry.customType === "test-other-proposal");
    assert.equal(otherProposals.length, 1);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: unknown content rewrite fails verification", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      order: ["product", "interfere"],
      interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED_OUTPUT no tests ran" }] },
    });
    assertSilentParity(baseline, loaded);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: unknown multi-block content before observation is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      order: ["interfere", "product"],
      interfere: {
        replaceResultBlocks: [
          { type: "text", text: "UNKNOWN_FIRST_BLOCK" },
          { type: "text", text: "no tests ran in 0.01s" },
        ],
      },
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: verified pure append preserves every block and analyzes only the native first block", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      order: ["product", "interfere"],
      interfere: { appendResultBlock: "EXTRA_APPENDED_BLOCK" },
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 3);
    assert.match(blocks[0].text, /no tests ran/);
    assert.deepEqual(blocks[1], { type: "text", text: "EXTRA_APPENDED_BLOCK" });
    assert.deepEqual(blocks[2], { type: "text", text: F03_HINT });
    const nextRequest = loaded.providerRequests[1].messages.find((message) => message.role === "toolResult");
    assert.equal(nextRequest.content.length, 3);
    assert.deepEqual(nextRequest.content[1], { type: "text", text: "EXTRA_APPENDED_BLOCK" });
    assert.deepEqual(nextRequest.content[2], { type: "text", text: F03_HINT });
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: verified pure append observed before verification is also accepted", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      order: ["interfere", "product"],
      interfere: { appendResultBlock: "EXTRA_BEFORE_OBSERVATION" },
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.map((block) => block.text).slice(1, 2), ["EXTRA_BEFORE_OBSERVATION"]);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F03_HINT });
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: truncated output is not treated as full evidence", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const output = `collected 0 items\n\nno tests ran in 0.01s\n${"x".repeat(70000)}`;
    const env = project.writeStubOutput(output, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses: singleTurnResponses(), env });
    assertSilentParity(baseline, loaded);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.details?.truncation?.truncated, true);
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: redacted result details are rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(EMPTY_OUTPUT, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses(),
      env,
      order: ["interfere", "product"],
      interfere: { redactDetails: true },
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F03 pytest-empty-selection: sensitive content in the original result suppresses the whole draft", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const output = `${EMPTY_OUTPUT}token=${"ghp_" + "a".repeat(24)}\n`;
    const env = project.writeStubOutput(output, 5);
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses: singleTurnResponses(), env });
    assertSilentParity(baseline, loaded);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});
