import { scanJsSegments } from "./js-source-scan.ts";
import { lineNumberAt } from "./contract-source.ts";

// Pure SQL text helpers for E39. Source text is only ever previously observed
// file content; comment/string blanking preserves offsets and line numbers.

export interface SqlStatement {
  sql: string;
  line: number;
}

export function stripSqlComments(text: string): string {
  let output = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === "-" && next === "-") {
      while (index < text.length && text[index] !== "\n") {
        output += " ";
        index += 1;
      }
      continue;
    }
    if (char === "/" && next === "*") {
      output += "  ";
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) {
        output += text[index] === "\n" ? "\n" : " ";
        index += 1;
      }
      if (index < text.length) {
        output += "  ";
        index += 2;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      const quote = char;
      output += char;
      index += 1;
      while (index < text.length) {
        const current = text[index];
        output += current;
        index += 1;
        if (current === "\\") {
          if (index < text.length) {
            output += text[index];
            index += 1;
          }
          continue;
        }
        if (current === quote) {
          if (text[index] === quote) {
            output += text[index];
            index += 1;
            continue;
          }
          break;
        }
      }
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

export function blankSqlSingleQuotedStrings(text: string): string {
  let output = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char !== "'") {
      output += char;
      index += 1;
      continue;
    }
    output += " ";
    index += 1;
    while (index < text.length) {
      const current = text[index];
      if (current === "\\") {
        output += "  ";
        index += 2;
        continue;
      }
      if (current === "'") {
        output += " ";
        index += 1;
        if (text[index] === "'") {
          output += " ";
          index += 1;
          continue;
        }
        break;
      }
      output += current === "\n" ? "\n" : " ";
      index += 1;
    }
  }
  return output;
}

function splitStatementsWithLines(text: string, baseLine: number, alreadyStripped: boolean): SqlStatement[] {
  const source = alreadyStripped ? text : stripSqlComments(text);
  const statements: SqlStatement[] = [];
  let segmentStart = 0;
  let quote: string | null = null;
  for (let index = 0; index <= source.length; index += 1) {
    const char = index < source.length ? source[index] : ";";
    if (quote) {
      if (char === "\\") {
        index += 1;
        continue;
      }
      if (char === quote) {
        if (source[index + 1] === quote) {
          index += 1;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      continue;
    }
    if (char !== ";") continue;
    const raw = source.slice(segmentStart, index);
    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      const leading = raw.length - raw.trimStart().length;
      const lineOffset = countNewlines(source.slice(0, segmentStart + leading));
      statements.push({ sql: trimmed, line: baseLine + lineOffset });
    }
    segmentStart = index + 1;
  }
  return statements;
}

function countNewlines(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) count += 1;
  }
  return count;
}

function unescapeSqlJsString(body: string): string {
  return body
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\`/g, "`")
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

function sqlStatementsFromJs(text: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let cursor = 0;
  for (const segment of scanJsSegments(text)) {
    const start = cursor;
    cursor += segment.text.length;
    if (segment.kind !== "string" && segment.kind !== "template") continue;
    if (segment.kind === "template" && segment.text.includes("${")) continue;
    const quote = segment.text[0];
    if (quote !== "'" && quote !== '"' && quote !== "`") continue;
    if (segment.text.length < 2 || segment.text[segment.text.length - 1] !== quote) continue;
    let before = start - 1;
    while (before >= 0 && /\s/.test(text[before])) before -= 1;
    let after = cursor;
    while (after < text.length && /\s/.test(text[after])) after += 1;
    if (text[before] === "+" || text[after] === "+") continue;
    const body = unescapeSqlJsString(segment.text.slice(1, -1));
    if (!/\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b/i.test(body)) continue;
    const baseLine = lineNumberAt(text, start);
    statements.push(...splitStatementsWithLines(body, baseLine, true));
  }
  return statements;
}

export function extractSqlStatements(path: string, text: string): SqlStatement[] {
  if (/\.sql$/i.test(path)) return splitStatementsWithLines(text, 1, false);
  if (/\.[cm]?[jt]sx?$/i.test(path)) return sqlStatementsFromJs(text);
  return [];
}
