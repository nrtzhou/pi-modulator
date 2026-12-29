import type { ContentBlock, VerifiedTurn } from "./types.ts";
import { verifyEditChange, type EditHunk } from "./edit-patch.ts";
import { findProjectedRecord, collectValidReadHistory, stripReadContinuationNote } from "./history-projection.ts";
import { isKnownReadOnlyGitCommand } from "./git-evidence.ts";
import { isPlainObject } from "./json.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { parseStackCommand } from "./stack-command.ts";

// Shared mobile rule evidence for E18/E19/E20 (independent implementation):
// a successful edit that can be replayed against one visible, complete prior
// read of the same relative path. Only the visible text and host patch are
// used; no file is read from disk.

export const MAX_EDITED_SOURCE_CHARS = 128 * 1024;

export interface EditedTextEvidence {
  path: string;
  before: string;
  after: string;
}

export function firstTextBlock(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

export function hasEquivalentDiagnostic(result: VerifiedTurn, pattern: RegExp): boolean {
  return result.contentBlocks.slice(1).some(
    (block: ContentBlock) => block.type === "text" && typeof block.text === "string" && pattern.test(block.text),
  );
}

function intermediateOperationsLeaveSourceVisible(result: VerifiedTurn, records: NonNullable<VerifiedTurn["priorHistory"]>, afterIndex: number): boolean {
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

function latestCompletePriorText(result: VerifiedTurn, path: string): string | null {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  const reads = collectValidReadHistory(result).filter(
    (read) => read.path === path && read.offset === 1 && stripReadContinuationNote(read.text) === read.text,
  );
  if (reads.length === 0) return null;
  const read = reads[reads.length - 1];
  const index = records.indexOf(read.record);
  if (index < 0) return null;
  if (!intermediateOperationsLeaveSourceVisible(result, records, index)) return null;
  return read.text;
}

function splitLines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n");
}

function replayHunks(before: string, hunks: EditHunk[]): string | null {
  const beforeLines = splitLines(before);
  const out: string[] = [];
  let cursor = 0;
  for (const hunk of hunks) {
    if (hunk.oldLines.length === 0) return null;
    const oldStart = hunk.oldLines[0].line;
    if (!Number.isInteger(oldStart) || oldStart < 1) return null;
    const startIndex = oldStart - 1;
    if (startIndex < cursor) return null;
    for (let offset = 0; offset < hunk.oldLines.length; offset += 1) {
      const line = hunk.oldLines[offset];
      if (line.line !== oldStart + offset) return null;
      if (startIndex + offset >= beforeLines.length) return null;
      if (beforeLines[startIndex + offset] !== line.text) return null;
    }
    for (let index = cursor; index < startIndex; index += 1) out.push(beforeLines[index]);
    for (let offset = 0; offset < hunk.newLines.length; offset += 1) {
      const line = hunk.newLines[offset];
      if (line.line !== out.length + 1) return null;
      out.push(line.text);
    }
    cursor = startIndex + hunk.oldLines.length;
  }
  for (let index = cursor; index < beforeLines.length; index += 1) out.push(beforeLines[index]);
  return out.join("\n");
}

export function reconstructEditedText(result: VerifiedTurn): EditedTextEvidence | null {
  if (result.toolName !== "edit" || result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string" || !Array.isArray(result.input.edits)) return null;
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return null;
  const first = firstTextBlock(result);
  if (first !== `Successfully replaced ${result.input.edits.length} block(s) in ${rawPath}.`) return null;
  const change = verifyEditChange(result.input, result.details);
  if (!change) return null;
  const before = latestCompletePriorText(result, path);
  if (before === null || before.length > MAX_EDITED_SOURCE_CHARS) return null;
  const after = replayHunks(before, change.hunks);
  if (after === null || after.length > MAX_EDITED_SOURCE_CHARS) return null;
  return { path, before, after };
}
