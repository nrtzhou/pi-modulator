import type { VerifiedTurn } from "../types.ts";
import { collectValidReadHistory, findProjectedRecord, stripReadContinuationNote } from "../history-projection.ts";
import { isKnownReadOnlyGitCommand } from "../git-evidence.ts";
import { isPlainObject } from "../json.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import { parseStackCommand } from "../stack-command.ts";

// Upstream ID: guard / diff3-conflict (independent implementation).
// This module only enhances E03; it never emits a standalone candidate, reads
// files itself, queries Git objects or attaches text to a read result.
export interface ConflictRange {
  startLine: number;
  endLine: number;
}

export interface ConflictHunk {
  ours: ConflictRange | null;
  base: ConflictRange | null;
  theirs: ConflictRange | null;
}

export interface Diff3ConflictEvidence {
  path: string;
  hunks: ConflictHunk[];
}

const OPEN_MARKER = /^<{7}(?: .*)?$/;
const BASE_MARKER = /^\|{7}(?: .*)?$/;
const MID_MARKER = /^={7}$/;
const CLOSE_MARKER = /^>{7}(?: .*)?$/;

function markerRange(startIndex: number, endIndex: number, offset: number): ConflictRange | null {
  if (endIndex < startIndex) return null;
  return { startLine: offset + startIndex, endLine: offset + endIndex };
}

export function parseDiff3ConflictMarkers(text: unknown, offset: number): ConflictHunk[] | null {
  if (typeof text !== "string" || !Number.isInteger(offset) || offset < 1) return null;
  const normalized = stripReadContinuationNote(text).replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const hunks: ConflictHunk[] = [];
  let state: "outside" | "ours" | "base" | "theirs" = "outside";
  let oursStart = 0;
  let baseStart = 0;
  let theirsStart = 0;
  let ours: ConflictRange | null = null;
  let base: ConflictRange | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (state === "outside") {
      if (OPEN_MARKER.test(line)) {
        state = "ours";
        oursStart = index + 1;
        continue;
      }
      if (BASE_MARKER.test(line) || MID_MARKER.test(line) || CLOSE_MARKER.test(line)) return null;
      continue;
    }
    if (state === "ours") {
      if (BASE_MARKER.test(line)) {
        ours = markerRange(oursStart, index - 1, offset);
        baseStart = index + 1;
        state = "base";
        continue;
      }
      if (OPEN_MARKER.test(line) || MID_MARKER.test(line) || CLOSE_MARKER.test(line)) return null;
      continue;
    }
    if (state === "base") {
      if (MID_MARKER.test(line)) {
        base = markerRange(baseStart, index - 1, offset);
        theirsStart = index + 1;
        state = "theirs";
        continue;
      }
      if (OPEN_MARKER.test(line) || BASE_MARKER.test(line) || CLOSE_MARKER.test(line)) return null;
      continue;
    }
    if (CLOSE_MARKER.test(line)) {
      const theirs = markerRange(theirsStart, index - 1, offset);
      hunks.push({ ours, base, theirs });
      ours = null;
      base = null;
      state = "outside";
      continue;
    }
    if (OPEN_MARKER.test(line) || BASE_MARKER.test(line) || MID_MARKER.test(line)) return null;
  }
  if (state !== "outside" || hunks.length === 0) return null;
  return hunks;
}

function isIntermediateOperationKnown(result: VerifiedTurn, records: NonNullable<VerifiedTurn["priorHistory"]>, afterIndex: number): boolean {
  for (let index = afterIndex + 1; index < records.length; index += 1) {
    const record = records[index];
    const projected = findProjectedRecord(result, record);
    if (!projected) return false;
    if (record.toolName === "read" || record.toolName === "edit" || record.toolName === "write") continue;
    if (record.toolName !== "bash") return false;
    if (record.isError !== false || record.exitCode !== 0) return false;
    if (!isPlainObject(projected.args) || typeof projected.args.command !== "string") return false;
    const words = parseStackCommand(projected.args.command);
    if (!words || !isKnownReadOnlyGitCommand(words)) return false;
  }
  return true;
}

export function collectDiff3ConflictEvidence(result: VerifiedTurn, unmergedPaths: string[]): Diff3ConflictEvidence | null {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  const safeStatusPaths = new Set<string>();
  for (const raw of unmergedPaths) {
    const safe = normalizeSafeRelativePath(raw);
    if (safe) safeStatusPaths.add(safe);
  }
  if (safeStatusPaths.size === 0) return null;
  const matches: Array<{ path: string; hunks: ConflictHunk[]; index: number }> = [];
  for (const read of collectValidReadHistory(result)) {
    if (!safeStatusPaths.has(read.path)) continue;
    const index = records.indexOf(read.record);
    if (index < 0) continue;
    if (!isIntermediateOperationKnown(result, records, index)) continue;
    const hunks = parseDiff3ConflictMarkers(read.text, read.offset);
    if (!hunks) continue;
    matches.push({ path: read.path, hunks, index });
  }
  for (const raw of unmergedPaths) {
    const path = normalizeSafeRelativePath(raw);
    if (!path) continue;
    const pathMatches = matches.filter((match) => match.path === path);
    if (pathMatches.length === 0) continue;
    pathMatches.sort((left, right) => left.index - right.index);
    return { path, hunks: pathMatches[pathMatches.length - 1].hunks };
  }
  return null;
}
