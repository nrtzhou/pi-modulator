export function splitLines(text) {
  const lines = text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  if (lines.length > 0 && lines[lines.length - 1] === "" && text.endsWith("\n")) lines.pop();
  return text === "" ? [] : lines;
}

export function makeEditDetails(path, before, after) {
  const oldLines = splitLines(before);
  const newLines = splitLines(after);
  const edits = [{ oldText: before, newText: after }];
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const oldMiddle = oldLines.slice(prefix, oldLines.length - suffix);
  const newMiddle = newLines.slice(prefix, newLines.length - suffix);
  const firstChangedLine = prefix + 1;
  const patch = [
    `--- ${path}`,
    `+++ ${path}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    ...oldLines.slice(0, prefix).map((line) => ` ${line}`),
    ...oldMiddle.map((line) => `-${line}`),
    ...newMiddle.map((line) => `+${line}`),
    ...oldLines.slice(oldLines.length - suffix).map((line) => ` ${line}`),
    "",
  ].join("\n");
  const diff = [
    ...oldLines.slice(0, prefix).map((line, index) => ` ${String(index + 1).padStart(2, " ")} ${line}`),
    ...oldMiddle.map((line, index) => `-${String(prefix + 1 + index).padStart(2, " ")} ${line}`),
    ...newMiddle.map((line, index) => `+${String(prefix + 1 + index).padStart(2, " ")} ${line}`),
    ...oldLines
      .slice(oldLines.length - suffix)
      .map((line, index) => ` ${String(oldLines.length - suffix + index + 1).padStart(2, " ")} ${line}`),
  ].join("\n");
  return { edits, details: { patch, diff, firstChangedLine } };
}

export function projectRecords(records) {
  const contextEntries = [];
  const contextMessages = [];
  for (const record of records) {
    const content = record.contentBlocks ?? [{ type: "text", text: record.text ?? "" }];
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
          isError: record.isError ?? false,
          content,
        },
      ],
    });
    contextMessages.push({
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id: record.toolCallId,
          name: record.toolName,
          arguments: record.args,
        },
      ],
    });
    contextMessages.push({
      role: "toolResult",
      toolCallId: record.toolCallId,
      toolName: record.toolName,
      isError: record.isError ?? false,
      content,
    });
  }
  return {
    contextEntries,
    contextMessages,
    priorHistory: records.map((record) => ({
      entryId: record.entryId,
      toolCallId: record.toolCallId,
      toolName: record.toolName,
      isError: record.isError ?? false,
      exitCode: null,
      facts: record.facts ?? [],
      ...(record.targetPath !== undefined ? { targetPath: record.targetPath } : {}),
    })),
  };
}

function normalizedPath(path) {
  let result = path;
  while (result.startsWith("./")) result = result.slice(2);
  return result;
}

export function readRecords(reads) {
  return reads.map((read, index) => ({
    entryId: read.entryId ?? `read-entry-${index + 1}`,
    toolCallId: read.toolCallId ?? `read-call-${index + 1}`,
    toolName: "read",
    isError: false,
    targetPath: normalizedPath(read.path),
    args: { path: read.path },
    text: read.text,
  }));
}

export function makeTurn(overrides = {}) {
  const { reads = [], records, ...rest } = overrides;
  const history = records ?? readRecords(reads);
  const projection = projectRecords(history);
  return {
    targetEntryId: "edit-entry",
    messageEntryId: "edit-message",
    toolCallId: "edit-call",
    toolName: "edit",
    input: { path: "src/file.ts", edits: [] },
    inputKey: "{}",
    contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/file.ts." }],
    details: undefined,
    structured: undefined,
    isError: false,
    durationMs: 1,
    exitCode: undefined,
    bashOutput: undefined,
    timeoutSeconds: undefined,
    branch: [],
    ...projection,
    ...rest,
  };
}

export function editTurn({ path, before, after, reads = [], ...overrides }) {
  const { edits, details } = makeEditDetails(path, before, after);
  const sourceReadPresent = reads.some((read) => normalizedPath(read.path) === normalizedPath(path));
  return makeTurn({
    toolName: "edit",
    input: { path, edits },
    contentBlocks: [{ type: "text", text: `Successfully replaced ${edits.length} block(s) in ${path}.` }],
    details,
    reads: sourceReadPresent ? reads : [...reads, { path, text: before }],
    ...overrides,
  });
}

export function ruleIds(candidates) {
  return candidates.map((candidate) => candidate.ruleId);
}
