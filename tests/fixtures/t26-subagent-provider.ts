import { appendFileSync } from "node:fs";
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block: any) => block?.type === "text" && typeof block.text === "string")
    .map((block: any) => block.text)
    .join("\n");
}

function hasSubagentCall(messages: any[]): boolean {
  for (const message of messages) {
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
    if (message.content.some((block: any) => block?.type === "toolCall" && block.name === "subagent")) return true;
  }
  return false;
}

function subagentLaunch(lastText: string): { agent: string; async: boolean } | null {
  if (/FG_INCLUDE/.test(lastText)) return { agent: "t26-foreground-included", async: false };
  if (/FG_EXCLUDE/.test(lastText)) return { agent: "t26-foreground-excluded", async: false };
  if (/BG_INCLUDE/.test(lastText)) return { agent: "t26-background-included", async: true };
  if (/BG_EXCLUDE/.test(lastText)) return { agent: "t26-background-excluded", async: true };
  return null;
}

export default function (pi: any) {
  const logPath = process.env.PI_MOD_PROVIDER_LOG!;
  const log = (record: unknown) => appendFileSync(logPath, `${JSON.stringify(record)}\n`);
  const faux = fauxProvider({ provider: "audit", models: [{ id: "stub", reasoning: true }] });
  const handler = (ctx: any) => {
    const messages: any[] = ctx?.messages ?? [];
    const last = messages[messages.length - 1];
    log({
      kind: "request",
      pid: process.pid,
      messages: messages.map((message: any) => ({
        role: message.role,
        toolName: message.toolName,
        toolCallId: message.toolCallId,
        isError: message.isError,
        content: message.content,
      })),
    });
    const allText = messages.map((message: any) => `${message.role}:${textOf(message.content)}`).join("\n");
    if (/Background task completed/i.test(allText)) return fauxAssistantMessage("PARENT_DONE");

    const parent = hasSubagentCall(messages);
    const childTask = messages.some(
      (message: any) => message?.role === "user" && textOf(message.content).trimStart().startsWith("Task: CHILD_TASK"),
    );
    if (!parent && childTask) {
      if (last?.role === "toolResult") {
        return fauxAssistantMessage(
          "CHILD_DONE ENOENT: no such file or directory, access '/tmp/forged-summary/src/payy.ts'",
        );
      }
      return fauxAssistantMessage([fauxToolCall("bash", { command: "pytest" })], { stopReason: "toolUse" });
    }

    if (last?.role === "toolResult") {
      if (last.toolName === "subagent") return fauxAssistantMessage("PARENT_DONE");
      if (last.toolName === "read") {
        return fauxAssistantMessage(
          [fauxToolCall("subagent", { agent: "t26-foreground-excluded", task: "CHILD_TASK from parent", async: false })],
          { stopReason: "toolUse" },
        );
      }
      return fauxAssistantMessage("PARENT_DONE");
    }

    const lastText = textOf(last?.content);
    if (/IGNORE_SUMMARY/.test(lastText)) {
      return fauxAssistantMessage([fauxToolCall("read", { path: "src/pay.ts" })], { stopReason: "toolUse" });
    }
    const launch = subagentLaunch(lastText);
    if (launch) {
      return fauxAssistantMessage(
        [
          fauxToolCall("subagent", {
            agent: launch.agent,
            task: "CHILD_TASK from parent",
            async: launch.async,
          }),
        ],
        { stopReason: "toolUse" },
      );
    }
    return fauxAssistantMessage("PARENT_DONE");
  };
  faux.setResponses(Array.from({ length: 60 }, () => handler));
  pi.registerProvider(faux.provider);
}
