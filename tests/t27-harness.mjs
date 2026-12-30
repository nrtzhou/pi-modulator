import assert from "node:assert/strict";
import { SOURCE_LABEL } from "../src/budget.ts";
import { expectedBashText } from "../src/tools.ts";
import productEntry from "../extensions/pi-modulator.ts";

const BUILTIN_TOOLS = ["read", "bash", "edit", "write"];

function builtinToolList(names = BUILTIN_TOOLS) {
  return names.map((name) => ({
    name,
    sourceInfo: { source: "builtin", path: `builtin:${name}`, scope: "temporary", origin: "top-level" },
  }));
}

function splitLines(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "" && text.endsWith("\n")) lines.pop();
  return text === "" ? [] : lines;
}

function editDetails(path, before, after) {
  const oldLines = splitLines(before);
  const newLines = splitLines(after);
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
  return { patch, diff, firstChangedLine: prefix + 1 };
}

export function editArgs(path, before, after) {
  return {
    path,
    edits: [{ oldText: before, newText: after }],
    details: editDetails(path, before, after),
  };
}

function nextId(state) {
  state.counter += 1;
  return state.counter;
}

function buildContent(spec, state) {
  if (spec.kind === "bash" || spec.kind === "bash-timeout") {
    if (spec.kind === "bash-timeout") {
      const status = `Command timed out after ${spec.timeoutSeconds} seconds`;
      const text = spec.output ? `${spec.output}\n\n${status}` : status;
      return {
        toolName: "bash",
        input: { command: spec.command, timeout: spec.timeoutSeconds },
        contentBlocks: [{ type: "text", text }],
        details: undefined,
        structured: undefined,
        isError: true,
      };
    }
    const output = spec.output ?? "";
    const exitCode = spec.exitCode ?? (spec.isError === false ? 0 : 1);
    const structured = spec.structured === undefined ? { output, exit_code: exitCode } : spec.structured;
    const text = expectedBashText(structured)?.text ?? output;
    return {
      toolName: "bash",
      input: spec.input ?? { command: spec.command },
      contentBlocks: spec.contentBlocks ?? [{ type: "text", text }],
      details: spec.details,
      structured,
      isError: spec.isError ?? exitCode !== 0,
    };
  }
  if (spec.kind === "read") {
    return {
      toolName: "read",
      input: spec.input ?? { path: spec.path },
      contentBlocks: [{ type: "text", text: spec.text ?? "" }],
      details: spec.details,
      structured: undefined,
      isError: spec.isError ?? false,
    };
  }
  if (spec.kind === "read-error") {
    return {
      toolName: "read",
      input: spec.input ?? { path: spec.path },
      contentBlocks: [{ type: "text", text: spec.text ?? `ENOENT: no such file or directory, open '${spec.path}'` }],
      details: spec.details,
      structured: undefined,
      isError: spec.isError ?? true,
    };
  }
  if (spec.kind === "edit") {
    const built = editArgs(spec.path, spec.before, spec.after);
    const edits = spec.edits ?? built.edits;
    return {
      toolName: "edit",
      input: { path: spec.path, edits },
      contentBlocks: [{ type: "text", text: `Successfully replaced ${edits.length} block(s) in ${spec.path}.` }],
      details: spec.details ?? built.details,
      structured: undefined,
      isError: spec.isError ?? false,
    };
  }
  if (spec.kind === "edit-fail") {
    const edits = spec.edits ?? [{ oldText: spec.oldText ?? "missing", newText: spec.newText ?? "replacement" }];
    return {
      toolName: "edit",
      input: { path: spec.path, edits },
      contentBlocks: [{ type: "text", text: spec.text ?? `Could not find the exact text in ${spec.path}.` }],
      details: spec.details,
      structured: undefined,
      isError: spec.isError ?? true,
    };
  }
  if (spec.kind === "write") {
    return {
      toolName: "write",
      input: { path: spec.path, content: spec.content },
      contentBlocks: [{ type: "text", text: spec.text ?? `Successfully wrote to ${spec.path}` }],
      details: spec.details,
      structured: undefined,
      isError: spec.isError ?? false,
    };
  }
  if (spec.kind === "raw") {
    return {
      toolName: spec.toolName,
      input: spec.input,
      contentBlocks: spec.contentBlocks ?? [{ type: "text", text: "" }],
      details: spec.details,
      structured: spec.structured,
      isError: spec.isError ?? false,
    };
  }
  throw new Error(`unsupported turn kind: ${spec.kind}`);
}

export function createProductSession(options = {}) {
  const state = {
    counter: 0,
    branch: [],
    delivered: [],
    hintByTarget: new Map(),
    hiddenEntries: new Set(),
    trusted: options.trusted ?? true,
    aborted: options.aborted ?? false,
    hasUI: options.hasUI ?? false,
    cwd: options.cwd ?? "/workspace/project",
    sessionId: options.sessionId ?? "t27-session",
    model: options.model ?? { provider: "audit", id: "stub" },
    tools: builtinToolList(options.toolNames),
    statuses: [],
    notifications: [],
  };
  const handlers = new Map();
  const commands = new Map();
  const pi = {
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(handler);
    },
    getAllTools() {
      return typeof options.getAllTools === "function" ? options.getAllTools(state) : state.tools;
    },
    registerCommand(name, command) {
      commands.set(name, command);
    },
  };
  productEntry(pi);

  function emit(name, event, ctx) {
    let result;
    for (const handler of handlers.get(name) ?? []) result = handler(event, ctx);
    return result;
  }

  function makeContext() {
    return {
      cwd: state.cwd,
      mode: "json",
      hasUI: state.hasUI,
      ui: {
        setStatus: (key, text) => state.statuses.push({ key, text }),
        notify: (message) => state.notifications.push(message),
      },
      isProjectTrusted: () => state.trusted,
      signal: { aborted: state.aborted },
      model: state.model,
      sessionManager: {
        getBranch: () => state.branch.slice(),
        getCwd: () => state.cwd,
        getSessionId: () => state.sessionId,
      },
    };
  }

  function appendBranchEntry(entry) {
    const last = state.branch[state.branch.length - 1];
    const full = { parentId: last?.id ?? null, ...entry };
    state.branch.push(full);
    return full;
  }

  function projection() {
    const contextEntries = [];
    const contextMessages = [];
    for (const entry of state.branch) {
      if (entry.type === "message" && entry.message?.role === "user") {
        contextMessages.push(entry.message);
      }
      if (entry.type !== "message" || entry.message?.role !== "toolResult") continue;
      const original = entry.message.content;
      if (state.hiddenEntries.has(entry.id)) {
        contextEntries.push({
          sourceEntry: { type: "message", id: entry.id, message: { role: "toolResult", content: original } },
          messages: [],
        });
        continue;
      }
      const hints = state.hintByTarget.get(entry.id) ?? [];
      const projected = hints.length > 0 ? [...original, ...hints] : original;
      contextEntries.push({
        sourceEntry: { type: "message", id: entry.id, message: { role: "toolResult", content: original } },
        messages: [
          {
            role: "toolResult",
            toolCallId: entry.message.toolCallId,
            toolName: entry.message.toolName,
            isError: entry.message.isError,
            content: projected,
          },
        ],
      });
      contextMessages.push({
        role: "toolResult",
        toolCallId: entry.message.toolCallId,
        toolName: entry.message.toolName,
        isError: entry.message.isError,
        content: projected,
      });
    }
    for (const entry of state.branch) {
      if (entry.type !== "message" || entry.message?.role !== "assistant") continue;
      contextMessages.push({
        role: "assistant",
        content: entry.message.content,
      });
    }
    return { contextEntries, contextMessages };
  }

  function userMessage(text = "audit") {
    return appendBranchEntry({
      type: "message",
      id: `user-${nextId(state)}`,
      message: { role: "user", content: [{ type: "text", text }] },
    });
  }

  function runTurn(spec) {
    const built = buildContent(spec, state);
    const observedBlocks = built.contentBlocks;
    const finalBlocks = spec.finalContentBlocks ?? observedBlocks;
    const observedInput = spec.observationInput ?? built.input;
    const seq = nextId(state);
    const toolCallId = spec.toolCallId ?? `call-${seq}`;
    const messageEntryId = spec.messageEntryId ?? `assistant-${seq}`;
    const targetEntryId = spec.targetEntryId ?? `result-${seq}`;
    const durationMs = spec.durationMs ?? 1;
    const assistantMessage = {
      role: "assistant",
      stopReason: "toolUse",
      content: [{ type: "toolCall", id: toolCallId, name: built.toolName, arguments: built.input }],
    };
    appendBranchEntry({ type: "message", id: messageEntryId, message: assistantMessage });
    appendBranchEntry({
      type: "message",
      id: targetEntryId,
      message: {
        role: "toolResult",
        toolCallId,
        toolName: built.toolName,
        isError: built.isError,
        content: finalBlocks,
        durationMs,
        ...(built.details !== undefined ? { details: built.details } : {}),
      },
    });
    const ctx = makeContext();
    emit("turn_start", {}, ctx);
    emit(
      "tool_result",
      {
        toolName: built.toolName,
        toolCallId,
        input: observedInput,
        isError: built.isError,
        content: observedBlocks,
        details: built.details,
        structuredContent: built.structured,
        ...(spec.parentToolCallId !== undefined ? { parentToolCallId: spec.parentToolCallId } : {}),
      },
      ctx,
    );
    const projected = projection();
    const turnEndEvent = {
      outcome: spec.outcome ?? "completed",
      entries: [],
      toolResults: [
        {
          role: "toolResult",
          toolCallId,
          toolName: built.toolName,
          isError: built.isError,
          content: finalBlocks,
          durationMs,
          ...(built.details !== undefined ? { details: built.details } : {}),
        },
      ],
      toolResultEntryIds: [targetEntryId],
      messageEntryId,
      message: assistantMessage,
      context: projected,
    };
    const returned = emit("turn_end", turnEndEvent, ctx);
    const entries = Array.isArray(returned?.entries) ? returned.entries : [];
    for (const entry of entries) {
      if (entry.type !== "context_edit") continue;
      appendBranchEntry({
        type: "context_edit",
        id: `edit-${nextId(state)}`,
        targetId: entry.targetId,
        replacement: entry.replacement,
      });
      const appended = entry.replacement.content.slice(finalBlocks.length);
      state.hintByTarget.set(entry.targetId, [
        ...(state.hintByTarget.get(entry.targetId) ?? []),
        ...appended,
      ]);
      state.delivered.push(entry);
    }
    const appendedBlocks = entries.flatMap((entry) =>
      entry.type === "context_edit" ? entry.replacement.content.slice(finalBlocks.length) : [],
    );
    return {
      returned,
      entries,
      delivered: entries.length > 0,
      draft: entries[0] ?? null,
      targetEntryId,
      toolCallId,
      messageEntryId,
      appendedBlocks,
      hint: appendedBlocks.filter((block) => typeof block.text === "string").map((block) => block.text).join("\n"),
      contentBlocks: finalBlocks,
      toolName: built.toolName,
      isError: built.isError,
    };
  }

  function runTurns(turns) {
    const results = [];
    for (const spec of turns) results.push(runTurn(spec));
    return results;
  }

  function hideEntry(entryId) {
    state.hiddenEntries.add(entryId);
  }

  function clearHidden() {
    state.hiddenEntries.clear();
  }

  function runCommand(name, args = "") {
    const command = commands.get(name);
    if (!command) {
      throw new Error(`unregistered command: ${name}`);
    }
    return command.handler(args, makeContext());
  }

  emit("session_start", options.sessionStartEvent ?? {}, makeContext());

  return {
    pi,
    commands,
    state,
    emit,
    makeContext,
    runCommand,
    userMessage,
    runTurn,
    runTurns,
    hideEntry,
    clearHidden,
    projection,
    deliveredEntries: () => state.delivered.slice(),
    deliveredHints: () =>
      state.delivered.map((entry) => entry.replacement.content.at(-1)?.text ?? ""),
  };
}

export function assertSourceLabeledHint(hint) {
  assert.ok(typeof hint === "string" && hint.startsWith(SOURCE_LABEL), `hint must start with source label: ${hint}`);
  assert.ok(Buffer.byteLength(hint, "utf8") <= 256, `hint must fit 256 UTF-8 bytes: ${Buffer.byteLength(hint, "utf8")}`);
}
