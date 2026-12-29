import type { Candidate, VerifiedTurn } from "../types.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { analyzeUnclosedStructure, type UnclosedStructure } from "../write-syntax.ts";

// Upstream ID: universal / recover-truncated-write (independent implementation).
// E02 (diff-hygiene) is line-localized and intentionally outranks this rule.
export const E01_PRIORITY = 55;

const EXISTING_DIAGNOSTIC =
  /(?:unclosed|unterminated|unbalanced|unexpected end of (?:file|input)|syntax\s*error|parse\s*error|syntaxerror|truncated|incomplete|['"`]?[}\])\]]\s*expected|未闭合|截断|语法错误|不完整)/i;

const DELIMITER_LABEL: Record<string, string> = {
  "{": "花括号",
  "(": "圆括号",
  "[": "方括号",
};

function firstTextBlock(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

function hasExistingTruncationDiagnostic(result: VerifiedTurn): boolean {
  return result.contentBlocks.slice(1).some(
    (block) => block.type === "text" && typeof block.text === "string" && EXISTING_DIAGNOSTIC.test(block.text),
  );
}

function structureLabel(structure: UnclosedStructure): string {
  if (structure.kind === "comment") return "块注释";
  if (structure.kind === "string") return "字符串";
  return DELIMITER_LABEL[structure.delimiter ?? "{"] ?? "括号";
}

export function evaluateRecoverTruncatedWrite(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "write" || result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string" || typeof result.input.content !== "string") {
    return null;
  }
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return null;
  const first = firstTextBlock(result);
  if (first !== `Successfully wrote to ${rawPath}`) return null;
  if (hasExistingTruncationDiagnostic(result)) return null;

  const structure = analyzeUnclosedStructure(path, result.input.content);
  if (!structure) return null;
  const label = structureLabel(structure);
  const hint = `${SOURCE_LABEL} 本次写入的 ${path} 第 ${structure.line} 行存在未闭合的${label}；仅描述本次写入文本，不推断文件现状，请核对内容是否完整。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "E01",
    upstreamId: "recover-truncated-write",
    priority: E01_PRIORITY,
    factKey: `E01:recover-truncated-write:${JSON.stringify([path, structure.kind, structure.delimiter ?? null, structure.line])}`,
    hint,
  };
}
