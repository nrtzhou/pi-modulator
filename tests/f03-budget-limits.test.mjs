import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  F03_HINT,
  finalAssistantText,
  hintBlocks,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const QUIET_DESELECTED = "1 deselected in 0.00s\n";

function buildPaddedOutput(targetDraftBytes) {
  const baseOutput = "collected 0 items\n\nno tests ran in 0.01s\n";
  const makeDraft = (output) => ({
    type: "context_edit",
    targetId: "aaaaaaaa",
    replacement: {
      content: [
        { type: "text", text: `${output}\n\nCommand exited with code 5` },
        { type: "text", text: F03_HINT },
      ],
    },
  });
  const baseBytes = Buffer.byteLength(JSON.stringify(makeDraft(baseOutput)), "utf8");
  const padding = targetDraftBytes - baseBytes;
  assert.ok(padding > 0, "padded output must be positive");
  return `${baseOutput}${"x".repeat(padding)}`;
}

test("F03 pytest-empty-selection: at most three hints per user request, fourth distinct fact is dropped without queueing", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const env = project.writeStubOutput(QUIET_DESELECTED, 5);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest -k a" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest -k b" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest -k c" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest -k d" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 5);
    assert.equal(loaded.providerRequests.length, 5);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 3);
    for (const edit of edits) assert.deepEqual(edit.replacement.content.at(-1), { type: "text", text: F03_HINT });
    const finalMessages = loaded.providerRequests[4].messages.filter((message) => message.role === "toolResult");
    assert.equal(finalMessages.length, 4);
    assert.deepEqual(finalMessages.map((message) => hintBlocks(message.content).length), [1, 1, 1, 0]);
    const baselineMessages = baseline.providerRequests[4].messages.filter((message) => message.role === "toolResult");
    assert.deepEqual(baselineMessages.map((message) => hintBlocks(message.content).length), [0, 0, 0, 0]);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

for (const [label, delta, shouldDeliver] of [
  ["exactly 16 KiB serialized draft is delivered", 0, true],
  ["one byte over 16 KiB serialized draft is dropped", 1, false],
]) {
  test(`F03 pytest-empty-selection: ${label}`, () => {
    assertPiBaseline();
    const project = createProject();
    try {
      const output = buildPaddedOutput(16 * 1024 + delta);
      const env = project.writeStubOutput(output, 5);
      const responses = [
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ];
      const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env });
      assert.equal(baseline.status, 0, baseline.stderr);
      assert.equal(loaded.status, 0, loaded.stderr);
      assert.equal(contextEditEntries(baseline).length, 0);
      const edits = contextEditEntries(loaded);
      if (shouldDeliver) {
        assert.equal(edits.length, 1);
        const draftShape = { type: "context_edit", targetId: edits[0].targetId, replacement: edits[0].replacement };
        assert.equal(Buffer.byteLength(JSON.stringify(draftShape), "utf8"), 16 * 1024);
        assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F03_HINT });
      } else {
        assert.equal(edits.length, 0);
      }
      assert.equal(finalAssistantText(loaded), QUESTION);
    } finally {
      project.cleanup();
    }
  });
}
