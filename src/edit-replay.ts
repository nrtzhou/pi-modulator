import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { verifyEditChange, type VerifiedEditChange } from "./edit-patch.ts";
import { isPlainObject } from "./json.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { findLatestSafeCompleteRead } from "./seen-project.ts";
import type { VerifiedTurn } from "./types.ts";

export interface SuccessfulEditContext {
  rawPath: string;
  path: string;
  input: { path: string; edits: Array<{ oldText: string; newText: string }> };
  change: VerifiedEditChange;
}

export interface ReconstructedEditTexts {
  before: string;
  after: string;
}

function firstTextBlock(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

export function verifySuccessfulEdit(result: VerifiedTurn): SuccessfulEditContext | null {
  if (result.isError !== false || result.toolName !== "edit") return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  if (!Array.isArray(result.input.edits) || result.input.edits.length === 0) return null;
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return null;
  if (firstTextBlock(result) !== `Successfully replaced ${result.input.edits.length} block(s) in ${rawPath}.`) return null;
  const change = verifyEditChange(result.input, result.details);
  if (!change) return null;
  const edits: Array<{ oldText: string; newText: string }> = [];
  for (const item of result.input.edits) {
    if (!isPlainObject(item) || typeof item.oldText !== "string" || typeof item.newText !== "string") return null;
    edits.push({ oldText: item.oldText, newText: item.newText });
  }
  return { rawPath, path, input: { path: rawPath, edits }, change };
}

export function verifySuccessfulWrite(
  result: VerifiedTurn,
): { rawPath: string; path: string; content: string } | null {
  if (result.isError !== false || result.toolName !== "write") return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string" || typeof result.input.content !== "string") {
    return null;
  }
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return null;
  if (firstTextBlock(result) !== `Successfully wrote to ${rawPath}`) return null;
  const content = normalizeDiagnosticText(result.input.content);
  if (content === null) return null;
  return { rawPath, path, content };
}

function validateHunks(before: string, after: string, change: VerifiedEditChange): boolean {
  const beforeLines = before.split("\n");
  const afterLines = after.split("\n");
  for (const hunk of change.hunks) {
    for (const line of hunk.oldLines) {
      if (beforeLines[line.line - 1] !== line.text) return false;
    }
    for (const line of hunk.newLines) {
      if (afterLines[line.line - 1] !== line.text) return false;
    }
  }
  return true;
}

function replayEdits(before: string, edits: ReadonlyArray<{ oldText: string; newText: string }>): string | null {
  let current = before;
  for (const edit of edits) {
    const oldText = normalizeDiagnosticText(edit.oldText);
    const newText = normalizeDiagnosticText(edit.newText);
    if (oldText === null || newText === null || oldText.length === 0) return null;
    const at = current.indexOf(oldText);
    if (at < 0 || at !== current.lastIndexOf(oldText)) return null;
    current = current.slice(0, at) + newText + current.slice(at + oldText.length);
  }
  return current;
}

// Before/after state is only established from the latest complete, visible
// prior read of the same path after replaying every edit uniquely and checking
// the host patch line positions.
export function reconstructEditTexts(
  result: VerifiedTurn,
  context: SuccessfulEditContext,
): ReconstructedEditTexts | null {
  const prior = findLatestSafeCompleteRead(result, context.path);
  if (!prior) return null;
  const before = normalizeDiagnosticText(prior.text);
  if (before === null) return null;
  const after = replayEdits(before, context.input.edits);
  if (after === null) return null;
  if (!validateHunks(before, after, context.change)) return null;
  return { before, after };
}
