// Lightweight JS/TS lexical state scanner shared by write completeness and
// line-localized marker checks. Ambiguous syntax is flagged, never guessed.

export type DelimiterChar = "{" | "(" | "[";

export interface UnclosedStructure {
  kind: "delimiter" | "string" | "comment";
  delimiter?: DelimiterChar;
  line: number;
}

export interface ScanResult {
  unclosed: UnclosedStructure | null;
  ambiguous: boolean;
}

interface JsScanResult extends ScanResult {
  lineStartsInCode: boolean[];
}

interface StackFrame {
  kind: "delimiter" | "templateExpr";
  char?: DelimiterChar;
  line: number;
}

interface ModeFrame {
  kind: "code" | "template";
  line: number;
}


interface JsState {
  content: string;
  index: number;
  line: number;
  ambiguous: boolean;
  lineStartsInCode: boolean[];
  stack: StackFrame[];
  modes: ModeFrame[];
  inBlockComment: boolean;
  blockCommentLine: number;
  regexAllowed: boolean;
  unclosedStringLine: number | null;
}


export const JS_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"]);
const REGEX_PREFIX_KEYWORDS = new Set([
  "return",
  "case",
  "throw",
  "typeof",
  "instanceof",
  "in",
  "of",
  "delete",
  "void",
  "new",
  "yield",
  "await",
  "else",
  "do",
]);
const REGEX_ALLOWED_PUNCTUATION = new Set([
  "(",
  ",",
  ";",
  ":",
  "?",
  "=",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "!",
  "&",
  "|",
  "~",
  "^",
  "[",
  "{",
]);



function createJsState(content: string): JsState {
  return {
    content,
    index: 0,
    line: 1,
    ambiguous: false,
    lineStartsInCode: [true],
    stack: [],
    modes: [{ kind: "code", line: 1 }],
    inBlockComment: false,
    blockCommentLine: 0,
    regexAllowed: true,
    unclosedStringLine: null,
  };
}

function currentMode(state: JsState): ModeFrame {
  return state.modes[state.modes.length - 1];
}

function startsInCode(state: JsState): boolean {
  return !state.inBlockComment && currentMode(state).kind === "code";
}

function noteJsNewline(state: JsState): void {
  state.line += 1;
  state.lineStartsInCode.push(startsInCode(state));
  state.index += 1;
}

function scanBlockComment(state: JsState): void {
  const content = state.content;
  if (state.index >= content.length) return;
  if (content[state.index] === "\n") {
    noteJsNewline(state);
    return;
  }
  if (content.startsWith("*/", state.index)) {
    state.inBlockComment = false;
    state.index += 2;
    return;
  }
  state.index += 1;
}

function scanTemplateChunk(state: JsState): void {
  const content = state.content;
  const ch = content[state.index];
  if (ch === "\\") {
    state.index += 1;
    if (state.index < content.length && content[state.index] === "\n") noteJsNewline(state);
    else state.index += 1;
    return;
  }
  if (ch === "`") {
    state.modes.pop();
    state.index += 1;
    state.regexAllowed = false;
    return;
  }
  if (ch === "$" && content[state.index + 1] === "{") {
    state.stack.push({ kind: "templateExpr", line: state.line });
    state.modes.push({ kind: "code", line: state.line });
    state.index += 2;
    state.regexAllowed = true;
    return;
  }
  if (ch === "\n") {
    noteJsNewline(state);
    return;
  }
  state.index += 1;
}

function scanQuotedString(state: JsState, quote: string): void {
  const content = state.content;
  const startLine = state.line;
  state.index += 1;
  let closed = false;
  let multiline = false;
  while (state.index < content.length) {
    const ch = content[state.index];
    if (ch === "\\") {
      state.index += 1;
      if (state.index < content.length && content[state.index] === "\n") noteJsNewline(state);
      else state.index += 1;
      continue;
    }
    if (ch === quote) {
      state.index += 1;
      closed = true;
      break;
    }
    if (ch === "\n") {
      state.ambiguous = true;
      multiline = true;
      noteJsNewline(state);
      break;
    }
    state.index += 1;
  }
  if (!closed && !multiline && state.index >= content.length) state.unclosedStringLine = startLine;
  state.regexAllowed = false;
}

function scanRegexLiteral(state: JsState): void {
  const content = state.content;
  let inClass = false;
  let closed = false;
  let newline = false;
  state.index += 1;
  while (state.index < content.length) {
    const ch = content[state.index];
    if (ch === "\\") {
      state.index += 2;
      continue;
    }
    if (ch === "\n") {
      state.ambiguous = true;
      newline = true;
      noteJsNewline(state);
      break;
    }
    if (ch === "[") inClass = true;
    else if (ch === "]") inClass = false;
    else if (ch === "/" && !inClass) {
      state.index += 1;
      while (state.index < content.length && /[A-Za-z]/.test(content[state.index])) state.index += 1;
      closed = true;
      break;
    }
    state.index += 1;
  }
  if (!closed && !newline && state.index >= content.length) state.ambiguous = true;
  state.regexAllowed = false;
}

function pushDelimiter(state: JsState, char: DelimiterChar): void {
  state.stack.push({ kind: "delimiter", char, line: state.line });
  state.index += 1;
  state.regexAllowed = true;
}

function popDelimiter(state: JsState, char: string): void {
  const top = state.stack[state.stack.length - 1];
  if (char === "}" && top?.kind === "templateExpr") {
    state.stack.pop();
    state.modes.pop();
    state.index += 1;
    return;
  }
  const expected: Record<string, DelimiterChar> = { "}": "{", ")": "(", "]": "[" };
  if (!top || top.kind !== "delimiter" || top.char !== expected[char]) {
    state.ambiguous = true;
    state.index += 1;
    return;
  }
  state.stack.pop();
  state.index += 1;
  state.regexAllowed = false;
}

function scanJsIdentifierOrNumber(state: JsState): void {
  const content = state.content;
  const start = state.index;
  const isIdentifierStart = /[A-Za-z_$]/.test(content[state.index]);
  if (isIdentifierStart) {
    while (state.index < content.length && /[A-Za-z0-9_$]/.test(content[state.index])) state.index += 1;
    const word = content.slice(start, state.index);
    state.regexAllowed = REGEX_PREFIX_KEYWORDS.has(word);
    return;
  }
  while (state.index < content.length && /[0-9A-Za-z_.]/.test(content[state.index])) state.index += 1;
  state.regexAllowed = false;
}

function scanCodeToken(state: JsState): void {
  const content = state.content;
  if (state.index >= content.length) return;
  const ch = content[state.index];
  if (ch === "\n") {
    noteJsNewline(state);
    return;
  }
  if (ch === " " || ch === "\t" || ch === "\r") {
    state.index += 1;
    return;
  }
  if (ch === "/" && content[state.index + 1] === "/") {
    state.index += 2;
    while (state.index < content.length && content[state.index] !== "\n") state.index += 1;
    return;
  }
  if (ch === "/" && content[state.index + 1] === "*") {
    state.inBlockComment = true;
    state.blockCommentLine = state.line;
    state.index += 2;
    return;
  }
  if (ch === '"' || ch === "'") {
    scanQuotedString(state, ch);
    return;
  }
  if (ch === "`") {
    state.modes.push({ kind: "template", line: state.line });
    state.index += 1;
    return;
  }
  if (ch === "/") {
    const precededByTagOpen = state.index > 0 && content[state.index - 1] === "<";
    if (state.regexAllowed && !precededByTagOpen) scanRegexLiteral(state);
    else {
      state.index += 1;
      state.regexAllowed = !precededByTagOpen;
    }
    return;
  }
  if (ch === "{" || ch === "(" || ch === "[") {
    pushDelimiter(state, ch);
    return;
  }
  if (ch === "}" || ch === ")" || ch === "]") {
    popDelimiter(state, ch);
    return;
  }
  if (/[A-Za-z_$0-9]/.test(ch)) {
    scanJsIdentifierOrNumber(state);
    return;
  }
  if ((ch === "+" || ch === "-") && content[state.index + 1] === ch) {
    state.index += 2;
    state.regexAllowed = false;
    return;
  }
  state.index += 1;
  state.regexAllowed = ch === "." ? false : REGEX_ALLOWED_PUNCTUATION.has(ch);
}

function finalizeJsScan(state: JsState): JsScanResult {
  let unclosed: UnclosedStructure | null = null;
  if (state.inBlockComment) {
    unclosed = { kind: "comment", line: state.blockCommentLine };
  } else if (currentMode(state).kind === "template") {
    unclosed = { kind: "string", line: currentMode(state).line };
  } else if (state.unclosedStringLine !== null) {
    unclosed = { kind: "string", line: state.unclosedStringLine };
  } else if (state.stack.length > 0) {
    const top = state.stack[state.stack.length - 1];
    if (top.kind === "templateExpr") unclosed = { kind: "delimiter", delimiter: "{", line: top.line };
    else unclosed = { kind: "delimiter", delimiter: top.char ?? "{", line: top.line };
  }
  return { unclosed, ambiguous: state.ambiguous, lineStartsInCode: state.lineStartsInCode };
}

export function scanJs(content: string): JsScanResult {
  const state = createJsState(content);
  while (state.index < state.content.length) {
    if (state.inBlockComment) scanBlockComment(state);
    else if (currentMode(state).kind === "template") scanTemplateChunk(state);
    else scanCodeToken(state);
  }
  return finalizeJsScan(state);
}
