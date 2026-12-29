import type { SessionEntry } from "@earendil-works/pi-coding-agent";

export const MAX_HISTORY_RECORDS = 16;

export interface HistoryContextKey {
  sessionId: string;
  cwd: string;
  modelKey: string;
}

export interface VerifiedChangeRange {
  path: string;
  startLine: number;
  endLine: number;
}

export interface VerifiedRecord {
  entryId: string;
  toolCallId: string;
  toolName: string;
  isError: boolean;
  exitCode: number | null;
  facts: string[];
  targetPath?: string;
  changeRanges?: VerifiedChangeRange[];
}

export interface HistoryState {
  key: HistoryContextKey | null;
  branchIds: string[];
  compactionIds: string[];
  records: VerifiedRecord[];
}

export function createHistoryState(): HistoryState {
  return { key: null, branchIds: [], compactionIds: [], records: [] };
}

export function resetHistory(state: HistoryState): void {
  state.key = null;
  state.branchIds = [];
  state.compactionIds = [];
  state.records = [];
}

function isPrefix(previous: string[], current: string[]): boolean {
  return previous.length <= current.length && previous.every((id, index) => current[index] === id);
}

function sameIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id, index) => right[index] === id);
}

export function syncHistory(
  state: HistoryState,
  key: HistoryContextKey,
  branch: SessionEntry[],
  visibleEntryIds: Set<string>,
): void {
  const branchIds = branch.map((entry) => entry.id);
  const compactionIds = branch.filter((entry) => entry.type === "compaction").map((entry) => entry.id);
  const previousKey = state.key;
  const continuous =
    previousKey !== null &&
    previousKey.sessionId === key.sessionId &&
    previousKey.cwd === key.cwd &&
    previousKey.modelKey === key.modelKey &&
    isPrefix(state.branchIds, branchIds) &&
    sameIds(state.compactionIds, compactionIds);
  state.key = key;
  state.branchIds = branchIds;
  state.compactionIds = compactionIds;
  if (!continuous) {
    state.records = [];
    return;
  }
  state.records = state.records.filter((record) => visibleEntryIds.has(record.entryId));
}

export function hasFactInHistory(state: HistoryState, factKey: string): boolean {
  return state.records.some((record) => record.facts.includes(factKey));
}

export function appendRecord(state: HistoryState, record: VerifiedRecord): void {
  state.records.push(record);
  if (state.records.length > MAX_HISTORY_RECORDS) {
    state.records.splice(0, state.records.length - MAX_HISTORY_RECORDS);
  }
}
