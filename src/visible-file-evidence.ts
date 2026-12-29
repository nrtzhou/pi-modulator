import type { VerifiedRecord } from "./history.ts";
import type { VerifiedTurn } from "./types.ts";
import { findProjectedRecord, stripReadContinuationNote } from "./history-projection.ts";
import { isPlainObject } from "./json.ts";
import { containsSensitiveText } from "./sensitive.ts";
import { hasUnsafeTextMarkers } from "./tools.ts";
import { replayVerifiedEdit, type VerifiedEditChange } from "./edit-patch.ts";

// Shared visible-session evidence for generator contract rules. Only reads and
// edits already present in the verified branch projection are considered.

const MAX_EVIDENCE_PATH_LENGTH = 512;
const MAX_EVIDENCE_DEPTH = 64;
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/;

export interface VerifiedReadEvidence {
  path: string;
  text: string;
  record: VerifiedRecord;
}

export interface EditedFileTexts {
  before: string;
  after: string;
  change: VerifiedEditChange;
}

export interface WrittenFileTexts {
  before: string;
  after: string;
}

export interface PackageEvidence {
  dir: string;
  path: string;
  text: string | null;
}

export function normalizeEvidencePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > MAX_EVIDENCE_PATH_LENGTH) return null;
  if (value !== value.trim()) return null;
  if (value.includes("\\") || CONTROL_CHAR.test(value)) return null;
  let normalized = value;
  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  if (normalized.length === 0 || normalized.startsWith("/")) return null;
  const segments = normalized.split("/");
  if (segments.length > MAX_EVIDENCE_DEPTH) return null;
  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") return null;
  }
  return normalized;
}

export function evidenceDirname(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export function evidenceBasename(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? path : path.slice(slash + 1);
}

export function joinEvidencePath(dir: string, relative: string): string {
  return dir === "" ? relative : `${dir}/${relative}`;
}

export function isAncestorDir(dir: string, path: string): boolean {
  if (dir === "") return path.length > 0;
  return path.startsWith(`${dir}/`);
}

export function relativePathFromDir(dir: string, path: string): string | null {
  if (!isAncestorDir(dir, path)) return null;
  return dir === "" ? path : path.slice(dir.length + 1);
}

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

function readOffset(args: Record<string, unknown>): number | null {
  if (args.offset === undefined) return 1;
  if (typeof args.offset !== "number" || !Number.isInteger(args.offset) || args.offset < 1 || args.offset > 1_000_000) {
    return null;
  }
  return args.offset;
}

function recordProjection(result: VerifiedTurn, record: VerifiedRecord) {
  return findProjectedRecord(result, record);
}

export function collectSeenReadPaths(result: VerifiedTurn): Set<string> {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  const paths = new Set<string>();
  for (const record of records) {
    if (record.toolName !== "read" || record.isError !== false) continue;
    const projected = recordProjection(result, record);
    if (!projected || !isPlainObject(projected.args)) continue;
    const path = normalizeEvidencePath(projected.args.path);
    if (path) paths.add(path);
  }
  return paths;
}

export function collectReadEvidence(result: VerifiedTurn): VerifiedReadEvidence[] {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  const projections = records.map((record) => recordProjection(result, record));
  const writes = records.map((record, index) => {
    if (record.isError === false && (record.toolName === "edit" || record.toolName === "write")) {
      const projected = projections[index];
      if (!projected || !record.targetPath || projected.path !== record.targetPath) {
        return { unknown: true, path: null as string | null };
      }
      return { unknown: false, path: record.targetPath as string | null };
    }
    return null;
  });
  const reads: VerifiedReadEvidence[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record.toolName !== "read" || record.isError !== false) continue;
    const projected = projections[index];
    if (!projected || !isPlainObject(projected.args)) continue;
    const path = normalizeEvidencePath(projected.args.path);
    if (!path) continue;
    if (record.targetPath && record.targetPath !== path) continue;
    const first = projected.resultContent[0];
    if (!first || first.type !== "text" || typeof first.text !== "string") continue;
    const text = first.text;
    if (hasUnsafeTextMarkers(text) || containsSensitiveText(text)) continue;
    if (stripReadContinuationNote(text) !== text) continue;
    if (readOffset(projected.args) !== 1) continue;
    let invalidated = false;
    for (let later = index + 1; later < records.length; later += 1) {
      const write = writes[later];
      if (!write) continue;
      if (write.unknown || write.path === path) {
        invalidated = true;
        break;
      }
    }
    if (invalidated) continue;
    reads.push({ path, text, record });
  }
  return reads;
}

export function lookupReadText(entries: VerifiedReadEvidence[], path: string): string | null {
  const matches = entries.filter((entry) => entry.path === path);
  if (matches.length === 0) return null;
  const latest = matches[matches.length - 1].text;
  if (matches.some((entry) => entry.text !== latest)) return null;
  return latest;
}

export function nearestVisiblePackage(result: VerifiedTurn, targetPath: string): PackageEvidence | null {
  const seenPaths = collectSeenReadPaths(result);
  let bestDir: string | null = null;
  let bestPath: string | null = null;
  let bestDepth = -1;
  for (const path of seenPaths) {
    if (evidenceBasename(path) !== "package.json") continue;
    const dir = evidenceDirname(path);
    if (!isAncestorDir(dir, targetPath)) continue;
    const depth = dir === "" ? 0 : dir.split("/").length;
    if (depth > bestDepth) {
      bestDepth = depth;
      bestDir = dir;
      bestPath = path;
    }
  }
  if (bestDir === null || bestPath === null) return null;
  const entries = collectReadEvidence(result);
  return { dir: bestDir, path: bestPath, text: lookupReadText(entries, bestPath) };
}

export function reconstructEditedFile(result: VerifiedTurn, beforeText: string): EditedFileTexts | null {
  if (result.toolName !== "edit" || result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string" || !Array.isArray(result.input.edits)) {
    return null;
  }
  return replayVerifiedEdit(result.input, result.details, beforeText);
}

export function reconstructWrittenFile(result: VerifiedTurn, beforeText: string): WrittenFileTexts | null {
  if (result.toolName !== "write" || result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string" || typeof result.input.content !== "string") {
    return null;
  }
  return {
    before: normalizeNewlines(beforeText),
    after: normalizeNewlines(result.input.content),
  };
}

export function nativeFirstText(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

export function hasSuccessfulEditResponse(result: VerifiedTurn, rawPath: string): boolean {
  if (result.toolName !== "edit" || result.isError !== false) return false;
  if (!isPlainObject(result.input) || !Array.isArray(result.input.edits)) return false;
  return nativeFirstText(result) === `Successfully replaced ${result.input.edits.length} block(s) in ${rawPath}.`;
}

export function hasSuccessfulWriteResponse(result: VerifiedTurn, rawPath: string): boolean {
  if (result.toolName !== "write" || result.isError !== false) return false;
  return nativeFirstText(result) === `Successfully wrote to ${rawPath}`;
}

const SKIPPED_CODEGEN_SEGMENTS = new Set([
  ".git",
  "node_modules",
  "vendor",
  "deps",
  "_build",
  "dist",
  ".next",
  ".expo",
  "test",
  "tests",
  "__tests__",
  "fixtures",
  "examples",
  "samples",
  "__fixtures__",
  "__specs__",
]);
const SKIPPED_CODEGEN_SUFFIX = /(?:_test|\.spec|\.test|\.d)\.[^.]+$/i;

export function isSkippedCodegenTarget(path: string): boolean {
  const segments = path.split("/");
  if (segments.length > 32) return true;
  if (segments.some((segment) => SKIPPED_CODEGEN_SEGMENTS.has(segment))) return true;
  const base = segments[segments.length - 1] ?? "";
  return SKIPPED_CODEGEN_SUFFIX.test(base);
}
