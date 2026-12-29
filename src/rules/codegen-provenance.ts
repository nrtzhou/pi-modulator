import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import { replayEditFragments, verifyEditChangeWithPrior } from "../edit-patch.ts";
import { latestCompleteRead } from "../generated-code.ts";
import {
  findCodegenProvenance,
  hasGenericGeneratedBanner,
  isDedicatedGeneratedArtifact,
  provenanceFactSuffix,
  provenanceSummary,
} from "../codegen-provenance.ts";

// Upstream ID: guard / codegen-provenance (independent implementation).
// Dedicated generated-artifact rules (E21/E22 and OpenAPI/Prisma/Rails rules)
// own their targets; this generic provenance hint yields to them.
export const E27_RULE_ID = "E27";
export const E27_UPSTREAM_ID = "codegen-provenance";
export const E27_PRIORITY = 45;

function firstTextBlock(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

interface TargetEvidence {
  text: string;
  changeKey: string;
}

function editTargetEvidence(result: VerifiedTurn, rawPath: string, path: string): TargetEvidence | null {
  if (!isPlainObject(result.input) || !Array.isArray(result.input.edits)) return null;
  const first = firstTextBlock(result);
  if (first !== `Successfully replaced ${result.input.edits.length} block(s) in ${rawPath}.`) return null;
  const prior = latestCompleteRead(result, path);
  if (!prior) return null;
  const change = verifyEditChangeWithPrior(result.input, result.details, prior.text);
  if (!change) return null;
  const text = replayEditFragments(prior.text, result.input);
  if (text === null) return null;
  return {
    text,
    changeKey: JSON.stringify(["edit", change.firstChangedLine, change.added.length, change.removed.length]),
  };
}

function writeTargetEvidence(result: VerifiedTurn, rawPath: string): TargetEvidence | null {
  if (!isPlainObject(result.input) || typeof result.input.content !== "string") return null;
  const first = firstTextBlock(result);
  if (first !== `Successfully wrote to ${rawPath}`) return null;
  return { text: result.input.content, changeKey: JSON.stringify(["write"]) };
}

export function evaluateCodegenProvenance(result: VerifiedTurn): Candidate | null {
  if (result.isError !== false) return null;
  if (result.toolName !== "edit" && result.toolName !== "write") return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return null;
  const evidence = result.toolName === "edit" ? editTargetEvidence(result, rawPath, path) : writeTargetEvidence(result, rawPath);
  if (!evidence) return null;
  if (isDedicatedGeneratedArtifact(path, evidence.text)) return null;
  if (!hasGenericGeneratedBanner(evidence.text)) return null;
  const provenance = findCodegenProvenance(result, path, evidence.text);
  if (!provenance) return null;
  const hint = `${SOURCE_LABEL} 生成文件 ${path} 的可见映射：来源 ${provenanceSummary(provenance)}。手改可能被下次生成覆盖，请核对输入。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E27_RULE_ID,
    upstreamId: E27_UPSTREAM_ID,
    priority: E27_PRIORITY,
    factKey: `${E27_RULE_ID}:${E27_UPSTREAM_ID}:${JSON.stringify([path])}:${evidence.changeKey}${provenanceFactSuffix(provenance)}`,
    hint,
  };
}
