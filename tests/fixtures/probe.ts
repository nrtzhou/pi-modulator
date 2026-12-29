import { appendFileSync } from "node:fs";

const log = (record: unknown) => appendFileSync(process.env.PI_MOD_PROBE_LOG!, `${JSON.stringify(record)}\n`);

function summarizeMessage(message: any) {
  if (!message || typeof message !== "object") return message;
  return {
    role: message.role,
    toolCallId: message.toolCallId,
    toolName: message.toolName,
    isError: message.isError,
    content: message.content,
    durationMs: message.durationMs,
  };
}

export default function (pi: any) {
  pi.on("session_start", async () => {
    log({
      kind: "session_start",
      tools: pi.getAllTools().map((tool: any) => ({ name: tool.name, sourceInfo: tool.sourceInfo })),
    });
  });
  pi.on("tool_result", async (event: any, ctx: any) => {
    log({
      kind: "tool_result",
      trusted: ctx.isProjectTrusted(),
      toolName: event.toolName,
      toolCallId: event.toolCallId,
      input: event.input,
      isError: event.isError,
      content: event.content,
      details: event.details,
      structuredContent: event.structuredContent,
      parentToolCallId: event.parentToolCallId,
    });
  });
  pi.on("turn_end", async (event: any, ctx: any) => {
    const branch = ctx.sessionManager.getBranch();
    log({
      kind: "turn_end",
      outcome: event.outcome,
      turnIndex: event.turnIndex,
      messageEntryId: event.messageEntryId,
      toolResultEntryIds: event.toolResultEntryIds,
      toolResults: (event.toolResults ?? []).map(summarizeMessage),
      entries: event.entries,
      continue: event.continue,
      branchSummary: branch.map((entry: any) => ({
        type: entry.type,
        id: entry.id,
        parentId: entry.parentId,
        role: entry.message?.role,
        toolCallId: entry.message?.toolCallId,
        targetId: entry.targetId,
      })),
    });
  });
}
