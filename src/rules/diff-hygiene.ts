import type { Candidate, VerifiedTurn } from "../types.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { verifyEditChange, type EditSideLine, type VerifiedEditChange } from "../edit-patch.ts";
import { scriptLineStartsInCode } from "../write-syntax.ts";
import { collectValidReadHistory, stripReadContinuationNote } from "../history-projection.ts";

// Upstream ID: universal / diff-hygiene (independent implementation).
// E02 reports line-localized added markers and outranks E01 on the same write.
export const E02_PRIORITY = 60;

const CONFLICT_MARKER = /^(?:<{7}|>{7})(?:\s|$)/;
const FOCUS_MARKER =
  /^[ \t]*(?:await[ \t]+)?(?:(?:describe|context|suite|it|test|specify)(?:\.\w+)*\.only(?:\.\w+)*[ \t]*[(`]|(?:fit|fdescribe|fcontext)\([ \t]*['"`])/;
const SCRIPT_EXTENSION = /\.(?:[cm]?[jt]sx?)$/i;
const TEST_DIRECTORY = /(?:^|\/)(?:tests?|__tests__|spec|specs|__specs__)\//i;
const EXISTING_HYGIENE_DIAGNOSTIC =
  /(?:merge conflict|conflict marker|focused test|test\.only|it\.only|describe\.only|only-mode|聚焦测试|冲突标记)/i;

type MarkerKind = "conflict" | "focus";

interface MarkerLine {
  kind: MarkerKind;
  line: number;
  text: string;
}

function firstTextBlock(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

function hasExistingHygieneDiagnostic(result: VerifiedTurn): boolean {
  return result.contentBlocks.slice(1).some(
    (block) => block.type === "text" && typeof block.text === "string" && EXISTING_HYGIENE_DIAGNOSTIC.test(block.text),
  );
}

function isScriptTestPath(path: string): boolean {
  if (!SCRIPT_EXTENSION.test(path)) return false;
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (TEST_DIRECTORY.test(path)) return true;
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(base) || /_test\.[cm]?[jt]sx?$/i.test(base);
}

function splitContentLines(text: string): string[] {
  const lines = text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  if (lines.length > 0 && lines[lines.length - 1] === "" && text.endsWith("\n")) lines.pop();
  return text === "" ? [] : lines;
}

function markersInLines(
  path: string,
  lines: Array<{ line: number; text: string }>,
  includeIndex?: (index: number) => boolean,
): MarkerLine[] {
  const states = scriptLineStartsInCode(path, lines.map((item) => item.text));
  const testFile = isScriptTestPath(path);
  const markers: MarkerLine[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (includeIndex && !includeIndex(index)) continue;
    if (states && states[index] === false) continue;
    const item = lines[index];
    if (CONFLICT_MARKER.test(item.text)) markers.push({ kind: "conflict", line: item.line, text: item.text });
    else if (testFile && FOCUS_MARKER.test(item.text)) markers.push({ kind: "focus", line: item.line, text: item.text });
  }
  return markers;
}

function markersInEditSide(
  path: string,
  hunks: Array<{ oldLines: EditSideLine[]; newLines: EditSideLine[] }>,
  side: "old" | "new",
): MarkerLine[] {
  const markers: MarkerLine[] = [];
  for (const hunk of hunks) {
    const lines = side === "old" ? hunk.oldLines : hunk.newLines;
    markers.push(...markersInLines(path, lines, (index) => lines[index].changed));
  }
  return markers;
}

function markersInWriteContent(path: string, content: string): MarkerLine[] {
  const lines = splitContentLines(content).map((text, index) => ({ line: index + 1, text }));
  return markersInLines(path, lines);
}

function selectNewMarkers(added: MarkerLine[], removed: MarkerLine[]): MarkerLine[] {
  const selected: MarkerLine[] = [];
  for (const kind of ["conflict", "focus"] as const) {
    const addedOfKind = added.filter((marker) => marker.kind === kind);
    const removedOfKind = removed.filter((marker) => marker.kind === kind);
    if (addedOfKind.length <= removedOfKind.length) continue;
    const counts = new Map<string, number>();
    for (const marker of removedOfKind) counts.set(marker.text, (counts.get(marker.text) ?? 0) + 1);
    for (const marker of addedOfKind) {
      const available = counts.get(marker.text) ?? 0;
      if (available > 0) {
        counts.set(marker.text, available - 1);
        continue;
      }
      selected.push(marker);
    }
  }
  return selected.sort((left, right) => left.line - right.line || left.kind.localeCompare(right.kind));
}

function latestCompletePriorText(result: VerifiedTurn, path: string): string | null {
  const reads = collectValidReadHistory(result).filter((read) => {
    if (read.path !== path || read.offset !== 1) return false;
    return stripReadContinuationNote(read.text) === read.text;
  });
  if (reads.length === 0) return null;
  return reads[reads.length - 1].text;
}

function editMarkers(path: string, change: VerifiedEditChange): MarkerLine[] {
  const added = markersInEditSide(path, change.hunks, "new");
  const removed = markersInEditSide(path, change.hunks, "old");
  return selectNewMarkers(added, removed);
}

function hasPriorPathUncertainty(result: VerifiedTurn, path: string): boolean {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  return records.some((record) => {
    if (record.toolName === "read") return record.targetPath === path;
    if (record.toolName !== "edit" && record.toolName !== "write") return false;
    if (record.isError !== false) return false;
    return record.targetPath === undefined || record.targetPath === path;
  });
}

function writeMarkers(result: VerifiedTurn, path: string, content: string): MarkerLine[] {
  const added = markersInWriteContent(path, content);
  if (added.length === 0) return [];
  const priorText = latestCompletePriorText(result, path);
  if (priorText !== null) return selectNewMarkers(added, markersInWriteContent(path, priorText));
  if (hasPriorPathUncertainty(result, path)) return [];
  return selectNewMarkers(added, []);
}

function buildHint(path: string, marker: MarkerLine): string {
  const label = marker.kind === "conflict" ? "合并冲突标记" : "聚焦测试标记";
  const advice = marker.kind === "conflict" ? "请确认是否仍有未解决的冲突。" : "请确认是否应保留仅部分用例的运行。";
  return `${SOURCE_LABEL} 本次操作在 ${path} 第 ${marker.line} 行新增${label}；${advice}`;
}

export function evaluateDiffHygiene(result: VerifiedTurn): Candidate | null {
  if (result.isError !== false) return null;
  if (result.toolName !== "edit" && result.toolName !== "write") return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return null;
  const first = firstTextBlock(result);
  if (!first) return null;

  let markers: MarkerLine[];
  if (result.toolName === "edit") {
    if (!Array.isArray(result.input.edits)) return null;
    if (first !== `Successfully replaced ${result.input.edits.length} block(s) in ${rawPath}.`) return null;
    if (hasExistingHygieneDiagnostic(result)) return null;
    const change = verifyEditChange(result.input, result.details);
    if (!change) return null;
    markers = editMarkers(path, change);
  } else {
    if (typeof result.input.content !== "string") return null;
    if (first !== `Successfully wrote to ${rawPath}`) return null;
    if (hasExistingHygieneDiagnostic(result)) return null;
    markers = writeMarkers(result, path, result.input.content);
  }
  if (markers.length === 0) return null;
  const marker = markers[0];
  const hint = buildHint(path, marker);
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "E02",
    upstreamId: "diff-hygiene",
    priority: E02_PRIORITY,
    factKey: `E02:diff-hygiene:${JSON.stringify([path, marker.kind, marker.line])}`,
    hint,
  };
}
