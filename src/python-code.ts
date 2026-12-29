import { normalizeDiagnosticText } from "./diagnostic-text.ts";

// Small lexical helpers for recognizing conventional Python declarations in
// visible file text. They preserve line structure and do not execute code.

export function normalizeSourceNewlines(text: string): string {
  return normalizeDiagnosticText(text) ?? "";
}

export function stripPythonCommentsAndDocstrings(text: string): string {
  const source = normalizeSourceNewlines(text);
  let out = "";
  let index = 0;
  let quote: '"' | "'" | null = null;
  while (index < source.length) {
    const ch = source[index];
    if (quote !== null) {
      if (ch === "\\") {
        out += ch;
        if (index + 1 < source.length) out += source[index + 1];
        index += 2;
        continue;
      }
      out += ch;
      if (ch === quote) quote = null;
      index += 1;
      continue;
    }
    if (ch === "#") {
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (source.startsWith('"""', index) || source.startsWith("'''", index)) {
      const delimiter = source.slice(index, index + 3);
      index += 3;
      while (index < source.length) {
        if (source[index] === "\\") {
          if (source[index + 1] === "\n") out += "\n";
          index += 2;
          continue;
        }
        if (source.startsWith(delimiter, index)) {
          index += 3;
          break;
        }
        if (source[index] === "\n") out += "\n";
        index += 1;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      index += 1;
      continue;
    }
    out += ch;
    index += 1;
  }
  return out;
}

export function neutralizePythonStrings(code: string): string {
  let out = "";
  let index = 0;
  while (index < code.length) {
    const ch = code[index];
    if (ch !== '"' && ch !== "'") {
      out += ch;
      index += 1;
      continue;
    }
    const quote = ch;
    out += '""';
    index += 1;
    while (index < code.length) {
      const inner = code[index];
      if (inner === "\\") {
        if (code[index + 1] === "\n") out += "\n";
        index += 2;
        continue;
      }
      if (inner === quote) {
        index += 1;
        break;
      }
      if (inner === "\n") out += "\n";
      index += 1;
    }
  }
  return out;
}

export function parenBalance(text: string): number {
  return (text.match(/\(/g) ?? []).length - (text.match(/\)/g) ?? []).length;
}

export function importClause(lines: string[], start: number, first: string): { clause: string; next: number } {
  let clause = first.trim();
  let index = start;
  let balance = parenBalance(clause);
  while (balance > 0 && index + 1 < lines.length) {
    index += 1;
    const part = lines[index].trim();
    clause += ` ${part}`;
    balance += parenBalance(part);
  }
  if (clause.startsWith("(") && clause.endsWith(")")) clause = clause.slice(1, -1);
  return { clause, next: index };
}

export function addImportedNames(
  clause: string,
  onName: (name: string, alias: string) => void,
): void {
  for (const raw of clause.split(",")) {
    const item = raw.trim();
    if (!item) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)(?:[ \t]+as[ \t]+([A-Za-z_][A-Za-z0-9_]*))?$/.exec(item);
    if (!match) continue;
    onName(match[1], match[2] ?? match[1]);
  }
}

export function collapseWhitespaceOutsideStrings(text: string): string {
  let out = "";
  let quote: '"' | "'" | null = null;
  let pendingSpace = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (quote !== null) {
      out += ch;
      if (ch === "\\") {
        if (index + 1 < text.length) {
          index += 1;
          out += text[index];
        }
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (pendingSpace && out.length > 0) out += " ";
      pendingSpace = false;
      quote = ch;
      out += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      pendingSpace = true;
      continue;
    }
    if (pendingSpace && out.length > 0) out += " ";
    pendingSpace = false;
    out += ch;
  }
  return out.trim();
}
