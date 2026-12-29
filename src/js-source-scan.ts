// Lightweight JavaScript/TypeScript lexical segmentation shared by edit-time
// stack checks. Comments, strings and template literals are kept separate so
// rules can ignore examples while preserving line structure in code views.

export type JsSegmentKind = "code" | "lineComment" | "blockComment" | "string" | "template";

export interface JsSegment {
  kind: JsSegmentKind;
  text: string;
}

export interface JsSourceScan {
  code: string;
  importCode: string;
  lineComments: string[];
}

function scanQuoted(text: string, start: number, quote: string): number {
  let index = start + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      const next = text[index + 1];
      if (next === undefined || next === "\n" || next === "\r") return -1;
      index += 2;
      continue;
    }
    if (char === quote) return index + 1;
    if (char === "\n" || char === "\r") return -1;
    index += 1;
  }
  return -1;
}

function scanTemplate(text: string, start: number): number {
  let index = start + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === "`") return index + 1;
    index += 1;
  }
  return -1;
}

export function blankJsText(text: string): string {
  return text.replace(/[^\r\n]/g, " ");
}

export function scanJsSegments(text: string): JsSegment[] {
  const segments: JsSegment[] = [];
  let codeStart = 0;
  let index = 0;
  const pushCode = (end: number): void => {
    if (end > codeStart) segments.push({ kind: "code", text: text.slice(codeStart, end) });
  };
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === "/" && next === "/") {
      pushCode(index);
      let end = text.indexOf("\n", index + 2);
      if (end < 0) end = text.length;
      segments.push({ kind: "lineComment", text: text.slice(index, end) });
      index = end;
      codeStart = index;
      continue;
    }
    if (char === "/" && next === "*") {
      pushCode(index);
      const closing = text.indexOf("*/", index + 2);
      const end = closing < 0 ? text.length : closing + 2;
      segments.push({ kind: "blockComment", text: text.slice(index, end) });
      index = end;
      codeStart = index;
      continue;
    }
    if (char === '"' || char === "'") {
      const end = scanQuoted(text, index, char);
      if (end > 0) {
        pushCode(index);
        segments.push({ kind: "string", text: text.slice(index, end) });
        index = end;
        codeStart = index;
        continue;
      }
    }
    if (char === "`") {
      const end = scanTemplate(text, index);
      if (end > 0) {
        pushCode(index);
        segments.push({ kind: "template", text: text.slice(index, end) });
        index = end;
        codeStart = index;
        continue;
      }
    }
    index += 1;
  }
  pushCode(text.length);
  return segments;
}

export function scanJsSource(text: string): JsSourceScan {
  let code = "";
  let importCode = "";
  const lineComments: string[] = [];
  for (const segment of scanJsSegments(text)) {
    if (segment.kind === "code") {
      code += segment.text;
      importCode += segment.text;
    } else if (segment.kind === "lineComment") {
      lineComments.push(segment.text);
      const blank = blankJsText(segment.text);
      code += blank;
      importCode += blank;
    } else if (segment.kind === "string") {
      code += blankJsText(segment.text);
      importCode += segment.text;
    } else {
      const blank = blankJsText(segment.text);
      code += blank;
      importCode += blank;
    }
  }
  return { code, importCode, lineComments };
}

const DIRECT_NAMED_IMPORT = /^[ \t]*import\s+(?:[\w$]+\s*,\s*)?\{([^{};]{1,2048})\}\s*from\s*["']([^"'\s]+)["']/gm;

export function namedImportsFrom(scan: JsSourceScan, moduleName: string): Set<string> {
  const names = new Set<string>();
  for (const match of scan.importCode.matchAll(DIRECT_NAMED_IMPORT)) {
    if (match[2] !== moduleName) continue;
    for (const part of match[1].split(",")) {
      const binding = part.trim();
      if (/^[\w$]+$/.test(binding)) names.add(binding);
    }
  }
  return names;
}

export function findMatchingDelimiter(text: string, openIndex: number, openChar: string, closeChar: string): number {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (char === openChar) depth += 1;
    else if (char === closeChar) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

export function lineNumberAt(text: string, index: number): number {
  let line = 1;
  const end = Math.min(Math.max(index, 0), text.length);
  for (let cursor = 0; cursor < end; cursor += 1) {
    if (text.charCodeAt(cursor) === 10) line += 1;
  }
  return line;
}

export function skipSpaces(text: string, index: number): number {
  let cursor = index;
  while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;
  return cursor;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
