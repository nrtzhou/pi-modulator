import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import { replayEditFragments, verifyEditChangeWithPrior } from "../edit-patch.ts";
import {
  findVisibleAncestorFile,
  goEffectiveBody,
  hasGoGeneratedHeader,
  hasGoModuleDeclaration,
  latestCompleteRead,
} from "../generated-code.ts";
import {
  findCodegenProvenance,
  provenanceFactSuffix,
  provenanceSummary,
  type CodegenProvenance,
} from "../codegen-provenance.ts";

// Upstream ID: go / go-generated-edit (independent implementation).
export const E22_RULE_ID = "E22";
export const E22_UPSTREAM_ID = "go-generated-edit";
export const E22_PRIORITY = 65;

function firstTextBlock(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

function buildHint(path: string, provenance: CodegenProvenance | null): string {
  const base = `${SOURCE_LABEL} 本次编辑了生成 Go 文件 ${path}（前后均有标准生成头，包声明后的有效代码改变）；下次生成可能覆盖，请核对输入与授权。`;
  if (!provenance) return base;
  const enriched = `${SOURCE_LABEL} 本次编辑生成 Go 文件 ${path}；可见来源 ${provenanceSummary(provenance)}。手改可能被下次生成覆盖，请核对输入与授权。`;
  return isHintWithinLimit(enriched) ? enriched : base;
}

export function evaluateGoGeneratedEdit(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "edit" || result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string" || !Array.isArray(result.input.edits)) {
    return null;
  }
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path || !path.endsWith(".go")) return null;
  const first = firstTextBlock(result);
  if (first !== `Successfully replaced ${result.input.edits.length} block(s) in ${rawPath}.`) return null;
  const prior = latestCompleteRead(result, path);
  if (!prior) return null;
  const module = findVisibleAncestorFile(result, path, "go.mod");
  if (!module || !hasGoModuleDeclaration(module.text)) return null;
  const change = verifyEditChangeWithPrior(result.input, result.details, prior.text);
  if (!change) return null;
  const after = replayEditFragments(prior.text, result.input);
  if (after === null) return null;
  if (!hasGoGeneratedHeader(prior.text) || !hasGoGeneratedHeader(after)) return null;
  const beforeBody = goEffectiveBody(prior.text);
  const afterBody = goEffectiveBody(after);
  if (beforeBody === null || afterBody === null || beforeBody === afterBody) return null;
  const provenance = findCodegenProvenance(result, path, after);
  const hint = buildHint(path, provenance);
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E22_RULE_ID,
    upstreamId: E22_UPSTREAM_ID,
    priority: E22_PRIORITY,
    factKey: `${E22_RULE_ID}:${E22_UPSTREAM_ID}:${JSON.stringify([path, change.firstChangedLine, change.added.length, change.removed.length])}${provenanceFactSuffix(provenance)}`,
    hint,
  };
}
