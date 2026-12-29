import assert from "node:assert/strict";

let recordCounter = 0;

export function baseTurn(overrides = {}) {
  return {
    targetEntryId: "target-1",
    messageEntryId: "message-1",
    toolCallId: "call-1",
    toolName: "read",
    input: {},
    inputKey: "{}",
    contentBlocks: [],
    details: undefined,
    structured: undefined,
    isError: false,
    durationMs: 1,
    exitCode: undefined,
    bashOutput: undefined,
    timeoutSeconds: undefined,
    branch: [],
    contextEntries: [],
    contextMessages: [],
    priorHistory: [],
    ...overrides,
  };
}

export function makeProjection(records) {
  const contextEntries = [];
  const contextMessages = [];
  for (const record of records) {
    const content = record.contentBlocks ?? [{ type: "text", text: record.text ?? "" }];
    if (record.visible !== false) {
      contextEntries.push({
        sourceEntry: {
          type: "message",
          id: record.entryId,
          message: { role: "toolResult", content },
        },
        messages: [
          {
            role: "toolResult",
            toolCallId: record.toolCallId,
            toolName: record.toolName,
            isError: record.isError,
            content,
          },
        ],
      });
    } else {
      contextEntries.push({ sourceEntry: { type: "message", id: record.entryId }, messages: [] });
    }
    if (record.projectedCall !== false) {
      contextMessages.push({
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: record.toolCallId,
            name: record.toolName,
            arguments: record.projectedArgs ?? record.args ?? {},
          },
        ],
      });
    }
    if (record.visible !== false) {
      contextMessages.push({
        role: "toolResult",
        toolCallId: record.toolCallId,
        toolName: record.toolName,
        isError: record.isError,
        content,
      });
    }
  }
  return {
    contextEntries,
    contextMessages,
    priorHistory: records.map((record) => ({
      entryId: record.entryId,
      toolCallId: record.toolCallId,
      toolName: record.toolName,
      isError: record.isError,
      exitCode: record.exitCode ?? null,
      facts: record.facts ?? [],
      ...(record.targetPath !== undefined ? { targetPath: record.targetPath } : {}),
    })),
  };
}

export function readRecord(path, text, options = {}) {
  recordCounter += 1;
  const args = { path, ...(options.offset !== undefined ? { offset: options.offset } : {}) };
  return {
    entryId: options.entryId ?? `read-${recordCounter}`,
    toolCallId: options.toolCallId ?? `read-call-${recordCounter}`,
    toolName: "read",
    args,
    targetPath: path,
    text,
    isError: options.isError ?? false,
    exitCode: null,
    visible: options.visible,
    projectedArgs: options.projectedArgs,
    projectedCall: options.projectedCall,
    facts: options.facts,
  };
}

export function bashRecord(command, options = {}) {
  recordCounter += 1;
  return {
    entryId: options.entryId ?? `bash-${recordCounter}`,
    toolCallId: options.toolCallId ?? `bash-call-${recordCounter}`,
    toolName: "bash",
    args: { command },
    text: options.text ?? "ok\n",
    isError: options.isError ?? false,
    exitCode: options.exitCode ?? 0,
    visible: options.visible,
    projectedArgs: options.projectedArgs,
    projectedCall: options.projectedCall,
    facts: options.facts,
  };
}

export function editRecord(path, options = {}) {
  recordCounter += 1;
  return {
    entryId: options.entryId ?? `edit-${recordCounter}`,
    toolCallId: options.toolCallId ?? `edit-call-${recordCounter}`,
    toolName: "edit",
    args: { path, edits: options.edits ?? [] },
    targetPath: path,
    text: options.text ?? "Successfully replaced 1 block(s).",
    isError: options.isError ?? false,
    exitCode: null,
    visible: options.visible,
    projectedArgs: options.projectedArgs,
    projectedCall: options.projectedCall,
    facts: options.facts,
  };
}

function splitLines(text) {
  const lines = text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  if (lines.length > 0 && lines[lines.length - 1] === "" && text.endsWith("\n")) lines.pop();
  return text === "" ? [] : lines;
}

function applyEdits(before, edits) {
  let current = before;
  for (const edit of edits) {
    assert.ok(edit.oldText.length > 0, "test edit oldText must be non-empty");
    const at = current.indexOf(edit.oldText);
    assert.notEqual(at, -1, `test edit oldText not found: ${JSON.stringify(edit.oldText)}`);
    assert.equal(at, current.lastIndexOf(edit.oldText), `test edit oldText must be unique: ${JSON.stringify(edit.oldText)}`);
    current = current.slice(0, at) + edit.newText + current.slice(at + edit.oldText.length);
  }
  return current;
}

function lcsOps(beforeLines, afterLines) {
  const rows = beforeLines.length;
  const cols = afterLines.length;
  const table = Array.from({ length: rows + 1 }, () => new Array(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      table[i][j] =
        beforeLines[i] === afterLines[j]
          ? 1 + table[i + 1][j + 1]
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < rows || j < cols) {
    if (i < rows && j < cols && beforeLines[i] === afterLines[j]) {
      ops.push({ type: "same", text: beforeLines[i] });
      i += 1;
      j += 1;
    } else if (j < cols && (i >= rows || table[i][j + 1] >= table[i + 1][j])) {
      ops.push({ type: "add", text: afterLines[j] });
      j += 1;
    } else {
      ops.push({ type: "del", text: beforeLines[i] });
      i += 1;
    }
  }
  return ops;
}

export function editDetails(path, before, edits) {
  const after = applyEdits(before, edits);
  const beforeLines = splitLines(before);
  const afterLines = splitLines(after);
  const ops = lcsOps(beforeLines, afterLines);
  const hunks = [];
  let oldPos = 0;
  let newPos = 0;
  let index = 0;
  while (index < ops.length) {
    if (ops[index].type === "same") {
      oldPos += 1;
      newPos += 1;
      index += 1;
      continue;
    }
    const oldStart = oldPos + 1;
    const newStart = newPos + 1;
    const entries = [];
    while (index < ops.length && ops[index].type !== "same") {
      const op = ops[index];
      if (op.type === "del") {
        oldPos += 1;
        entries.push({ sign: "-", line: oldPos, text: op.text });
      } else {
        newPos += 1;
        entries.push({ sign: "+", line: newPos, text: op.text });
      }
      index += 1;
    }
    hunks.push({ oldStart, newStart, entries });
  }
  assert.ok(hunks.length > 0, "test edit must change content");
  const patchLines = [`--- ${path}`, `+++ ${path}`];
  const diffLines = [];
  let firstChangedLine = Infinity;
  for (const hunk of hunks) {
    const removed = hunk.entries.filter((entry) => entry.sign === "-");
    const added = hunk.entries.filter((entry) => entry.sign === "+");
    patchLines.push(`@@ -${hunk.oldStart},${removed.length} +${hunk.newStart},${added.length} @@`);
    for (const entry of hunk.entries) {
      patchLines.push(`${entry.sign}${entry.text}`);
      diffLines.push(`${entry.sign}${String(entry.line).padStart(2, " ")} ${entry.text}`);
      firstChangedLine = Math.min(firstChangedLine, entry.line);
    }
  }
  patchLines.push("");
  return { patch: patchLines.join("\n"), diff: diffLines.join("\n"), firstChangedLine };
}

export function editTurn({ path, before, edits, records = [], overrides = {} }) {
  return baseTurn({
    ...makeProjection(records),
    toolName: "edit",
    input: { path, edits },
    contentBlocks: [{ type: "text", text: `Successfully replaced ${edits.length} block(s) in ${path}.` }],
    details: editDetails(path, before, edits),
    ...overrides,
  });
}

export function writeTurn({ path, content, records = [], overrides = {} }) {
  return baseTurn({
    ...makeProjection(records),
    toolName: "write",
    input: { path, content },
    contentBlocks: [{ type: "text", text: `Successfully wrote to ${path}` }],
    ...overrides,
  });
}
