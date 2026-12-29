import assert from "node:assert/strict";
import test from "node:test";
import { countDeliveredHintsSinceUserRequest, SOURCE_LABEL } from "../src/budget.ts";
import { guardHandler, safeError } from "../src/errors.ts";
import {
  appendRecord,
  createHistoryState,
  hasFactInHistory,
  MAX_HISTORY_RECORDS,
  resetHistory,
  syncHistory,
} from "../src/history.ts";
import { isDraftWithinLimit, isHintWithinLimit, MAX_DRAFT_BYTES, MAX_HINT_BYTES, serializedByteLength, utf8ByteLength } from "../src/limits.ts";
import { parseDirectPytestCommand } from "../src/pytest-command.ts";
import { isPytestEmptySelectionOutput } from "../src/pytest-output.ts";
import { isSafeContentBlocks } from "../src/sensitive.ts";

test("limits: hint including source label fits 256 UTF-8 bytes and rejects 257 bytes", () => {
  const labelBytes = utf8ByteLength(SOURCE_LABEL);
  const exact = `${SOURCE_LABEL}${"x".repeat(MAX_HINT_BYTES - labelBytes)}`;
  assert.equal(utf8ByteLength(exact), MAX_HINT_BYTES);
  assert.equal(isHintWithinLimit(exact), true);
  assert.equal(isHintWithinLimit(`${exact}x`), false);
  assert.equal(utf8ByteLength("观"), 3);
});

test("limits: serialized draft accepts exactly 16 KiB and rejects one extra byte", () => {
  const makeDraft = (text) => ({
    type: "context_edit",
    targetId: "aaaaaaaa",
    replacement: { content: [{ type: "text", text }, { type: "text", text: "hint" }] },
  });
  const baseBytes = serializedByteLength(makeDraft(""));
  assert.equal(typeof baseBytes, "number");
  const exactText = "x".repeat(MAX_DRAFT_BYTES - baseBytes);
  const exactDraft = makeDraft(exactText);
  assert.equal(serializedByteLength(exactDraft), MAX_DRAFT_BYTES);
  assert.equal(isDraftWithinLimit(exactDraft), true);
  assert.equal(isDraftWithinLimit(makeDraft(`${exactText}x`)), false);
});

test("limits: UTF-8 multibyte content is counted in bytes, not code units", () => {
  const draft = { type: "context_edit", targetId: "aaaaaaaa", replacement: { content: [{ type: "text", text: "观".repeat(5450) }] } };
  assert.ok(utf8ByteLength(JSON.stringify(draft)) > MAX_DRAFT_BYTES);
  assert.equal(isDraftWithinLimit(draft), false);
});

test("sensitive: rejects credentials or redaction markers anywhere in preserved blocks", () => {
  const secret = `token=${"ghp_" + "a".repeat(24)}`;
  assert.equal(isSafeContentBlocks([{ type: "text", text: secret }]), false);
  assert.equal(isSafeContentBlocks([{ type: "text", text: "normal\n" }, { type: "text", text: "[REDACTED]" }]), false);
  assert.equal(isSafeContentBlocks([{ type: "text", text: "collected 0 items\nno tests ran in 0.01s\n" }]), true);
  assert.equal(isSafeContentBlocks([{ type: "image", data: "abc" }]), false);
});

test("output matcher accepts real pytest empty-selection summaries and rejects failures/usage", () => {
  assert.equal(isPytestEmptySelectionOutput("collected 0 items\n\n============================ no tests ran in 0.02s ============================="), true);
  assert.equal(isPytestEmptySelectionOutput("\nno tests ran in 0.00s\n"), true);
  assert.equal(isPytestEmptySelectionOutput("collected 1 item / 1 deselected / 0 selected\n\n1 deselected in 0.02s"), true);
  assert.equal(isPytestEmptySelectionOutput("1 deselected in 0.00s\n"), true);
  assert.equal(isPytestEmptySelectionOutput("\nno tests collected in 0.00s\n"), true);
  assert.equal(isPytestEmptySelectionOutput("FAILED tests/test_x.py::test_one - assert 1 == 2\n1 failed in 0.01s"), false);
  assert.equal(isPytestEmptySelectionOutput("ERROR: usage: pytest [options]\npytest: error: unrecognized arguments: --bad"), false);
  assert.equal(isPytestEmptySelectionOutput("Command exited with code 5\n"), false);
});

test("command parser accepts only direct or explicit-launcher pytest invocations without dynamic shell constructs", () => {
  for (const command of [
    "pytest",
    "pytest tests -k 'not slow'",
    'pytest tests/test_a.py::test_one[param]',
    "uv run pytest tests",
    "poetry run pytest",
    "python3 -m pytest tests",
    "python3.14 -u -m pytest",
  ]) {
    assert.notEqual(parseDirectPytestCommand(command), null, command);
  }
  for (const command of [
    "pytest --help",
    "pytest -h",
    "pytest --version",
    "pytest | cat",
    "pytest && echo done",
    "set -o pipefail; pytest | cat",
    "pytest || true",
    "pytest $(echo tests)",
    "pytest $SELECTOR",
    "pytest tests/*",
    "FOO=1 pytest",
    "cd sub && pytest",
    "timeout 10 pytest",
    "python tests.py",
    "echo pytest",
  ]) {
    assert.equal(parseDirectPytestCommand(command), null, command);
  }
});

test("budget: counts only modulator context edits after the latest user message and ignores tool/custom/assistant entries", () => {
  const entry = (fields) => ({ parentId: null, ...fields });
  const hintEdit = (id, targetId) =>
    entry({
      type: "context_edit",
      id,
      targetId,
      replacement: { content: [{ type: "text", text: "orig" }, { type: "text", text: `${SOURCE_LABEL} fact` }] },
    });
  const branch = [
    entry({ type: "message", id: "u1", message: { role: "user", content: "req" } }),
    entry({ type: "message", id: "a1", message: { role: "assistant", content: [{ type: "text", text: "x" }] } }),
    entry({ type: "message", id: "t1", message: { role: "toolResult", toolName: "bash", toolCallId: "c1", content: [] } }),
    hintEdit("e1", "t1"),
    entry({ type: "custom_message", id: "m1", customType: "x", content: "noise", display: false }),
    entry({ type: "message", id: "a2", message: { role: "assistant", content: [] } }),
    entry({ type: "message", id: "t2", message: { role: "toolResult", toolName: "bash", toolCallId: "c2", content: [] } }),
    hintEdit("e2", "t2"),
    entry({ type: "context_edit", id: "e3", targetId: "t2", replacement: { content: [{ type: "text", text: "other extension" }] } }),
  ];
  assert.deepEqual(countDeliveredHintsSinceUserRequest(branch), { known: true, count: 2 });
  const nextUser = [...branch, entry({ type: "message", id: "u2", message: { role: "user", content: "next" } })];
  assert.deepEqual(countDeliveredHintsSinceUserRequest(nextUser), { known: true, count: 0 });
  assert.deepEqual(countDeliveredHintsSinceUserRequest([entry({ type: "message", id: "t1", message: { role: "toolResult" } })]), { known: false, count: 0 });
  assert.deepEqual(
    countDeliveredHintsSinceUserRequest([branch[0], entry({ type: "compaction", id: "c1" })]),
    { known: false, count: 0 },
  );
});

test("history: keeps the most recent 16 verified results and resets on branch, cwd, model or compaction breaks", () => {
  const state = createHistoryState();
  const key = { sessionId: "s", cwd: "/p", modelKey: "m/1" };
  const branch = [
    { type: "message", id: "a1", parentId: null },
    { type: "message", id: "b1", parentId: "a1" },
  ];
  syncHistory(state, key, branch, new Set(["a1", "b1"]));
  appendRecord(state, { entryId: "b1", toolCallId: "c1", toolName: "bash", isError: false, exitCode: 0, facts: ["F1"] });
  assert.equal(hasFactInHistory(state, "F1"), true);

  syncHistory(state, key, [...branch, { type: "message", id: "c1", parentId: "b1" }], new Set(["a1", "b1", "c1"]));
  assert.equal(hasFactInHistory(state, "F1"), true);
  appendRecord(state, { entryId: "c1", toolCallId: "c2", toolName: "bash", isError: false, exitCode: 0, facts: ["F2"] });

  syncHistory(state, { ...key, cwd: "/other" }, branch, new Set(["a1", "b1"]));
  assert.equal(hasFactInHistory(state, "F1"), false);
  syncHistory(state, key, branch, new Set(["a1", "b1"]));
  appendRecord(state, { entryId: "b1", toolCallId: "c1", toolName: "bash", isError: false, exitCode: 0, facts: ["F1"] });
  syncHistory(state, { ...key, modelKey: "m/2" }, branch, new Set(["a1", "b1"]));
  assert.equal(hasFactInHistory(state, "F1"), false);
  syncHistory(state, key, branch, new Set(["a1", "b1"]));
  appendRecord(state, { entryId: "b1", toolCallId: "c1", toolName: "bash", isError: false, exitCode: 0, facts: ["F1"] });
  syncHistory(state, key, [{ ...branch[0], type: "compaction", id: "k1" }], new Set(["a1"]));
  assert.equal(hasFactInHistory(state, "F1"), false);
  syncHistory(state, key, branch, new Set(["a1", "b1"]));
  appendRecord(state, { entryId: "b1", toolCallId: "c1", toolName: "bash", isError: false, exitCode: 0, facts: ["F1"] });
  syncHistory(state, key, [{ ...branch[0], id: "x1" }, branch[1]], new Set(["b1"]));
  assert.equal(hasFactInHistory(state, "F1"), false);

  syncHistory(state, key, branch, new Set(["a1", "b1"]));
  for (let index = 0; index < MAX_HISTORY_RECORDS + 3; index += 1) {
    appendRecord(state, { entryId: "b1", toolCallId: `c${index}`, toolName: "bash", isError: false, exitCode: 0, facts: [`fact-${index}`] });
  }
  assert.equal(state.records.length, MAX_HISTORY_RECORDS);
  assert.equal(hasFactInHistory(state, "fact-0"), false);
  assert.equal(hasFactInHistory(state, `fact-${MAX_HISTORY_RECORDS + 2}`), true);
  resetHistory(state);
  assert.equal(state.records.length, 0);
  assert.equal(state.key, null);
});

test("error boundary: rethrows a fixed safe message that never includes the original error text", () => {
  const secretMessage = "RAW_TOOL_SECRET_MARKER";
  const guarded = guardHandler("turn_end", () => {
    throw new Error(secretMessage);
  });
  assert.throws(guarded, (error) => {
    assert.equal(error.message, "pi-modulator internal error during turn_end (Error)");
    assert.ok(!error.message.includes(secretMessage));
    return true;
  });
  assert.equal(safeError("tool_result", new RangeError(secretMessage)).message, "pi-modulator internal error during tool_result (RangeError)");
  assert.equal(safeError("tool_result", secretMessage).message, "pi-modulator internal error during tool_result (Error)");
  assert.equal(guardHandler("x", (value) => value + 1)(2), 3);
});
