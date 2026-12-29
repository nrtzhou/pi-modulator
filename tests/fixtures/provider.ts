import { appendFileSync, readFileSync } from "node:fs";
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";

interface ScriptedResponse {
  kind: "toolCalls" | "text";
  calls?: Array<{ name: string; args?: Record<string, unknown> }>;
  text?: string;
}

export default function (pi: any) {
  const script = JSON.parse(readFileSync(process.env.PI_MOD_PROVIDER_SCRIPT_FILE!, "utf8")) as ScriptedResponse[];
  const logPath = process.env.PI_MOD_PROVIDER_LOG!;
  const log = (record: unknown) => appendFileSync(logPath, `${JSON.stringify(record)}\n`);
  const extraModels = (process.env.PI_MOD_PROVIDER_MODELS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  const models = [{ id: "stub", reasoning: true }, ...extraModels.map((id) => ({ id, reasoning: true }))];
  const faux = fauxProvider({ provider: "audit", models });
  let index = 0;
  faux.setResponses(
    script.map((response) => (ctx: any) => {
      const requestIndex = index;
      index += 1;
      log({ kind: "request", index: requestIndex, messages: ctx?.messages ?? null });
      if (response.kind === "toolCalls") {
        const calls = (response.calls ?? []).map((call) => fauxToolCall(call.name, call.args ?? {}));
        return fauxAssistantMessage(calls, { stopReason: "toolUse" });
      }
      if (response.kind === "text") return fauxAssistantMessage(response.text ?? "");
      throw new Error(`unsupported scripted response kind: ${response.kind}`);
    }),
  );
  pi.registerProvider(faux.provider);
}
