import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { countDeliveredHintsSinceUserRequest, MAX_HINTS_PER_USER_REQUEST } from "./budget.ts";
import { guardHandler } from "./errors.ts";
import { appendRecord, createHistoryState, hasFactInHistory, resetHistory, syncHistory, type HistoryContextKey, type HistoryState, type VerifiedChangeRange } from "./history.ts";
import { isPlainObject } from "./json.ts";
import { isDraftWithinLimit, isHintWithinLimit } from "./limits.ts";
import { verifyEditChange, type VerifiedEditChange } from "./edit-patch.ts";
import { firstTextBlock, isSuccessfulEditText } from "./host-result.ts";
import { observeToolResult } from "./observe.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { evaluateRules } from "./rules/index.ts";
import { isSafeContentBlocks } from "./sensitive.ts";
import { createTurnStage, type Candidate, type ContextEditDraft, type TurnStage, type VerifiedTurn } from "./types.ts";
import { verifyTurn } from "./verify.ts";

function buildHistoryKey(ctx: ExtensionContext, branch: VerifiedTurn["branch"]): HistoryContextKey | null {
  const cwd = typeof ctx.cwd === "string" && ctx.cwd.length > 0 ? ctx.cwd : ctx.sessionManager.getCwd();
  const sessionId = ctx.sessionManager.getSessionId();
  if (typeof cwd !== "string" || cwd.length === 0 || typeof sessionId !== "string" || sessionId.length === 0) return null;
  let modelKey = "";
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (entry.type === "model_change" && typeof entry.provider === "string" && typeof entry.modelId === "string") {
      modelKey = `${entry.provider}/${entry.modelId}`;
      break;
    }
  }
  if (!modelKey && ctx.model) {
    const provider = ctx.model.provider;
    const model = ctx.model.id ?? ctx.model.modelId;
    if (typeof provider === "string" && typeof model === "string") modelKey = `${provider}/${model}`;
  }
  if (!modelKey) return null;
  return { sessionId, cwd, modelKey };
}

function selectCandidate(candidates: Candidate[]): Candidate | null {
  if (candidates.length === 0) return null;
  return [...candidates].sort((left, right) => right.priority - left.priority || left.ruleId.localeCompare(right.ruleId))[0];
}

// Generic duplicate suppression only matches the exact same hint text
// (including its source label). External diagnostics with different wording
// are filtered by each rule's existing-diagnostic patterns instead of guessed
// here.
function hasEquivalentHint(contentBlocks: VerifiedTurn["contentBlocks"], hint: string): boolean {
  return contentBlocks.some((block) => block.type === "text" && typeof block.text === "string" && block.text.includes(hint));
}

function buildDraft(result: VerifiedTurn, hint: string): ContextEditDraft {
  return {
    type: "context_edit",
    targetId: result.targetEntryId,
    replacement: { content: [...result.contentBlocks, { type: "text", text: hint }] },
  };
}

function visibleEntryIds(result: VerifiedTurn): Set<string> {
  const visible = new Set<string>();
  for (const item of result.contextEntries) {
    if (!isPlainObject(item) || !isPlainObject(item.sourceEntry) || typeof item.sourceEntry.id !== "string") continue;
    if (!Array.isArray(item.messages) || item.messages.length === 0) continue;
    visible.add(item.sourceEntry.id);
  }
  return visible;
}

function extractTargetPath(result: VerifiedTurn): string | undefined {
  if (result.toolName !== "read" && result.toolName !== "edit" && result.toolName !== "write") return undefined;
  if (!isPlainObject(result.input)) return undefined;
  return normalizeSafeRelativePath(result.input.path) ?? undefined;
}

function groupedChangedRanges(change: VerifiedEditChange, path: string): VerifiedChangeRange[] {
  const lines: number[] = [];
  for (const hunk of change.hunks) {
    for (const line of hunk.newLines) if (line.changed) lines.push(line.line);
  }
  lines.sort((left, right) => left - right);
  const ranges: VerifiedChangeRange[] = [];
  let start: number | null = null;
  let previous: number | null = null;
  for (const line of lines) {
    if (start === null || previous === null || line !== previous + 1) {
      if (start !== null && previous !== null) ranges.push({ path, startLine: start, endLine: previous });
      start = line;
    }
    previous = line;
  }
  if (start !== null && previous !== null) ranges.push({ path, startLine: start, endLine: previous });
  const merged: VerifiedChangeRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.startLine <= last.endLine + 1) {
      last.endLine = Math.max(last.endLine, range.endLine);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function verifiedEditChangeRanges(result: VerifiedTurn): VerifiedChangeRange[] | undefined {
  if (result.toolName !== "edit" || result.isError !== false) return undefined;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return undefined;
  if (!Array.isArray(result.input.edits)) return undefined;
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return undefined;
  const first = firstTextBlock(result.contentBlocks);
  if (!isSuccessfulEditText(first, result.input.edits.length, rawPath)) return undefined;
  const change = verifyEditChange(result.input, result.details);
  if (!change) return undefined;
  return groupedChangedRanges(change, path);
}

function appendVerifiedRecord(history: HistoryState, result: VerifiedTurn, facts: string[]): void {
  const changeRanges = verifiedEditChangeRanges(result);
  appendRecord(history, {
    entryId: result.targetEntryId,
    toolCallId: result.toolCallId,
    toolName: result.toolName,
    isError: result.isError,
    exitCode: result.exitCode ?? null,
    facts,
    targetPath: extractTargetPath(result),
    ...(changeRanges !== undefined ? { changeRanges } : {}),
  });
}

function processTurnEnd(
  pi: ExtensionAPI,
  event: unknown,
  ctx: ExtensionContext,
  stage: TurnStage,
  history: HistoryState,
): { entries: ContextEditDraft[] } | undefined {
  const result = verifyTurn(pi, ctx, event, stage);
  if (!result) return undefined;
  const key = buildHistoryKey(ctx, result.branch);
  if (!key) return undefined;
  syncHistory(history, key, result.branch, visibleEntryIds(result));
  const candidates = evaluateRules({ ...result, priorHistory: [...history.records] });
  const facts = candidates.map((candidate) => candidate.factKey);
  const freshCandidates = candidates.filter((candidate) => !hasFactInHistory(history, candidate.factKey));
  appendVerifiedRecord(history, result, facts);
  const chosen = selectCandidate(freshCandidates);
  if (!chosen) return undefined;
  const budget = countDeliveredHintsSinceUserRequest(result.branch);
  if (!budget.known || budget.count >= MAX_HINTS_PER_USER_REQUEST) return undefined;
  if (hasEquivalentHint(result.contentBlocks, chosen.hint)) return undefined;
  if (!isHintWithinLimit(chosen.hint)) return undefined;
  if (!isSafeContentBlocks(result.contentBlocks)) return undefined;
  const draft = buildDraft(result, chosen.hint);
  if (!isDraftWithinLimit(draft)) return undefined;
  return { entries: [draft] };
}

const STATUS_KEY = "pi-modulator";
const RELOAD_STATE = Symbol.for("pi-modulator.reloadState");
// SAFETY: Pi shares extension state across /reload through globalThis; this symbol key is private to the extension.
const sharedGlobal = globalThis as unknown as { [key: symbol]: Map<string, boolean> | undefined };
function getReloadState(): Map<string, boolean> {
  const existing = sharedGlobal[RELOAD_STATE];
  if (existing) return existing;
  const created = new Map<string, boolean>();
  sharedGlobal[RELOAD_STATE] = created;
  return created;
}
const reloadState = getReloadState();

function syncStatus(ctx: ExtensionContext, enabled: boolean): void {
  if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, enabled ? "modulator on" : "modulator off");
}

function isReload(event: unknown): boolean {
  return isPlainObject(event) && event.reason === "reload";
}

export function installPiModulator(pi: ExtensionAPI): void {
  let enabled = true;
  let stage = createTurnStage();
  const history = createHistoryState();
  const resetAll = () => {
    stage = createTurnStage();
    resetHistory(history);
  };
  const sessionIdOf = (ctx: ExtensionContext): string => ctx.sessionManager.getSessionId();

  pi.on("session_start", guardHandler("session_start", (event: unknown, ctx: ExtensionContext) => {
    const sessionId = sessionIdOf(ctx);
    enabled = isReload(event) && reloadState.has(sessionId) ? reloadState.get(sessionId) === true : true;
    reloadState.delete(sessionId);
    resetAll();
    syncStatus(ctx, enabled);
  }));
  pi.on("session_shutdown", guardHandler("session_shutdown", (event: unknown, ctx: ExtensionContext) => {
    if (isReload(event)) reloadState.set(sessionIdOf(ctx), enabled);
    resetAll();
    if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
  }));
  pi.on("session_compact", guardHandler("session_compact", () => resetAll()));
  pi.on("session_tree", guardHandler("session_tree", () => resetAll()));
  pi.on("model_select", guardHandler("model_select", () => resetAll()));
  pi.on("turn_start", guardHandler("turn_start", () => {
    stage = createTurnStage();
  }));
  pi.on("tool_result", guardHandler("tool_result", (event: unknown, ctx: ExtensionContext) => {
    if (!enabled) return;
    if (ctx.isProjectTrusted() !== true) resetHistory(history);
    observeToolResult(pi, event, ctx, stage);
  }));
  pi.on("turn_end", guardHandler("turn_end", (event: unknown, ctx: ExtensionContext) => {
    try {
      if (!enabled) return undefined;
      if (ctx.isProjectTrusted() !== true) resetHistory(history);
      return processTurnEnd(pi, event, ctx, stage, history);
    } finally {
      stage = createTurnStage();
    }
  }));
  pi.registerCommand("modulator", {
    description: "toggle modulator hints, show status, or list subcommands",
    handler: (args: string, ctx: ExtensionContext) => {
      const trimmed = args.trim();
      if (trimmed === "on" || trimmed === "off") {
        enabled = trimmed === "on";
        resetAll();
        syncStatus(ctx, enabled);
        return;
      }
      if (trimmed === "status") {
        ctx.ui.notify(`modulator: ${enabled ? "on" : "off"}`);
        return;
      }
      if (trimmed === "") {
        ctx.ui.notify("usage: /modulator on|off|status");
        return;
      }
      ctx.ui.notify(`bad_args: unknown subcommand: ${trimmed}\nhint: usage: /modulator on|off|status`);
    },
  });
}
