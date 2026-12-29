// Structural JS/TS helpers shared by E43/E44 (independent implementation).
// Callers pass source masked by scanJsSource (comments, strings and template
// literals blanked with offsets preserved), so structure can be scanned
// without treating examples as code.

import { scanJsSource } from "./js-source-scan.ts";

export interface JsFunctionRange {
  name: string;
  declarationStart: number;
  bodyStart: number;
  bodyEnd: number;
  parameters: string;
}

export interface TryConstruct {
  keywordIndex: number;
  tryStart: number;
  tryEnd: number;
  catchStart: number | null;
  catchEnd: number | null;
  finallyStart: number | null;
  finallyEnd: number | null;
}

export interface JsCallMatch {
  start: number;
  chain: string;
  parts: string[];
  openParen: number;
  closeParen: number;
  end: number;
  argsMasked: string;
  argsRaw: string;
  line: number;
}

const CALL_KEYWORDS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "function",
  "return",
  "throw",
  "typeof",
  "new",
  "await",
  "super",
  "import",
  "constructor",
  "else",
  "do",
  "try",
  "finally",
  "in",
  "of",
  "instanceof",
  "yield",
  "void",
  "delete",
  "class",
  "extends",
]);

function isWordChar(value: string | undefined): boolean {
  return value !== undefined && /[A-Za-z0-9_$]/.test(value);
}

function skipSpaces(code: string, index: number): number {
  let cursor = index;
  while (cursor < code.length && /\s/.test(code[cursor])) cursor += 1;
  return cursor;
}

export function maskedJsCode(text: string): string {
  return scanJsSource(text).code;
}

export function findMatchingDelimiter(
  code: string,
  openIndex: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 0;
  for (let index = openIndex; index < code.length; index += 1) {
    const char = code[index];
    if (char === openChar) depth += 1;
    else if (char === closeChar) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

export function lineNumberAt(code: string, offset: number): number {
  let line = 1;
  const end = Math.min(Math.max(offset, 0), code.length);
  for (let index = 0; index < end; index += 1) {
    if (code.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

function findArrowAfterReturnType(code: string, start: number): number {
  let paren = 0;
  let bracket = 0;
  let angle = 0;
  for (let index = start; index < code.length; index += 1) {
    const char = code[index];
    if (char === "(") paren += 1;
    else if (char === ")") paren = Math.max(0, paren - 1);
    else if (char === "[") bracket += 1;
    else if (char === "]") bracket = Math.max(0, bracket - 1);
    else if (char === "<") angle += 1;
    else if (char === ">") angle = Math.max(0, angle - 1);
    if (paren !== 0 || bracket !== 0 || angle !== 0) continue;
    if (char === "=" && code[index + 1] === ">") return index;
    if (char === ";" || char === "{") return -1;
  }
  return -1;
}

function findFunctionBodyAfterParams(
  code: string,
  closeParenIndex: number,
): { bodyStart: number; bodyEnd: number } | null {
  let cursor = skipSpaces(code, closeParenIndex + 1);
  if (code[cursor] === ":") {
    cursor += 1;
    let paren = 0;
    let bracket = 0;
    let angle = 0;
    let bodyStart = -1;
    while (cursor < code.length) {
      const char = code[cursor];
      if (char === "(") paren += 1;
      else if (char === ")") paren = Math.max(0, paren - 1);
      else if (char === "[") bracket += 1;
      else if (char === "]") bracket = Math.max(0, bracket - 1);
      else if (char === "<") angle += 1;
      else if (char === ">") angle = Math.max(0, angle - 1);
      if (paren === 0 && bracket === 0 && angle === 0) {
        if (char === "{") {
          const close = findMatchingDelimiter(code, cursor, "{", "}");
          if (close >= 0) {
            const after = skipSpaces(code, close + 1);
            if (code[after] === "{") {
              cursor = after;
              bodyStart = after;
              break;
            }
          }
          bodyStart = cursor;
          break;
        }
        if (char === ";" || char === "=") return null;
      }
      cursor += 1;
    }
    if (bodyStart < 0) return null;
    cursor = bodyStart;
  }
  cursor = skipSpaces(code, cursor);
  if (code[cursor] !== "{") return null;
  const close = findMatchingDelimiter(code, cursor, "{", "}");
  if (close < 0) return null;
  return { bodyStart: cursor, bodyEnd: close + 1 };
}

function pushFunctionRange(
  functions: JsFunctionRange[],
  code: string,
  name: string,
  declarationStart: number,
  openParenIndex: number,
  closeParenIndex: number,
): void {
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) return;
  const body = findFunctionBodyAfterParams(code, closeParenIndex);
  if (!body) return;
  functions.push({
    name,
    declarationStart,
    bodyStart: body.bodyStart,
    bodyEnd: body.bodyEnd,
    parameters: code.slice(openParenIndex + 1, closeParenIndex),
  });
}

export function extractJsFunctions(code: string): JsFunctionRange[] {
  const functions: JsFunctionRange[] = [];
  const namedFn = /(?:^|[^\w$.])((?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\()/g;
  for (let match = namedFn.exec(code); match; match = namedFn.exec(code)) {
    const declarationStart = match.index + match[0].length - match[1].length;
    const prefix = code.slice(0, declarationStart).trimEnd();
    if (prefix.length > 0 && !/[;{}]$/.test(prefix)) continue;
    const openParen = namedFn.lastIndex - 1;
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    if (closeParen < 0) continue;
    pushFunctionRange(functions, code, match[2], declarationStart, openParen, closeParen);
  }

  const assigned = /(?:^|[^\w$.])((?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*)/g;
  for (let match = assigned.exec(code); match; match = assigned.exec(code)) {
    const declarationStart = match.index + match[0].length - match[1].length;
    const name = match[2];
    let cursor = skipSpaces(code, assigned.lastIndex);
    if (code.startsWith("async", cursor) && !isWordChar(code[cursor + 5])) {
      cursor = skipSpaces(code, cursor + 5);
    }
    if (code.startsWith("function", cursor) && !isWordChar(code[cursor + 8])) {
      cursor = skipSpaces(code, cursor + 8);
      if (isWordChar(code[cursor])) {
        while (cursor < code.length && isWordChar(code[cursor])) cursor += 1;
        cursor = skipSpaces(code, cursor);
      }
      if (code[cursor] !== "(") continue;
      const closeParen = findMatchingDelimiter(code, cursor, "(", ")");
      if (closeParen < 0) continue;
      pushFunctionRange(functions, code, name, declarationStart, cursor, closeParen);
      continue;
    }
    if (code[cursor] === "(") {
      const openParen = cursor;
      const closeParen = findMatchingDelimiter(code, cursor, "(", ")");
      if (closeParen < 0) continue;
      const parameters = code.slice(openParen + 1, closeParen);
      let arrow = skipSpaces(code, closeParen + 1);
      if (code[arrow] === ":") {
        const found = findArrowAfterReturnType(code, arrow + 1);
        if (found < 0) continue;
        arrow = found;
      }
      if (!code.startsWith("=>", arrow)) continue;
      arrow = skipSpaces(code, arrow + 2);
      if (code[arrow] !== "{") continue;
      const closeBrace = findMatchingDelimiter(code, arrow, "{", "}");
      if (closeBrace < 0) continue;
      functions.push({ name, declarationStart, bodyStart: arrow, bodyEnd: closeBrace + 1, parameters });
      continue;
    }
    const parameter = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(code.slice(cursor, cursor + 65));
    if (!parameter) continue;
    let arrow = skipSpaces(code, cursor + parameter[0].length);
    if (!code.startsWith("=>", arrow)) continue;
    arrow = skipSpaces(code, arrow + 2);
    if (code[arrow] !== "{") continue;
    const closeBrace = findMatchingDelimiter(code, arrow, "{", "}");
    if (closeBrace < 0) continue;
    functions.push({
      name,
      declarationStart,
      bodyStart: arrow,
      bodyEnd: closeBrace + 1,
      parameters: parameter[0],
    });
  }

  const seen = new Set<string>();
  return functions
    .filter((range) => {
      const key = `${range.bodyStart}:${range.bodyEnd}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => left.bodyStart - right.bodyStart || right.bodyEnd - left.bodyEnd);
}

function maskRange(chars: string[], start: number, end: number): void {
  for (let index = Math.max(0, start); index < end && index < chars.length; index += 1) {
    if (chars[index] !== "\n" && chars[index] !== "\r") chars[index] = " ";
  }
}

export function ownFunctionCode(
  code: string,
  functions: readonly JsFunctionRange[],
  outer: JsFunctionRange,
): string {
  const chars = code.split("");
  for (const inner of functions) {
    if (inner === outer) continue;
    if (inner.bodyStart <= outer.bodyStart || inner.bodyEnd > outer.bodyEnd) continue;
    maskRange(chars, Math.max(inner.declarationStart, outer.bodyStart), inner.bodyEnd);
  }
  return chars.join("");
}

export function nearestFunction(
  functions: readonly JsFunctionRange[],
  index: number,
): JsFunctionRange | null {
  let best: JsFunctionRange | null = null;
  for (const range of functions) {
    if (index < range.bodyStart || index >= range.bodyEnd) continue;
    if (!best || range.bodyEnd - range.bodyStart < best.bodyEnd - best.bodyStart) best = range;
  }
  return best;
}

export function collectJsCalls(maskedCode: string, rawCode: string): JsCallMatch[] {
  const calls: JsCallMatch[] = [];
  const pattern = /([A-Za-z_$][A-Za-z0-9_$]*(?:\s*\.\s*[A-Za-z_$][A-Za-z0-9_$]*)*)\s*\(/g;
  for (let match = pattern.exec(maskedCode); match; match = pattern.exec(maskedCode)) {
    const start = match.index;
    const previous = start > 0 ? maskedCode[start - 1] : "";
    if (previous && /[\w$.]/.test(previous)) continue;
    const chain = match[1].replace(/\s+/g, "");
    const parts = chain.split(".");
    if (parts.length === 1 && CALL_KEYWORDS.has(parts[0])) continue;
    const openParen = match.index + match[0].length - 1;
    const closeParen = findMatchingDelimiter(maskedCode, openParen, "(", ")");
    if (closeParen < 0) continue;
    const after = skipSpaces(maskedCode, closeParen + 1);
    if (maskedCode[after] === "{") continue;
    const beforeText = maskedCode.slice(Math.max(0, start - 24), start);
    if (/\b(?:function|class)\s*$/.test(beforeText)) continue;
    if (/\bnew\s*$/.test(beforeText)) continue;
    calls.push({
      start,
      chain,
      parts,
      openParen,
      closeParen,
      end: closeParen + 1,
      argsMasked: maskedCode.slice(openParen + 1, closeParen),
      argsRaw: rawCode.slice(openParen + 1, closeParen),
      line: lineNumberAt(maskedCode, start),
    });
  }
  return calls;
}

export function parseTryConstructs(code: string, start: number, end: number): TryConstruct[] {
  const constructs: TryConstruct[] = [];
  const pattern = /\btry\b/g;
  pattern.lastIndex = start;
  for (let match = pattern.exec(code); match && match.index < end; match = pattern.exec(code)) {
    const keywordIndex = match.index;
    if (keywordIndex > 0 && /[\w$.]/.test(code[keywordIndex - 1])) continue;
    const tryStart = skipSpaces(code, keywordIndex + 3);
    if (code[tryStart] !== "{") continue;
    const tryClose = findMatchingDelimiter(code, tryStart, "{", "}");
    if (tryClose < 0 || tryClose + 1 > end) continue;
    let cursor = skipSpaces(code, tryClose + 1);
    let catchStart: number | null = null;
    let catchEnd: number | null = null;
    let finallyStart: number | null = null;
    let finallyEnd: number | null = null;
    if (code.startsWith("catch", cursor) && !isWordChar(code[cursor + 5])) {
      cursor = skipSpaces(code, cursor + 5);
      if (code[cursor] === "(") {
        const closeParam = findMatchingDelimiter(code, cursor, "(", ")");
        if (closeParam < 0) continue;
        cursor = skipSpaces(code, closeParam + 1);
      }
      if (code[cursor] !== "{") continue;
      const catchClose = findMatchingDelimiter(code, cursor, "{", "}");
      if (catchClose < 0 || catchClose + 1 > end) continue;
      catchStart = cursor;
      catchEnd = catchClose + 1;
      cursor = skipSpaces(code, catchClose + 1);
    }
    if (code.startsWith("finally", cursor) && !isWordChar(code[cursor + 7])) {
      cursor = skipSpaces(code, cursor + 7);
      if (code[cursor] !== "{") continue;
      const finallyClose = findMatchingDelimiter(code, cursor, "{", "}");
      if (finallyClose < 0 || finallyClose + 1 > end) continue;
      finallyStart = cursor;
      finallyEnd = finallyClose + 1;
    }
    if (catchStart === null && finallyStart === null) continue;
    constructs.push({
      keywordIndex,
      tryStart,
      tryEnd: tryClose + 1,
      catchStart,
      catchEnd,
      finallyStart,
      finallyEnd,
    });
  }
  return constructs;
}

export function enclosingBlockStart(code: string, index: number, lowerBound = 0): number {
  let depth = 0;
  for (let cursor = index - 1; cursor >= lowerBound; cursor -= 1) {
    if (code[cursor] === "}") depth += 1;
    else if (code[cursor] === "{") {
      if (depth === 0) return cursor;
      depth -= 1;
    }
  }
  return lowerBound;
}

export function precededByUnbracedControl(code: string, blockStart: number, index: number): boolean {
  let cursor = index - 1;
  while (cursor > blockStart && /\s/.test(code[cursor])) cursor -= 1;
  if (cursor <= blockStart) return false;
  const previous = code[cursor];
  if (previous === ";" || previous === "{" || previous === "}") return false;
  if (previous === ")") {
    let depth = 0;
    for (let scan = cursor; scan > blockStart; scan -= 1) {
      if (code[scan] === ")") depth += 1;
      else if (code[scan] === "(") {
        depth -= 1;
        if (depth === 0) {
          let before = scan - 1;
          while (before > blockStart && /\s/.test(code[before])) before -= 1;
          let wordStart = before;
          while (wordStart > blockStart && /[\w$]/.test(code[wordStart])) wordStart -= 1;
          const keyword = code.slice(wordStart + 1, before + 1);
          return keyword === "if" || keyword === "while" || keyword === "for" || keyword === "with";
        }
      }
    }
    return false;
  }
  let wordStart = cursor;
  while (wordStart > blockStart && /[\w$]/.test(code[wordStart])) wordStart -= 1;
  return code.slice(wordStart + 1, cursor + 1) === "else";
}
