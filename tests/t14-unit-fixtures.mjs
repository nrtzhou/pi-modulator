import { PYTEST_FAIL_OUTPUT } from "./t14-helpers.mjs";

export const PYTEST_OTHER_FAIL_OUTPUT = PYTEST_FAIL_OUTPUT.replaceAll("test_calc.py", "test_other.py").replaceAll("test_sum", "test_same");
export const PYTEST_SAME_NAME_OTHER_PACKAGE = PYTEST_FAIL_OUTPUT
  .replaceAll("tests/test_calc.py", "tests/pkg_b/test_calc.py")
  .replaceAll("test_sum", "test_sum");

export function nodeFailOutput(name, path, line, time = "1.500") {
  return [
    `✖ ${name} (${time}ms)`,
    "ℹ tests 1",
    "ℹ suites 0",
    "ℹ pass 0",
    "ℹ fail 1",
    "ℹ cancelled 0",
    "ℹ skipped 0",
    "ℹ todo 0",
    "ℹ duration_ms 41.63",
    "",
    "✖ failing tests:",
    "",
    `test at ${path}:${line}:1`,
    `✖ ${name} (${time}ms)`,
    "  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
    "",
    "  1 !== 2",
    "",
    `      at TestContext.<anonymous> (file:///tmp/proj/${path}:${line}:34)`,
    "",
  ].join("\n");
}

export function nodePassOutput(name, time = "0.451") {
  return [
    `✔ ${name} (${time}ms)`,
    "ℹ tests 1",
    "ℹ suites 0",
    "ℹ pass 1",
    "ℹ fail 0",
    "ℹ cancelled 0",
    "ℹ skipped 0",
    "ℹ todo 0",
    "ℹ duration_ms 42.71",
    "",
  ].join("\n");
}

export function bashRecord(id, command, output, exitCode = 0, overrides = {}) {
  const text = exitCode === 0 ? (output === "" ? "(no output)" : output) : `${output === "" ? "(no output)" : output}\n\nCommand exited with code ${exitCode}`;
  return {
    entryId: id,
    toolCallId: `call-${id}`,
    toolName: "bash",
    isError: exitCode !== 0,
    exitCode,
    args: { command },
    text,
    ...overrides,
  };
}

export function editRecord(id, path, oldText, newText, overrides = {}) {
  return {
    entryId: id,
    toolCallId: `call-${id}`,
    toolName: "edit",
    isError: false,
    exitCode: null,
    targetPath: path,
    args: { path, edits: [{ oldText, newText }] },
    text: `Successfully replaced 1 block(s) in ${path}.`,
    ...overrides,
  };
}

export function writeRecord(id, path, content) {
  return {
    entryId: id,
    toolCallId: `call-${id}`,
    toolName: "write",
    isError: false,
    exitCode: null,
    targetPath: path,
    args: { path, content },
    text: `Successfully wrote to ${path}`,
  };
}

export function readRecord(id, path, text, overrides = {}) {
  return {
    entryId: id,
    toolCallId: `call-${id}`,
    toolName: "read",
    isError: false,
    exitCode: null,
    targetPath: path,
    args: { path },
    text,
    ...overrides,
  };
}

export function projectedHistory(records) {
  const contextEntries = [];
  const contextMessages = [];
  for (const record of records) {
    const content = [{ type: "text", text: record.text }];
    if (record.visible !== false) {
      contextEntries.push({
        sourceEntry: {
          type: "message",
          id: record.entryId,
          message: { role: "toolResult", content },
        },
        messages: [{ role: "toolResult", toolCallId: record.toolCallId, toolName: record.toolName, isError: record.isError, content }],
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
            arguments: record.projectedArgs ?? record.args,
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
  const priorHistory = records.map((record) => ({
    entryId: record.entryId,
    toolCallId: record.toolCallId,
    toolName: record.toolName,
    isError: record.isError,
    exitCode: record.exitCode,
    facts: [],
    ...(record.targetPath !== undefined ? { targetPath: record.targetPath } : {}),
  }));
  return { contextEntries, contextMessages, priorHistory };
}

export function withId(record, id) {
  return { ...record, entryId: id, toolCallId: `call-${id}` };
}

export function failureTurn(command, output, history = []) {
  return {
    targetEntryId: "target-current",
    messageEntryId: "message-current",
    toolCallId: "call-current",
    toolName: "bash",
    input: { command },
    inputKey: JSON.stringify({ command }),
    contentBlocks: [{ type: "text", text: `${output}\n\nCommand exited with code 1` }],
    details: undefined,
    structured: { output, exit_code: 1 },
    isError: true,
    durationMs: 1,
    exitCode: 1,
    bashOutput: output,
    timeoutSeconds: undefined,
    branch: [],
    ...projectedHistory(history),
  };
}
