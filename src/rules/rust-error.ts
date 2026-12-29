import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { collectSeenFiles } from "../esm-import-evidence.ts";
import {
  STACK_EDIT_PRIORITY,
  isScopedStackPath,
  nearestSeenOwner,
  verifyStackEdit,
} from "../stack-edit-evidence.ts";

// Upstream ID: rust / rust-error (independent implementation).
export const E09_RULE_ID = "E09";
export const E09_UPSTREAM_ID = "rust-error";
export const E09_PRIORITY = STACK_EDIT_PRIORITY;

const RUST_PATH = /\.rs$/i;
const CARGO_PACKAGE = /^\s*\[package\]/m;
const RAW_STRING_START = /(?:br|rb|r)(#*)"/y;
const CHAR_LITERAL = /'(?:\\.|[^'\\\n])'/y;
const RESULT_RETURN = /->\s*(?:[\w:]+::)?Result\s*</;
const ITEM_PATTERN = /#\s*\[\s*(?:cfg\s*\(\s*test\s*\)|(?:\w+::)*test)\s*\][^{;]*[;{]|\bfn\b[^{;]*[;{]/g;
const PANIC_SITE = /\.\s*(?:unwrap|expect)\s*\(|\bpanic!\s*\(/g;

function scanPlainString(text: string, start: number): number | null {
  let index = start + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === '"') return index + 1;
    index += 1;
  }
  return null;
}

function scanRawString(text: string, start: number): number | null | undefined {
  RAW_STRING_START.lastIndex = start;
  const match = RAW_STRING_START.exec(text);
  if (!match) return undefined;
  const closing = `"${match[1]}`;
  const closingIndex = text.indexOf(closing, RAW_STRING_START.lastIndex);
  if (closingIndex < 0) return null;
  return closingIndex + closing.length;
}

function scanNestedBlockComment(text: string, start: number): number | null {
  let depth = 1;
  let index = start + 2;
  while (index < text.length && depth > 0) {
    if (text[index] === "/" && text[index + 1] === "*") {
      depth += 1;
      index += 2;
    } else if (text[index] === "*" && text[index + 1] === "/") {
      depth -= 1;
      index += 2;
    } else {
      index += 1;
    }
  }
  return depth === 0 ? index : null;
}

function stripRustNonCode(text: string): string | null {
  let code = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === "/" && next === "/") {
      index += 2;
      while (index < text.length && text[index] !== "\n") index += 1;
      code += " ";
      continue;
    }
    if (char === "/" && next === "*") {
      const end = scanNestedBlockComment(text, index);
      if (end === null) return null;
      index = end;
      code += " ";
      continue;
    }
    if (char === "r" || char === "b") {
      const rawEnd = scanRawString(text, index);
      if (rawEnd === null) return null;
      if (rawEnd !== undefined) {
        index = rawEnd;
        code += " ";
        continue;
      }
    }
    if (char === '"') {
      const end = scanPlainString(text, index);
      if (end === null) return null;
      index = end;
      code += " ";
      continue;
    }
    if (char === "'") {
      CHAR_LITERAL.lastIndex = index;
      if (CHAR_LITERAL.exec(text)) {
        index = CHAR_LITERAL.lastIndex;
        code += " ";
        continue;
      }
    }
    code += char;
    index += 1;
  }
  return code;
}

function findBlockEnd(code: string, openIndex: number): number {
  let depth = 1;
  for (let index = openIndex + 1; index < code.length; index += 1) {
    if (code[index] === "{") depth += 1;
    else if (code[index] === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

function countRustRisks(text: string): number | null {
  const code = stripRustNonCode(text);
  if (code === null) return null;
  const items = new RegExp(ITEM_PATTERN.source, "g");
  let count = 0;
  for (;;) {
    const match = items.exec(code);
    if (!match) break;
    const item = match[0];
    if (item.endsWith(";")) continue;
    const openIndex = match.index + item.length - 1;
    const end = findBlockEnd(code, openIndex);
    if (end < 0) return null;
    if (!item.startsWith("#") && RESULT_RETURN.test(item)) {
      const body = code.slice(openIndex + 1, end - 1);
      count += [...body.matchAll(PANIC_SITE)].length;
    }
    items.lastIndex = end;
  }
  return count;
}

function hasCargoPackage(result: VerifiedTurn, path: string): boolean {
  const owner = nearestSeenOwner(collectSeenFiles(result), path, ["Cargo.toml"]);
  if (!owner || !owner.file.complete) return false;
  if (!owner.relative.startsWith("src/")) return false;
  return CARGO_PACKAGE.test(owner.file.text);
}

export function evaluateRustError(result: VerifiedTurn): Candidate | null {
  const edit = verifyStackEdit(result);
  if (!edit) return null;
  if (!RUST_PATH.test(edit.path) || !isScopedStackPath(edit.path)) return null;
  if (!hasCargoPackage(result, edit.path)) return null;

  const before = countRustRisks(edit.before);
  const after = countRustRisks(edit.after);
  if (before === null || after === null) return null;
  if (after === 0 || after <= before) return null;

  const hint = `${SOURCE_LABEL} 本次编辑在 ${edit.path} 的 Result 生产函数内新增 unwrap、expect 或 panic!；请核对是否应保留上下文并返回错误，仅在确有不变式时保留 panic。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E09_RULE_ID,
    upstreamId: E09_UPSTREAM_ID,
    priority: E09_PRIORITY,
    factKey: `${E09_RULE_ID}:${E09_UPSTREAM_ID}:${JSON.stringify([edit.path, after])}`,
    hint,
  };
}
