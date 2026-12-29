import { blankJsText, scanJsSegments, type JsSegmentKind } from "./js-source-scan.ts";

// Lexical helpers shared by the cross-file contract guards (E37-E39). All
// helpers are pure and work only on already-observed source text.

export interface JsRange {
  kind: JsSegmentKind;
  start: number;
  end: number;
}

export function jsSegmentRanges(text: string): JsRange[] {
  const ranges: JsRange[] = [];
  let cursor = 0;
  for (const segment of scanJsSegments(text)) {
    const start = cursor;
    cursor += segment.text.length;
    ranges.push({ kind: segment.kind, start, end: cursor });
  }
  return ranges;
}

export function blankJsComments(text: string): string {
  return scanJsSegments(text)
    .map((segment) =>
      segment.kind === "lineComment" || segment.kind === "blockComment" ? blankJsText(segment.text) : segment.text,
    )
    .join("");
}

export function blankJsNonCode(text: string): string {
  return scanJsSegments(text)
    .map((segment) => (segment.kind === "code" ? segment.text : blankJsText(segment.text)))
    .join("");
}

export function lineNumberAt(text: string, index: number): number {
  let line = 1;
  const end = Math.min(Math.max(index, 0), text.length);
  for (let cursor = 0; cursor < end; cursor += 1) {
    if (text.charCodeAt(cursor) === 10) line += 1;
  }
  return line;
}

export function balancedSlice(
  text: string,
  openIndex: number,
  open: string,
  close: string,
): { inner: string; endIndex: number } | null {
  if (text[openIndex] !== open) return null;
  const ranges = jsSegmentRanges(text);
  let rangeIndex = 0;
  let depth = 1;
  let cursor = openIndex + 1;
  while (cursor < text.length) {
    while (rangeIndex < ranges.length && ranges[rangeIndex].end <= cursor) rangeIndex += 1;
    const range = ranges[rangeIndex];
    if (range && range.kind !== "code" && range.start <= cursor && cursor < range.end) {
      cursor = range.end;
      continue;
    }
    const char = text[cursor];
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return { inner: text.slice(openIndex + 1, cursor), endIndex: cursor + 1 };
    }
    cursor += 1;
  }
  return null;
}

export function splitTopLevel(text: string, delimiter = ","): string[] {
  const masked = blankJsNonCode(text);
  const parts: string[] = [];
  let start = 0;
  let parens = 0;
  let braces = 0;
  let brackets = 0;
  for (let index = 0; index < masked.length; index += 1) {
    const char = masked[index];
    if (char === "(") parens += 1;
    else if (char === ")") parens = Math.max(0, parens - 1);
    else if (char === "{") braces += 1;
    else if (char === "}") braces = Math.max(0, braces - 1);
    else if (char === "[") brackets += 1;
    else if (char === "]") brackets = Math.max(0, brackets - 1);
    else if (char === delimiter && parens === 0 && braces === 0 && brackets === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

export interface ObjectLiteralSummary {
  keys: Set<string>;
  unknown: boolean;
}

export function parseObjectLiteralKeys(rawText: string): ObjectLiteralSummary | null {
  const text = rawText.trim();
  if (!text.startsWith("{") || !text.endsWith("}")) return null;
  const balanced = balancedSlice(text, 0, "{", "}");
  if (!balanced || balanced.endIndex !== text.length) return null;
  const keys = new Set<string>();
  let unknown = false;
  for (const part of splitTopLevel(balanced.inner, ",")) {
    if (part.length === 0) continue;
    if (part.startsWith("...")) {
      unknown = true;
      continue;
    }
    const masked = blankJsNonCode(part);
    let depth = 0;
    let colon = -1;
    for (let index = 0; index < masked.length; index += 1) {
      const char = masked[index];
      if (char === "(" || char === "{" || char === "[") depth += 1;
      else if (char === ")" || char === "}" || char === "]") depth = Math.max(0, depth - 1);
      else if (char === ":" && depth === 0) {
        colon = index;
        break;
      }
    }
    if (colon < 0) {
      if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(part)) keys.add(part);
      else unknown = true;
      continue;
    }
    const rawKey = part.slice(0, colon).trim();
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(rawKey)) {
      keys.add(rawKey);
      continue;
    }
    const quoted = /^(['"])([A-Za-z_$][A-Za-z0-9_$]*)\1$/.exec(rawKey);
    if (quoted) keys.add(quoted[2]);
    else unknown = true;
  }
  return { keys, unknown };
}

export function parseDestructuredKeys(rawBody: string): string[] {
  const keys: string[] = [];
  for (const part of splitTopLevel(rawBody, ",")) {
    if (part.length === 0 || part.startsWith("...")) continue;
    let namePart = part;
    const masked = blankJsNonCode(part);
    const eqIndex = masked.indexOf("=");
    if (eqIndex >= 0) namePart = namePart.slice(0, eqIndex);
    const partMasked = blankJsNonCode(namePart);
    const colonIndex = partMasked.indexOf(":");
    if (colonIndex >= 0) namePart = namePart.slice(0, colonIndex);
    const key = namePart.trim();
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) keys.push(key);
  }
  return keys;
}
