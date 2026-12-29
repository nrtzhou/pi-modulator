import type { Candidate, ContentBlock, VerifiedTurn } from "../types.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { collectValidReadHistory } from "../history-projection.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { firstTextBlock } from "../host-result.ts";

// Upstream ID: universal / edit-mismatch (independent implementation).
const NOT_FOUND_PATTERN = /^Could not find (?:(?:the )?exact text|edits\[(\d+)\]|(?:the )?text) in (.+?)\.(?:\s|$)/;
const EXISTING_LINE_CLUE = /\bline\s+\d+\b|:\d+(?::|\b)|第\s*\d+\s*行|current excerpt/i;

function hasExistingEditClue(blocks: ContentBlock[]): boolean {
  return blocks.some((block) => block.type === "text" && typeof block.text === "string" && EXISTING_LINE_CLUE.test(block.text));
}

function extractFailedOldText(input: unknown, failureIndex: number | null): string | null {
  if (!isPlainObject(input) || !Array.isArray(input.edits) || input.edits.length === 0) return null;
  const edits = input.edits;
  let selected: unknown;
  if (failureIndex !== null) {
    if (failureIndex < 0 || failureIndex >= edits.length) return null;
    selected = edits[failureIndex];
  } else if (edits.length === 1) {
    selected = edits[0];
  } else {
    return null;
  }
  if (!isPlainObject(selected) || typeof selected.oldText !== "string" || typeof selected.newText !== "string") return null;
  return selected.oldText.length > 0 ? selected.oldText : null;
}

function normalizeLines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim());
}

function locateLines(text: string, oldText: string, offset: number): number | "multiple" | null {
  const haystack = normalizeLines(text).join("\n");
  const needle = normalizeLines(oldText).join("\n");
  if (needle.length === 0) return null;
  const first = haystack.indexOf(needle);
  if (first < 0) return null;
  if (haystack.indexOf(needle, first + 1) >= 0) return "multiple";
  let lineBreaks = 0;
  for (let index = 0; index < first; index += 1) {
    if (haystack[index] === "\n") lineBreaks += 1;
  }
  return offset + lineBreaks;
}

export function evaluateEditMismatch(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "edit" || result.isError !== true) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const path = normalizeSafeRelativePath(result.input.path);
  if (!path) return null;
  const firstText = firstTextBlock(result.contentBlocks);
  if (firstText === null) return null;
  if (hasExistingEditClue(result.contentBlocks)) return null;
  const text = firstText.trim();
  if (/^Found \d+ occurrences? /.test(text)) return null;
  const match = NOT_FOUND_PATTERN.exec(text);
  if (!match) return null;
  const reportedPath = normalizeSafeRelativePath(match[2]);
  if (reportedPath !== path) return null;
  const failureIndex = match[1] !== undefined ? Number(match[1]) : null;
  const oldText = extractFailedOldText(result.input, failureIndex);
  if (!oldText) return null;

  const lines = new Set<number>();
  for (const read of collectValidReadHistory(result)) {
    if (read.path !== path) continue;
    const located = locateLines(read.text, oldText, read.offset);
    if (located === "multiple") return null;
    if (located === null) continue;
    lines.add(located);
  }
  if (lines.size !== 1) return null;
  const line = [...lines][0];
  const hint = `${SOURCE_LABEL} 此前读取的 ${path} 中，该目标曾位于第 ${line} 行（未重新检查当前文件）。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "R01",
    upstreamId: "edit-mismatch",
    priority: 60,
    factKey: `R01:edit-mismatch:${JSON.stringify([path, line])}`,
    hint,
  };
}
