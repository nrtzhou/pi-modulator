import assert from "node:assert/strict";

function splitContentLines(text) {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  if (normalized.endsWith("\n")) lines.pop();
  return normalized === "" ? [] : lines;
}

function buildHostPatch(path, before, after) {
  const beforeLines = splitContentLines(before);
  const afterLines = splitContentLines(after);
  let prefix = 0;
  while (
    prefix < beforeLines.length &&
    prefix < afterLines.length &&
    beforeLines[prefix] === afterLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const oldChunk = beforeLines.slice(prefix, beforeLines.length - suffix);
  const newChunk = afterLines.slice(prefix, afterLines.length - suffix);
  assert.ok(oldChunk.length > 0 || newChunk.length > 0, "edit must change content lines");
  const oldStart = prefix + 1;
  const newStart = oldStart;
  const patchLines = [
    `--- ${path}`,
    `+++ ${path}`,
    `@@ -${oldStart},${oldChunk.length} +${newStart},${newChunk.length} @@`,
    ...oldChunk.map((line) => `-${line}`),
    ...newChunk.map((line) => `+${line}`),
  ];
  const diffLines = [
    ...oldChunk.map((line, index) => `- ${oldStart + index} ${line}`),
    ...newChunk.map((line, index) => `+ ${newStart + index} ${line}`),
  ];
  return {
    patch: `${patchLines.join("\n")}\n`,
    diff: diffLines.join("\n"),
    firstChangedLine: prefix + 1,
  };
}

export function buildReadHistory(reads) {
  const contextEntries = [];
  const contextMessages = [];
  const priorHistory = [];
  reads.forEach((read, index) => {
    const path = Array.isArray(read) ? read[0] : read.path;
    const text = Array.isArray(read) ? read[1] : read.text;
    const args = Array.isArray(read) || read.offset === undefined ? { path } : { path, offset: read.offset };
    const entryId = `read-entry-${index}`;
    const callId = `read-call-${index}`;
    const content = [{ type: "text", text }];
    contextEntries.push({
      sourceEntry: { id: entryId, message: { content: content.map((block) => ({ ...block })) } },
      messages: [{ role: "toolResult", toolCallId: callId, toolName: "read", isError: false, content }],
    });
    contextMessages.push({
      role: "assistant",
      content: [{ type: "toolCall", id: callId, name: "read", arguments: args }],
    });
    contextMessages.push({ role: "toolResult", toolCallId: callId, toolName: "read", isError: false, content });
    priorHistory.push({
      entryId,
      toolCallId: callId,
      toolName: "read",
      isError: false,
      exitCode: null,
      facts: [],
      targetPath: path,
    });
  });
  return { contextEntries, contextMessages, priorHistory };
}

export function appendWriteRecord(turn, path, content = "") {
  const index = turn.priorHistory.length;
  const entryId = `write-entry-${index}`;
  const callId = `write-call-${index}`;
  const resultContent = [{ type: "text", text: `Successfully wrote to ${path}` }];
  turn.contextEntries.push({
    sourceEntry: { id: entryId, message: { content: resultContent.map((block) => ({ ...block })) } },
    messages: [{ role: "toolResult", toolCallId: callId, toolName: "write", isError: false, content: resultContent }],
  });
  turn.contextMessages.push({
    role: "assistant",
    content: [{ type: "toolCall", id: callId, name: "write", arguments: { path, content } }],
  });
  turn.contextMessages.push({
    role: "toolResult",
    toolCallId: callId,
    toolName: "write",
    isError: false,
    content: resultContent,
  });
  turn.priorHistory.push({
    entryId,
    toolCallId: callId,
    toolName: "write",
    isError: false,
    exitCode: null,
    facts: [],
    targetPath: path,
  });
  return turn;
}

export function editTurn({ path, before, oldText, newText, reads = [], overrides = {} }) {
  assert.equal(before.split(oldText).length - 1, 1, "oldText must occur exactly once in before text");
  const after = before.replace(oldText, newText);
  assert.notEqual(after, before, "edit must change text");
  const patch = buildHostPatch(path, before, after);
  const history = buildReadHistory(reads);
  return {
    targetEntryId: "target-edit",
    messageEntryId: "message-edit",
    toolCallId: "call-edit",
    toolName: "edit",
    input: { path, edits: [{ oldText, newText }] },
    inputKey: "{}",
    contentBlocks: [{ type: "text", text: `Successfully replaced 1 block(s) in ${path}.` }],
    details: { patch: patch.patch, diff: patch.diff, firstChangedLine: patch.firstChangedLine },
    structured: undefined,
    isError: false,
    durationMs: 1,
    exitCode: undefined,
    bashOutput: undefined,
    timeoutSeconds: undefined,
    branch: [],
    cwd: "/tmp/project",
    ...history,
    ...overrides,
  };
}
