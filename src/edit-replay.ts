import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { matchesEditHunks, replayEditFragments, verifyEditChange, type VerifiedEditChange } from "./edit-patch.ts";
import { firstTextBlock, isSuccessfulEditText, isSuccessfulWriteText } from "./host-result.ts";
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

export function verifySuccessfulEdit(result: VerifiedTurn): SuccessfulEditContext | null {
  if (result.isError !== false || result.toolName !== "edit") return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  if (!Array.isArray(result.input.edits) || result.input.edits.length === 0) return null;
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return null;
  if (!isSuccessfulEditText(firstTextBlock(result.contentBlocks), result.input.edits.length, rawPath)) return null;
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
  if (!isSuccessfulWriteText(firstTextBlock(result.contentBlocks), rawPath)) return null;
  const content = normalizeDiagnosticText(result.input.content);
  if (content === null) return null;
  return { rawPath, path, content };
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
  const after = replayEditFragments(before, context.input);
  if (after === null) return null;
  if (!matchesEditHunks(before, after, context.change.hunks)) return null;
  return { before, after };
}
