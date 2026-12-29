import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";

const TOOL_SECRET = "TOOL_OUTPUT_SECRET_MARKER_12345";

test("program errors use Pi extension error channel without logging tool output or changing raw results", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const output = `collected 0 items\n\nno tests ran in 0.01s\n${TOOL_SECRET}\n`;
    const env = project.writeStubOutput(output, 5);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "text", text: "WAIT_CONFIRMATION?" },
      { kind: "text", text: "SENTINEL_SHOULD_NOT_BE_REQUESTED" },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env, faultInject: true });
    assert.equal(loaded.status, 0);
    assert.match(loaded.stderr, /Extension error .*pi-modulator internal error during tool_result \(Error\)/);
    assert.ok(!loaded.stderr.includes(TOOL_SECRET));
    assert.ok(!loaded.stderr.includes("INJECTED_FAULT_SECRET_MARKER"));
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(finalAssistantText(loaded), "WAIT_CONFIRMATION?");
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
    assert.ok(loaded.providerRequests[1].messages.some((message) => message.role === "toolResult" && message.content?.[0]?.text.includes(TOOL_SECRET)));
  } finally {
    project.cleanup();
  }
});

test("program errors in turn_end use the host error channel without tool output, entries, or raw-result changes", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const output = `collected 0 items\n\nno tests ran in 0.01s\n${TOOL_SECRET}\n`;
    const env = project.writeStubOutput(output, 5);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "text", text: "WAIT_CONFIRMATION?" },
      { kind: "text", text: "SENTINEL_SHOULD_NOT_BE_REQUESTED" },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env, faultInject: "turn_end" });
    assert.equal(loaded.status, 0);
    assert.match(loaded.stderr, /Extension error .*pi-modulator internal error during turn_end \(Error\)/);
    assert.ok(!loaded.stderr.includes(TOOL_SECRET));
    assert.ok(!loaded.stderr.includes("INJECTED_FAULT_SECRET_MARKER"));
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(finalAssistantText(loaded), "WAIT_CONFIRMATION?");
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});
