import type { ContextEntry, SessionEntry, SessionMessage } from "@earendil-works/pi-coding-agent";
import type { VerifiedRecord } from "./history.ts";

export const OBSERVED_BUILTIN_TOOLS = ["read", "bash", "edit", "write"] as const;
export type ObservedToolName = (typeof OBSERVED_BUILTIN_TOOLS)[number];

export function isObservedToolName(name: unknown): name is ObservedToolName {
  return typeof name === "string" && (OBSERVED_BUILTIN_TOOLS as readonly string[]).includes(name);
}

export interface ContentBlock {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface ToolObservation {
  toolName: ObservedToolName;
  toolCallId: string;
  input: unknown;
  inputKey: string;
  content: ContentBlock[];
  details: unknown;
  structured: unknown;
  isError: boolean;
}

export interface TurnStage {
  trusted: boolean;
  tainted: boolean;
  reasons: string[];
  byCallId: Map<string, ToolObservation[]>;
}

export function createTurnStage(): TurnStage {
  return { trusted: true, tainted: false, reasons: [], byCallId: new Map() };
}

export function taintStage(stage: TurnStage, reason: string): void {
  stage.tainted = true;
  if (!stage.reasons.includes(reason)) stage.reasons.push(reason);
}

export interface VerifiedTurn {
  targetEntryId: string;
  messageEntryId: string;
  toolCallId: string;
  toolName: ObservedToolName;
  input: unknown;
  inputKey: string;
  contentBlocks: ContentBlock[];
  details: unknown;
  structured: unknown;
  isError: boolean;
  durationMs: number;
  exitCode: number | undefined;
  bashOutput: string | undefined;
  timeoutSeconds: number | undefined;
  branch: SessionEntry[];
  contextEntries: ContextEntry[];
  contextMessages: SessionMessage[];
  cwd?: string;
  priorHistory?: VerifiedRecord[];
}

export interface Candidate {
  ruleId: string;
  upstreamId: string;
  priority: number;
  factKey: string;
  hint: string;
}

export interface ContextEditDraft {
  type: "context_edit";
  targetId: string;
  replacement: { content: ContentBlock[] };
}
