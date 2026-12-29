import type { ExtensionAPI, ExtensionContext, ContextEntry, SessionEntry, SessionMessage } from "@earendil-works/pi-coding-agent";
import { canonicalJson, cloneJson, isPlainObject, sameCanonical } from "./json.ts";
import {
  extractExitCode,
  hasUnsafeResultFlags,
  hasUnsafeTextMarkers,
  isBuiltinTool,
  parseTextBlocks,
  verifyBashNativeText,
  verifyBashTimeoutText,
  verifyObservedPrefix,
} from "./tools.ts";
import { isObservedToolName, type ContentBlock, type ObservedToolName, type ToolObservation, type TurnStage, type VerifiedTurn } from "./types.ts";

interface ToolCallSummary {
  id: string;
  name: ObservedToolName;
  arguments: unknown;
}

interface TurnEnvelope {
  event: Record<string, unknown>;
  targetEntryId: string;
  messageEntryId: string;
  toolCall: ToolCallSummary;
  final: Record<string, unknown>;
  isError: boolean;
  durationMs: number;
}

interface ValidatedObservation {
  isError: boolean;
  content: ContentBlock[];
  exitCode: number | undefined;
  bashOutput: string | undefined;
  timeoutSeconds: number | undefined;
}

function extractSingleToolCall(message: Record<string, unknown>): ToolCallSummary | null {
  if (message.role !== "assistant" || message.stopReason !== "toolUse") return null;
  if (!Array.isArray(message.content)) return null;
  const calls: ToolCallSummary[] = [];
  for (const block of message.content) {
    if (!isPlainObject(block) || block.type !== "toolCall") continue;
    if (typeof block.id !== "string" || block.id.length === 0) return null;
    if (typeof block.name !== "string" || block.name.length === 0) return null;
    if (!isObservedToolName(block.name)) return null;
    calls.push({ id: block.id, name: block.name as ObservedToolName, arguments: block.arguments });
  }
  return calls.length === 1 ? calls[0] : null;
}

function extractFinalResult(value: unknown): Record<string, unknown> | null {
  if (!isPlainObject(value)) return null;
  if (value.role !== "toolResult") return null;
  if (typeof value.toolCallId !== "string" || value.toolCallId.length === 0) return null;
  if (typeof value.toolName !== "string" || value.toolName.length === 0) return null;
  if (typeof value.isError !== "boolean") return null;
  if (typeof value.durationMs !== "number" || !Number.isFinite(value.durationMs) || value.durationMs < 0) return null;
  if (value.nestedCalls !== undefined) return null;
  return value;
}

function parseEnvelope(event: unknown): TurnEnvelope | null {
  if (!isPlainObject(event)) return null;
  if (event.outcome !== "completed") return null;
  if (!Array.isArray(event.entries) || event.entries.length !== 0) return null;
  if (!Array.isArray(event.toolResults) || event.toolResults.length !== 1) return null;
  if (!Array.isArray(event.toolResultEntryIds) || event.toolResultEntryIds.length !== 1) return null;
  if (typeof event.messageEntryId !== "string" || event.messageEntryId.length === 0) return null;
  const targetEntryId = event.toolResultEntryIds[0];
  if (typeof targetEntryId !== "string" || targetEntryId.length === 0) return null;
  if (!isPlainObject(event.message)) return null;
  const toolCall = extractSingleToolCall(event.message);
  if (!toolCall) return null;
  const final = extractFinalResult(event.toolResults[0]);
  if (!final) return null;
  if (final.toolCallId !== toolCall.id || final.toolName !== toolCall.name) return null;
  return {
    event,
    targetEntryId,
    messageEntryId: event.messageEntryId,
    toolCall,
    final,
    isError: final.isError as boolean,
    durationMs: final.durationMs as number,
  };
}

function findObservation(stage: TurnStage, toolCallId: string): ToolObservation | null {
  if (!stage.trusted || stage.tainted) return null;
  if (stage.byCallId.size !== 1) return null;
  const observations = stage.byCallId.get(toolCallId);
  if (!observations || observations.length !== 1) return null;
  return observations[0];
}

function validateObservation(
  pi: ExtensionAPI,
  envelope: TurnEnvelope,
  observation: ToolObservation | null,
): ValidatedObservation | null {
  if (!observation) return null;
  const { toolCall, final, isError } = envelope;
  if (observation.toolName !== toolCall.name || observation.toolCallId !== toolCall.id) return null;
  if (!isBuiltinTool(pi, toolCall.name)) return null;
  const requestedKey = canonicalJson(toolCall.arguments);
  if (requestedKey === undefined || requestedKey !== observation.inputKey) return null;
  if (canonicalJson(observation.input) !== observation.inputKey) return null;
  if (observation.isError !== isError) return null;
  if (hasUnsafeResultFlags(observation.details, observation.structured, final.details)) return null;
  const content = verifyObservedPrefix(observation.content, final.content);
  if (!content) return null;
  if (content.some((block) => hasUnsafeTextMarkers(block.text ?? ""))) return null;
  const exitCode = observation.toolName === "bash" ? verifyBashNativeText(observation) : undefined;
  let resolvedExitCode: number | undefined;
  let bashOutput: string | undefined;
  let timeoutSeconds: number | undefined;
  if (observation.toolName === "bash") {
    if (exitCode) {
      if (observation.isError !== (exitCode.exitCode !== 0)) return null;
      resolvedExitCode = exitCode.exitCode;
      bashOutput = exitCode.output;
    } else {
      const timeout = verifyBashTimeoutText(observation);
      if (!timeout) return null;
      timeoutSeconds = timeout.timeoutSeconds;
      bashOutput = timeout.output;
    }
  } else {
    resolvedExitCode = extractExitCode(observation.structured);
  }
  return { isError, content, exitCode: resolvedExitCode, bashOutput, timeoutSeconds };
}

function entryMessageMatches(
  entry: SessionEntry | undefined,
  toolCallId: string,
  toolName: string,
  content: ContentBlock[],
  isError: boolean,
): boolean {
  if (!entry || entry.type !== "message") return false;
  const message = entry.message;
  if (!isPlainObject(message) || message.role !== "toolResult") return false;
  if (message.toolCallId !== toolCallId || message.toolName !== toolName) return false;
  if (message.isError !== isError) return false;
  return sameCanonical(message.content, content);
}

function branchMatches(
  branch: SessionEntry[],
  envelope: TurnEnvelope,
  content: ContentBlock[],
): boolean {
  const targetEntry = branch.find((entry) => entry.id === envelope.targetEntryId);
  if (!entryMessageMatches(targetEntry, envelope.toolCall.id, envelope.toolCall.name, content, envelope.isError)) return false;
  const assistantEntry = branch.find((entry) => entry.id === envelope.messageEntryId);
  if (!assistantEntry || assistantEntry.type !== "message") return false;
  const message = assistantEntry.message;
  if (!isPlainObject(message) || message.role !== "assistant" || !Array.isArray(message.content)) return false;
  const calls = message.content.filter((block) => isPlainObject(block) && block.type === "toolCall");
  if (calls.length !== 1) return false;
  const persisted = calls[0];
  if (!isPlainObject(persisted)) return false;
  if (persisted.id !== envelope.toolCall.id || persisted.name !== envelope.toolCall.name) return false;
  return sameCanonical(persisted.arguments, envelope.toolCall.arguments);
}

function projectionMatches(
  event: Record<string, unknown>,
  envelope: TurnEnvelope,
  content: ContentBlock[],
): { contextEntries: ContextEntry[]; contextMessages: SessionMessage[] } | null {
  const context = event.context;
  if (!isPlainObject(context) || !Array.isArray(context.contextEntries) || !Array.isArray(context.contextMessages)) return null;
  const contextEntries = context.contextEntries as ContextEntry[];
  const contextMessages = context.contextMessages as SessionMessage[];
  const targetProjection = contextEntries.find(
    (item) => isPlainObject(item) && isPlainObject(item.sourceEntry) && item.sourceEntry.id === envelope.targetEntryId,
  );
  if (!targetProjection || !Array.isArray(targetProjection.messages) || targetProjection.messages.length !== 1) return null;
  const projected = targetProjection.messages[0];
  if (!isPlainObject(projected) || projected.role !== "toolResult") return null;
  if (projected.toolCallId !== envelope.toolCall.id || projected.toolName !== envelope.toolCall.name) return null;
  if (projected.isError !== envelope.isError || !sameCanonical(projected.content, content)) return null;
  const matchingMessages = contextMessages.filter(
    (message) => isPlainObject(message) && message.role === "toolResult" && message.toolCallId === envelope.toolCall.id,
  );
  if (matchingMessages.length !== 1) return null;
  const message = matchingMessages[0];
  if (message.toolName !== envelope.toolCall.name || message.isError !== envelope.isError) return null;
  if (!sameCanonical(message.content, content)) return null;
  return { contextEntries, contextMessages };
}

function validateCurrentState(
  ctx: ExtensionContext,
  envelope: TurnEnvelope,
  content: ContentBlock[],
): { branch: SessionEntry[]; contextEntries: ContextEntry[]; contextMessages: SessionMessage[] } | null {
  const branchValue = ctx.sessionManager.getBranch();
  if (!Array.isArray(branchValue) || branchValue.length === 0) return null;
  const branch = branchValue as SessionEntry[];
  if (!branchMatches(branch, envelope, content)) return null;
  const projection = projectionMatches(envelope.event, envelope, content);
  if (!projection) return null;
  return { branch, ...projection };
}

export function verifyTurn(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  event: unknown,
  stage: TurnStage,
): VerifiedTurn | null {
  if (ctx.isProjectTrusted() !== true || ctx.signal?.aborted === true) return null;
  const envelope = parseEnvelope(event);
  if (!envelope) return null;
  const observation = findObservation(stage, envelope.toolCall.id);
  const validated = validateObservation(pi, envelope, observation);
  if (!observation || !validated) return null;
  const state = validateCurrentState(ctx, envelope, validated.content);
  if (!state) return null;
  const clonedContent = cloneJson(validated.content);
  if (!clonedContent) return null;
  const cwd = typeof ctx.cwd === "string" && ctx.cwd.length > 0 ? ctx.cwd : ctx.sessionManager.getCwd();
  return {
    targetEntryId: envelope.targetEntryId,
    messageEntryId: envelope.messageEntryId,
    toolCallId: envelope.toolCall.id,
    toolName: envelope.toolCall.name,
    input: observation.input,
    inputKey: observation.inputKey,
    contentBlocks: clonedContent,
    details: observation.details,
    structured: observation.structured,
    isError: envelope.isError,
    durationMs: envelope.durationMs,
    exitCode: validated.exitCode,
    bashOutput: validated.bashOutput,
    timeoutSeconds: validated.timeoutSeconds,
    branch: state.branch,
    contextEntries: state.contextEntries,
    contextMessages: state.contextMessages,
    cwd: typeof cwd === "string" && cwd.length > 0 ? cwd : undefined,
  };
}
