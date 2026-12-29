import { dirnamePosix, joinPosix } from "./esm-import-evidence.ts";
import { isKnownReadOnlyGitCommand } from "./git-evidence.ts";
import { collectValidReadHistory, findProjectedRecord, stripReadContinuationNote, type ValidReadRecord } from "./history-projection.ts";
import { isPlainObject } from "./json.ts";
import { parseStackCommand } from "./stack-command.ts";
import type { VerifiedRecord } from "./history.ts";
import type { VerifiedTurn } from "./types.ts";

// Project and schema evidence is derived only from still-visible, verified
// reads in the current session. No detector reads the filesystem.

export interface SeenFile {
  path: string;
  text: string;
}

export interface SafeReadRecord extends ValidReadRecord {
  index: number;
  complete: boolean;
}

export type NearestVisibleResult =
  | { status: "found"; file: SeenFile }
  | { status: "unreadable" }
  | { status: "none" };

const IGNORED_SCHEMA_DIRECTORY =
  /(?:^|\/)(?:examples?|samples?|docs?|spec|fixtures?|templates?|\.venv|venv|site-packages)\//i;

export function isIgnoredSchemaPath(path: string): boolean {
  return IGNORED_SCHEMA_DIRECTORY.test(path);
}

function isSafeFollowingRecord(result: VerifiedTurn, record: VerifiedRecord, readPath: string): boolean {
  if (record.toolName === "read") return true;
  if (record.toolName === "edit" || record.toolName === "write") {
    if (record.isError !== false) return true;
    const projected = findProjectedRecord(result, record);
    if (!projected || !projected.path || record.targetPath === undefined) return false;
    if (projected.path !== record.targetPath) return false;
    return projected.path !== readPath;
  }
  if (record.toolName === "bash") {
    if (record.isError !== false || record.exitCode !== 0) return false;
    const projected = findProjectedRecord(result, record);
    if (!projected || !isPlainObject(projected.args) || typeof projected.args.command !== "string") return false;
    const words = parseStackCommand(projected.args.command);
    return words !== null && isKnownReadOnlyGitCommand(words);
  }
  return false;
}

export function collectSafeReads(result: VerifiedTurn): SafeReadRecord[] {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  const reads: SafeReadRecord[] = [];
  for (const read of collectValidReadHistory(result)) {
    const index = records.indexOf(read.record);
    if (index < 0) continue;
    let safe = true;
    for (let later = index + 1; later < records.length; later += 1) {
      if (!isSafeFollowingRecord(result, records[later], read.path)) {
        safe = false;
        break;
      }
    }
    if (!safe) continue;
    const complete = read.offset === 1 && stripReadContinuationNote(read.text) === read.text;
    reads.push({ ...read, index, complete });
  }
  return reads;
}

export function collectSafeCompleteFiles(result: VerifiedTurn): Map<string, SeenFile> {
  const files = new Map<string, SeenFile>();
  for (const read of collectSafeReads(result)) {
    if (!read.complete) continue;
    files.set(read.path, { path: read.path, text: read.text });
  }
  return files;
}

export function findLatestSafeCompleteRead(result: VerifiedTurn, path: string): SafeReadRecord | null {
  const reads = collectSafeReads(result);
  for (let index = reads.length - 1; index >= 0; index -= 1) {
    const read = reads[index];
    if (read.path === path && read.complete) return read;
  }
  return null;
}

function collectReadPaths(result: VerifiedTurn): Set<string> {
  const paths = new Set<string>();
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  for (const record of records) {
    if (record.toolName !== "read") continue;
    if (typeof record.targetPath === "string" && record.targetPath.length > 0) paths.add(record.targetPath);
  }
  return paths;
}

export function findNearestVisibleProjectFile(
  result: VerifiedTurn,
  targetPath: string,
  names: readonly string[],
): NearestVisibleResult {
  const complete = collectSafeCompleteFiles(result);
  const existing = collectReadPaths(result);
  let dir = dirnamePosix(targetPath);
  for (;;) {
    for (const name of names) {
      const candidate = joinPosix(dir, name);
      if (!existing.has(candidate) && !complete.has(candidate)) continue;
      const file = complete.get(candidate);
      return file ? { status: "found", file } : { status: "unreadable" };
    }
    if (dir.length === 0) break;
    dir = dirnamePosix(dir);
  }
  return { status: "none" };
}
