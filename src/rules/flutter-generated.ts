import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import {
  replayEditFragments,
  verifyEditChange,
  verifyEditChangeWithPrior,
  type VerifiedEditChange,
} from "../edit-patch.ts";
import {
  firstLineOf,
  hasFlutterGeneratedHeader,
  isFlutterGeneratedPath,
  latestCompleteRead,
} from "../generated-code.ts";
import {
  findCodegenProvenance,
  provenanceFactSuffix,
  provenanceSummary,
  type CodegenProvenance,
} from "../codegen-provenance.ts";

// Upstream ID: flutter / flutter-generated (independent implementation).
export const E21_RULE_ID = "E21";
export const E21_UPSTREAM_ID = "flutter-generated";
export const E21_PRIORITY = 65;

function firstTextBlock(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

function firstLineFromChange(change: VerifiedEditChange): string | null {
  for (const hunk of change.hunks) {
    const item = hunk.newLines.find((line) => line.line === 1);
    if (item) return item.text;
  }
  return null;
}

function verifiedChange(result: VerifiedTurn, priorText: string | null): VerifiedEditChange | null {
  if (priorText !== null) return verifyEditChangeWithPrior(result.input, result.details, priorText);
  return verifyEditChange(result.input, result.details);
}

function buildHint(path: string, provenance: CodegenProvenance | null): string {
  const base = `${SOURCE_LABEL} 本次直接编辑了生成 Dart 文件 ${path}（首行有生成声明）；下次生成可能覆盖手改，请核对输入与生成策略。`;
  if (!provenance) return base;
  const enriched = `${SOURCE_LABEL} 本次直接编辑生成 Dart 文件 ${path}；可见来源 ${provenanceSummary(provenance)}。下次生成可能覆盖手改，请核对输入与生成策略。`;
  return isHintWithinLimit(enriched) ? enriched : base;
}

export function evaluateFlutterGenerated(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "edit" || result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string" || !Array.isArray(result.input.edits)) {
    return null;
  }
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path || !isFlutterGeneratedPath(path)) return null;
  const first = firstTextBlock(result);
  if (first !== `Successfully replaced ${result.input.edits.length} block(s) in ${rawPath}.`) return null;
  const prior = latestCompleteRead(result, path);
  const change = verifiedChange(result, prior ? prior.text : null);
  if (!change) return null;
  const afterText = prior ? replayEditFragments(prior.text, result.input) : null;
  const firstLine = afterText !== null ? firstLineOf(afterText) : firstLineFromChange(change);
  if (firstLine === null || !hasFlutterGeneratedHeader(firstLine)) return null;
  const provenance = findCodegenProvenance(result, path, afterText);
  const hint = buildHint(path, provenance);
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E21_RULE_ID,
    upstreamId: E21_UPSTREAM_ID,
    priority: E21_PRIORITY,
    factKey: `${E21_RULE_ID}:${E21_UPSTREAM_ID}:${JSON.stringify([path, change.firstChangedLine, change.added.length, change.removed.length])}${provenanceFactSuffix(provenance)}`,
    hint,
  };
}
