import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { canonicalJson, cloneJson, isPlainObject } from "./json.ts";
import { isBuiltinTool, parseContentBlocks } from "./tools.ts";
import { isObservedToolName, taintStage, type ToolObservation, type TurnStage } from "./types.ts";

function hasParentCall(event: Record<string, unknown>): boolean {
  return event.parentToolCallId !== undefined && event.parentToolCallId !== null;
}

function buildObservation(event: Record<string, unknown>, toolName: unknown): ToolObservation | null {
  if (!isObservedToolName(toolName)) return null;
  const toolCallId = event.toolCallId;
  if (typeof toolCallId !== "string" || toolCallId.length === 0) return null;
  const inputKey = canonicalJson(event.input);
  const input = cloneJson(event.input);
  if (inputKey === undefined || input === undefined) return null;
  const contentValue = cloneJson(event.content);
  const content = parseContentBlocks(contentValue);
  if (!content || content.length === 0) return null;
  const details = cloneJson(event.details);
  const structured = cloneJson(event.structuredContent);
  if (typeof event.isError !== "boolean") return null;
  return {
    toolName,
    toolCallId,
    input,
    inputKey,
    content,
    details,
    structured,
    isError: event.isError,
  };
}

export function observeToolResult(
  pi: ExtensionAPI,
  event: unknown,
  ctx: ExtensionContext,
  stage: TurnStage,
): void {
  const trusted = ctx.isProjectTrusted() === true;
  if (!trusted) {
    stage.trusted = false;
    taintStage(stage, "untrusted");
    return;
  }
  if (ctx.signal?.aborted === true) {
    taintStage(stage, "cancelled");
    return;
  }
  if (!isPlainObject(event)) {
    taintStage(stage, "event-shape");
    return;
  }
  if (hasParentCall(event)) {
    taintStage(stage, "nested");
    return;
  }
  const toolName = event.toolName;
  if (!isObservedToolName(toolName)) return;
  if (!isBuiltinTool(pi, toolName)) {
    taintStage(stage, "tool-source");
    return;
  }
  const observation = buildObservation(event, toolName);
  if (!observation) {
    taintStage(stage, "observation-shape");
    return;
  }
  const existing = stage.byCallId.get(observation.toolCallId);
  if (existing) {
    existing.push(observation);
    taintStage(stage, "duplicate-call-id");
    return;
  }
  stage.byCallId.set(observation.toolCallId, [observation]);
}
