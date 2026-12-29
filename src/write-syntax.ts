// Lexical completeness analysis for complete `write` inputs. Only clear
// delimiter/string/comment structures in well-understood source languages are
// reported; ambiguous or unrecognized syntax stays silent.

import {
  JS_EXTENSIONS,
  scanJs,
  type DelimiterChar,
  type ScanResult,
  type UnclosedStructure,
} from "./script-lexer.ts";

export type { DelimiterChar, UnclosedStructure } from "./script-lexer.ts";

function extensionOf(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? "" : path.slice(dot).toLowerCase();
}

interface SimpleScanState {
  stack: Array<{ char: DelimiterChar; line: number }>;
  unclosedStringLine: number | null;
  ambiguous: boolean;
}

function createSimpleScanState(): SimpleScanState {
  return { stack: [], unclosedStringLine: null, ambiguous: false };
}

function finalizeSimpleScan(state: SimpleScanState): ScanResult {
  let unclosed: UnclosedStructure | null = null;
  if (state.unclosedStringLine !== null) unclosed = { kind: "string", line: state.unclosedStringLine };
  else if (state.stack.length > 0) {
    const top = state.stack[state.stack.length - 1];
    unclosed = { kind: "delimiter", delimiter: top.char, line: top.line };
  }
  return { unclosed, ambiguous: state.ambiguous };
}

function popSimpleDelimiter(state: SimpleScanState, char: string, line: number): void {
  const expected: Record<string, DelimiterChar> = { "}": "{", ")": "(", "]": "[" };
  const top = state.stack[state.stack.length - 1];
  if (!top || top.char !== expected[char]) {
    state.ambiguous = true;
    return;
  }
  state.stack.pop();
}

function scanJson(content: string): ScanResult {
  const state = createSimpleScanState();
  let line = 1;
  let index = 0;
  while (index < content.length) {
    const ch = content[index];
    if (ch === "\n") {
      line += 1;
      index += 1;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      index += 1;
      continue;
    }
    if (ch === '"') {
      const startLine = line;
      index += 1;
      let closed = false;
      let multiline = false;
      while (index < content.length) {
        const inner = content[index];
        if (inner === "\\") {
          if (content[index + 1] === "\n") {
            line += 1;
            multiline = true;
          }
          index += 2;
          continue;
        }
        if (inner === '"') {
          index += 1;
          closed = true;
          break;
        }
        if (inner === "\n") {
          state.ambiguous = true;
          multiline = true;
          line += 1;
          index += 1;
          break;
        }
        index += 1;
      }
      if (!closed && !multiline && index >= content.length) state.unclosedStringLine = startLine;
      continue;
    }
    if (ch === "'" || ch === "`") {
      state.ambiguous = true;
      index += 1;
      continue;
    }
    if (ch === "/" && (content[index + 1] === "/" || content[index + 1] === "*")) {
      state.ambiguous = true;
    }
    if (ch === "{" || ch === "(" || ch === "[") {
      state.stack.push({ char: ch, line });
      index += 1;
      continue;
    }
    if (ch === "}" || ch === ")" || ch === "]") {
      popSimpleDelimiter(state, ch, line);
      index += 1;
      continue;
    }
    index += 1;
  }
  return finalizeSimpleScan(state);
}

function scanGo(content: string): ScanResult {
  const state = createSimpleScanState();
  let line = 1;
  let index = 0;
  while (index < content.length) {
    const ch = content[index];
    if (ch === "\n") {
      line += 1;
      index += 1;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      index += 1;
      continue;
    }
    if (ch === "/" && content[index + 1] === "/") {
      index += 2;
      while (index < content.length && content[index] !== "\n") index += 1;
      continue;
    }
    if (ch === "/" && content[index + 1] === "*") {
      const commentLine = line;
      index += 2;
      let closed = false;
      while (index < content.length) {
        if (content[index] === "\n") line += 1;
        if (content.startsWith("*/", index)) {
          index += 2;
          closed = true;
          break;
        }
        index += 1;
      }
      if (!closed) return { unclosed: { kind: "comment", line: commentLine }, ambiguous: state.ambiguous };
      continue;
    }
    if (ch === '"' || ch === "'") {
      const startLine = line;
      index += 1;
      let closed = false;
      let multiline = false;
      while (index < content.length) {
        const inner = content[index];
        if (inner === "\\") {
          if (content[index + 1] === "\n") line += 1;
          index += 2;
          continue;
        }
        if (inner === ch) {
          index += 1;
          closed = true;
          break;
        }
        if (inner === "\n") {
          state.ambiguous = true;
          multiline = true;
          line += 1;
          index += 1;
          break;
        }
        index += 1;
      }
      if (!closed && !multiline && index >= content.length) state.unclosedStringLine = startLine;
      continue;
    }
    if (ch === "`") {
      const startLine = line;
      index += 1;
      let closed = false;
      while (index < content.length) {
        if (content[index] === "`") {
          index += 1;
          closed = true;
          break;
        }
        if (content[index] === "\n") line += 1;
        index += 1;
      }
      if (!closed) state.unclosedStringLine = startLine;
      continue;
    }
    if (ch === "{" || ch === "(" || ch === "[") {
      state.stack.push({ char: ch, line });
      index += 1;
      continue;
    }
    if (ch === "}" || ch === ")" || ch === "]") {
      popSimpleDelimiter(state, ch, line);
      index += 1;
      continue;
    }
    index += 1;
  }
  return finalizeSimpleScan(state);
}

function scanPythonQuoted(content: string, startIndex: number, line: number): {
  nextIndex: number;
  nextLine: number;
  unclosedLine: number | null;
  multiline: boolean;
} {
  const quote = content[startIndex];
  const triple = content.startsWith(quote.repeat(3), startIndex);
  const delimiter = triple ? quote.repeat(3) : quote;
  let index = startIndex + delimiter.length;
  let currentLine = line;
  let multiline = false;
  while (index < content.length) {
    const ch = content[index];
    if (ch === "\\") {
      if (content[index + 1] === "\n") currentLine += 1;
      index += 2;
      continue;
    }
    if (content.startsWith(delimiter, index)) {
      return { nextIndex: index + delimiter.length, nextLine: currentLine, unclosedLine: null, multiline: false };
    }
    if (ch === "\n") {
      if (!triple) {
        return { nextIndex: index + 1, nextLine: currentLine + 1, unclosedLine: null, multiline: true };
      }
      currentLine += 1;
    }
    index += 1;
  }
  return { nextIndex: index, nextLine: currentLine, unclosedLine: line, multiline };
}

function scanPython(content: string): ScanResult {
  const state = createSimpleScanState();
  let line = 1;
  let index = 0;
  while (index < content.length) {
    const ch = content[index];
    if (ch === "\n") {
      line += 1;
      index += 1;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      index += 1;
      continue;
    }
    if (ch === "#") {
      while (index < content.length && content[index] !== "\n") index += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const scanned = scanPythonQuoted(content, index, line);
      index = scanned.nextIndex;
      line = scanned.nextLine;
      if (scanned.multiline) state.ambiguous = true;
      if (scanned.unclosedLine !== null) state.unclosedStringLine = scanned.unclosedLine;
      continue;
    }
    if (ch === "{" || ch === "(" || ch === "[") {
      state.stack.push({ char: ch, line });
      index += 1;
      continue;
    }
    if (ch === "}" || ch === ")" || ch === "]") {
      popSimpleDelimiter(state, ch, line);
      index += 1;
      continue;
    }
    index += 1;
  }
  return finalizeSimpleScan(state);
}

export function analyzeUnclosedStructure(path: string, content: string): UnclosedStructure | null {
  const ext = extensionOf(path);
  let scan: ScanResult;
  if (JS_EXTENSIONS.has(ext)) scan = scanJs(content);
  else if (ext === ".json") scan = scanJson(content);
  else if (ext === ".go") scan = scanGo(content);
  else if (ext === ".py") scan = scanPython(content);
  else return null;
  return scan.ambiguous ? null : scan.unclosed;
}

// Line-start code state for JS/TS snippets, used to ignore marker text inside
// block comments or multiline template strings. Non-script paths return null.
export function scriptLineStartsInCode(path: string, lines: readonly string[]): boolean[] | null {
  const ext = extensionOf(path);
  if (!JS_EXTENSIONS.has(ext)) return null;
  const scan = scanJs(lines.join("\n"));
  return lines.map((_, index) => scan.lineStartsInCode[index] ?? true);
}
