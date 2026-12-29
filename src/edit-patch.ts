import { normalizeNewlines } from "./diagnostic-text.ts";
import { isPlainObject } from "./json.ts";

// Cross-check successful `edit` calls: the model request parameters and both
// host-rendered diffs must describe the same changed lines at continuous
// positions. Unrecognized formats or mismatches stay silent.

export interface PatchLine {
  line: number;
  text: string;
}

export interface EditSideLine {
  line: number;
  text: string;
  changed: boolean;
}

export interface EditHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  oldLines: EditSideLine[];
  newLines: EditSideLine[];
}

export interface VerifiedEditChange {
  added: PatchLine[];
  removed: PatchLine[];
  firstChangedLine: number;
  hunks: EditHunk[];
}

interface ParsedPatch {
  added: PatchLine[];
  removed: PatchLine[];
  firstChangedLine: number;
  hunks: EditHunk[];
}

interface EditFragment {
  oldLines: string[];
  newLines: string[];
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/;
const DIFF_LINE = /^([ +\-]) *(\d+) (.*)$/;

function splitFragmentLines(text: string): string[] {
  const normalized = normalizeNewlines(text);
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "" && normalized.endsWith("\n")) lines.pop();
  if (normalized === "") return [];
  return lines;
}

function parseHunkHeader(line: string): { oldStart: number; oldCount: number; newStart: number; newCount: number } | null {
  const match = HUNK_HEADER.exec(line);
  if (!match) return null;
  const oldStart = Number(match[1]);
  const oldCount = match[2] === undefined ? 1 : Number(match[2]);
  const newStart = Number(match[3]);
  const newCount = match[4] === undefined ? 1 : Number(match[4]);
  if (![oldStart, oldCount, newStart, newCount].every((value) => Number.isInteger(value) && value >= 0)) return null;
  if (oldStart < 1 || (newCount > 0 && newStart < 1)) return null;
  return { oldStart, oldCount, newStart, newCount };
}

function consumeNoNewline(lines: string[], index: number): number {
  let cursor = index;
  while (cursor < lines.length && lines[cursor].startsWith("\\ ")) cursor += 1;
  return cursor;
}

function parsePatch(patch: string, rawPath: string): ParsedPatch | null {
  const lines = patch.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length < 3) return null;
  if (lines[0] !== `--- ${rawPath}` || lines[1] !== `+++ ${rawPath}`) return null;
  const added: PatchLine[] = [];
  const removed: PatchLine[] = [];
  const hunks: EditHunk[] = [];
  let index = 2;
  let delta = 0;
  while (index < lines.length) {
    const header = parseHunkHeader(lines[index]);
    if (!header) return null;
    if (header.newStart !== header.oldStart + delta) return null;
    index += 1;
    const oldLines: EditSideLine[] = [];
    const newLines: EditSideLine[] = [];
    let oldConsumed = 0;
    let newConsumed = 0;
    let oldLine = header.oldStart;
    let newLine = header.newStart;
    while (true) {
      if (index < lines.length && lines[index].startsWith("\\ ")) {
        index += 1;
        continue;
      }
      if (oldConsumed >= header.oldCount && newConsumed >= header.newCount) break;
      if (index >= lines.length) return null;
      const current = lines[index];
      if (current.length === 0) return null;
      const prefix = current[0];
      const text = current.slice(1).replace(/\r$/, "");
      if (prefix === " ") {
        if (oldConsumed >= header.oldCount || newConsumed >= header.newCount) return null;
        oldLines.push({ line: oldLine, text, changed: false });
        newLines.push({ line: newLine, text, changed: false });
        oldLine += 1;
        newLine += 1;
        oldConsumed += 1;
        newConsumed += 1;
      } else if (prefix === "-") {
        if (oldConsumed >= header.oldCount) return null;
        oldLines.push({ line: oldLine, text, changed: true });
        removed.push({ line: oldLine, text });
        oldLine += 1;
        oldConsumed += 1;
      } else if (prefix === "+") {
        if (newConsumed >= header.newCount) return null;
        newLines.push({ line: newLine, text, changed: true });
        added.push({ line: newLine, text });
        newLine += 1;
        newConsumed += 1;
      } else {
        return null;
      }
      index += 1;
    }
    index = consumeNoNewline(lines, index);
    if (oldConsumed !== header.oldCount || newConsumed !== header.newCount) return null;
    hunks.push({
      oldStart: header.oldStart,
      oldCount: header.oldCount,
      newStart: header.newStart,
      newCount: header.newCount,
      oldLines,
      newLines,
    });
    delta += header.newCount - header.oldCount;
  }
  if (hunks.length === 0 || (added.length === 0 && removed.length === 0)) return null;
  const firstChangedLine = Math.min(...added.map((item) => item.line), ...removed.map((item) => item.line));
  return { added, removed, firstChangedLine, hunks };
}

function parseLineDiff(diff: string): { added: PatchLine[]; removed: PatchLine[] } | null {
  const added: PatchLine[] = [];
  const removed: PatchLine[] = [];
  const lines = diff.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length === 0) return null;
  for (const line of lines) {
    if (/^\s*\.\.\.$/.test(line)) continue;
    const match = DIFF_LINE.exec(line);
    if (!match) return null;
    const sign = match[1];
    const number = Number(match[2]);
    const text = match[3].replace(/\r$/, "");
    if (!Number.isInteger(number) || number < 1) return null;
    if (sign === "+") added.push({ line: number, text });
    else if (sign === "-") removed.push({ line: number, text });
  }
  return { added, removed };
}

function sameLines(left: PatchLine[], right: PatchLine[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((item, index) => item.line === right[index].line && item.text === right[index].text);
}

function validateFragments(input: unknown): { rawPath: string; fragments: EditFragment[] } | null {
  if (!isPlainObject(input) || typeof input.path !== "string") return null;
  if (!Array.isArray(input.edits) || input.edits.length === 0) return null;
  const fragments: EditFragment[] = [];
  for (const edit of input.edits) {
    if (!isPlainObject(edit) || typeof edit.oldText !== "string" || typeof edit.newText !== "string") return null;
    if (edit.oldText.length === 0 || edit.oldText === edit.newText) return null;
    fragments.push({ oldLines: splitFragmentLines(edit.oldText), newLines: splitFragmentLines(edit.newText) });
  }
  return { rawPath: input.path, fragments };
}

function consumeMultiset(counts: Map<string, number>, text: string): boolean {
  const available = counts.get(text) ?? 0;
  if (available <= 0) return false;
  counts.set(text, available - 1);
  return true;
}

function lineCounts(lines: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

function isSubsequence(needle: string[], haystack: string[]): boolean {
  let cursor = 0;
  for (const item of haystack) {
    if (cursor < needle.length && item === needle[cursor]) cursor += 1;
  }
  return cursor === needle.length;
}

function netDeltaCounts(source: string[], baseline: string[]): Map<string, number> {
  const counts = lineCounts(source);
  for (const [text, count] of lineCounts(baseline)) {
    const remaining = (counts.get(text) ?? 0) - count;
    if (remaining > 0) counts.set(text, remaining);
    else counts.delete(text);
  }
  return counts;
}

function coversDelta(hostLines: PatchLine[], delta: Map<string, number>): boolean {
  const counts = lineCounts(hostLines.map((item) => item.text));
  for (const [text, count] of delta) {
    if ((counts.get(text) ?? 0) < count) return false;
  }
  return true;
}

function fragmentsMatchChanges(change: ParsedPatch, fragments: EditFragment[]): boolean {
  const oldPool = fragments.flatMap((fragment) => fragment.oldLines);
  const newPool = fragments.flatMap((fragment) => fragment.newLines);
  const newCounts = lineCounts(newPool);
  for (const item of change.added) {
    if (!consumeMultiset(newCounts, item.text)) return false;
  }
  const oldCounts = lineCounts(oldPool);
  for (const item of change.removed) {
    if (!consumeMultiset(oldCounts, item.text)) return false;
  }
  if (fragments.length === 1) {
    if (!isSubsequence(change.added.map((item) => item.text), newPool)) return false;
    if (!isSubsequence(change.removed.map((item) => item.text), oldPool)) return false;
    const netAdded = netDeltaCounts(newPool, oldPool);
    const netRemoved = netDeltaCounts(oldPool, newPool);
    if (!coversDelta(change.added, netAdded)) return false;
    if (!coversDelta(change.removed, netRemoved)) return false;
  }
  return true;
}

function verifyHostPatch(rawPath: string, details: unknown): ParsedPatch | null {
  if (!isPlainObject(details)) return null;
  if (typeof details.patch !== "string" || typeof details.diff !== "string") return null;
  if (typeof details.firstChangedLine !== "number" || !Number.isInteger(details.firstChangedLine)) return null;
  if (details.firstChangedLine < 1) return null;
  const patch = parsePatch(details.patch, rawPath);
  if (!patch) return null;
  const diff = parseLineDiff(details.diff);
  if (!diff) return null;
  if (!sameLines(patch.added, diff.added) || !sameLines(patch.removed, diff.removed)) return null;
  if (patch.firstChangedLine !== details.firstChangedLine) return null;
  return patch;
}

function verifiedChange(patch: ParsedPatch): VerifiedEditChange {
  return {
    added: patch.added,
    removed: patch.removed,
    firstChangedLine: patch.firstChangedLine,
    hunks: patch.hunks,
  };
}

export interface VerifiedEditReplay {
  before: string;
  after: string;
  change: VerifiedEditChange;
}

function replayFragments(prior: string, edits: unknown[]): string | null {
  let current = prior;
  for (const edit of edits) {
    if (!isPlainObject(edit) || typeof edit.oldText !== "string" || typeof edit.newText !== "string") return null;
    const oldText = normalizeNewlines(edit.oldText);
    const newText = normalizeNewlines(edit.newText);
    if (oldText.length === 0 || oldText === newText) return null;
    const first = current.indexOf(oldText);
    if (first < 0) return null;
    if (current.indexOf(oldText, first + 1) >= 0) return null;
    current = `${current.slice(0, first)}${newText}${current.slice(first + oldText.length)}`;
  }
  return current;
}

function replayHunkLines(beforeLines: string[], change: ParsedPatch): string[] | null {
  const result: string[] = [];
  let cursor = 0;
  for (const hunk of change.hunks) {
    if (hunk.oldLines.length === 0 || hunk.newLines.length === 0) return null;
    const startLine = hunk.oldLines[0].line;
    for (let index = 0; index < hunk.oldLines.length; index += 1) {
      if (hunk.oldLines[index].line !== startLine + index) return null;
    }
    for (let index = 1; index < hunk.newLines.length; index += 1) {
      if (hunk.newLines[index].line !== hunk.newLines[index - 1].line + 1) return null;
    }
    const startIndex = startLine - 1;
    if (startIndex < cursor || startIndex > beforeLines.length) return null;
    for (let index = 0; index < hunk.oldLines.length; index += 1) {
      const existing = beforeLines[startIndex + index];
      if (existing === undefined || existing !== hunk.oldLines[index].text) return null;
    }
    result.push(...beforeLines.slice(cursor, startIndex));
    result.push(...hunk.newLines.map((line) => line.text));
    cursor = startIndex + hunk.oldLines.length;
  }
  result.push(...beforeLines.slice(cursor));
  return result;
}

function sameTextLines(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((line, index) => line === right[index]);
}

// Replay successful `edit` parameters against a complete prior read and
// require the host patch/diff to describe the same before/after change. This
// supports inline substitutions as well as whole-line replacements.
export function replayVerifiedEdit(input: unknown, details: unknown, priorText: string): VerifiedEditReplay | null {
  const validated = validateFragments(input);
  if (!validated) return null;
  if (!isPlainObject(details)) return null;
  if (typeof details.patch !== "string" || typeof details.diff !== "string") return null;
  if (typeof details.firstChangedLine !== "number" || !Number.isInteger(details.firstChangedLine)) return null;
  if (details.firstChangedLine < 1) return null;
  const patch = parsePatch(details.patch, validated.rawPath);
  if (!patch) return null;
  const diff = parseLineDiff(details.diff);
  if (!diff) return null;
  if (!sameLines(patch.added, diff.added) || !sameLines(patch.removed, diff.removed)) return null;
  if (patch.firstChangedLine !== details.firstChangedLine) return null;
  const before = normalizeNewlines(priorText);
  const rawEdits = isPlainObject(input) && Array.isArray(input.edits) ? input.edits : [];
  const after = replayFragments(before, rawEdits);
  if (after === null) return null;
  const hunkLines = replayHunkLines(splitFragmentLines(before), patch);
  if (!hunkLines) return null;
  if (!sameTextLines(hunkLines, splitFragmentLines(after))) return null;
  return {
    before,
    after,
    change: {
      added: patch.added,
      removed: patch.removed,
      firstChangedLine: patch.firstChangedLine,
      hunks: patch.hunks,
    },
  };
}
interface ParsedHostEdit {
  rawPath: string;
  fragments: EditFragment[];
  patch: ParsedPatch;
}

function parseHostEdit(input: unknown, details: unknown): ParsedHostEdit | null {
  const validated = validateFragments(input);
  if (!validated) return null;
  const patch = verifyHostPatch(validated.rawPath, details);
  if (!patch) return null;
  return { rawPath: validated.rawPath, fragments: validated.fragments, patch };
}

export function verifyEditChange(input: unknown, details: unknown): VerifiedEditChange | null {
  const host = parseHostEdit(input, details);
  if (!host) return null;
  if (!fragmentsMatchChanges(host.patch, host.fragments)) return null;
  return verifiedChange(host.patch);
}

function splitFileLines(text: string): string[] {
  const normalized = normalizeNewlines(text);
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "" && normalized.endsWith("\n")) lines.pop();
  return normalized === "" ? [] : lines;
}

// Replay model-requested edit fragments over a complete visible read.
// Non-matching or ambiguous fragments are rejected rather than guessed.
export function replayEditFragments(beforeText: string, input: unknown): string | null {
  if (!isPlainObject(input) || !Array.isArray(input.edits) || input.edits.length === 0) return null;
  let text = normalizeNewlines(beforeText);
  for (const edit of input.edits) {
    if (!isPlainObject(edit) || typeof edit.oldText !== "string" || typeof edit.newText !== "string") return null;
    if (edit.oldText.length === 0 || edit.oldText === edit.newText) return null;
    const oldText = normalizeNewlines(edit.oldText);
    const newText = normalizeNewlines(edit.newText);
    const first = text.indexOf(oldText);
    if (first < 0) return null;
    if (text.indexOf(oldText, first + 1) >= 0) return null;
    text = text.slice(0, first) + newText + text.slice(first + oldText.length);
  }
  return text;
}

// Check that every host hunk line matches the corresponding before/after line.
export function matchesEditHunks(before: string, after: string, hunks: readonly EditHunk[]): boolean {
  const beforeLines = normalizeNewlines(before).split("\n");
  const afterLines = normalizeNewlines(after).split("\n");
  for (const hunk of hunks) {
    for (const line of hunk.oldLines) {
      if (beforeLines[line.line - 1] !== line.text) return false;
    }
    for (const line of hunk.newLines) {
      if (afterLines[line.line - 1] !== line.text) return false;
    }
  }
  return true;
}

// Cross-check line-based host diffs with a replayed edit when fragments touch
// part of a line, which line-multiset fragment matching cannot verify alone.
export function verifyEditChangeWithPrior(
  input: unknown,
  details: unknown,
  beforeText: string,
): VerifiedEditChange | null {
  const host = parseHostEdit(input, details);
  if (!host) return null;
  const replayed = replayEditFragments(beforeText, input);
  if (replayed === null) return null;
  const beforeLines = splitFileLines(beforeText);
  const replayedLines = splitFileLines(replayed);
  const reconstructed: string[] = [];
  let cursor = 0;
  for (const hunk of host.patch.hunks) {
    for (const line of hunk.oldLines) {
      if (line.line < 1 || line.line > beforeLines.length) return null;
      if (beforeLines[line.line - 1] !== line.text) return null;
    }
    const prefixEnd = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
    if (prefixEnd < cursor || prefixEnd > beforeLines.length) return null;
    for (let index = cursor; index < prefixEnd; index += 1) reconstructed.push(beforeLines[index]);
    for (const line of hunk.newLines) reconstructed.push(line.text);
    cursor = prefixEnd + hunk.oldCount;
  }
  for (let index = cursor; index < beforeLines.length; index += 1) reconstructed.push(beforeLines[index]);
  if (reconstructed.length !== replayedLines.length) return null;
  for (let index = 0; index < reconstructed.length; index += 1) {
    if (reconstructed[index] !== replayedLines[index]) return null;
  }
  return {
    added: host.patch.added,
    removed: host.patch.removed,
    firstChangedLine: host.patch.firstChangedLine,
    hunks: host.patch.hunks,
  };
}

// Host patch cross-check without assuming edit fragments align to whole lines.
// Callers must separately confirm the actual edit fragments against a complete
// prior snapshot.
export function verifyEditPatch(input: unknown, details: unknown): VerifiedEditChange | null {
  if (!isPlainObject(input) || typeof input.path !== "string") return null;
  if (!Array.isArray(input.edits) || input.edits.length === 0) return null;
  const patch = verifyHostPatch(input.path, details);
  return patch ? verifiedChange(patch) : null;
}
