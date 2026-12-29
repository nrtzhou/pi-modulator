import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { canonicalJson, isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import {
  findMatchingOpenApiMappings,
  hasOpenApiGeneratorWarning,
  isPackageOwnedTarget,
  openApiContractStructureKey,
  openApiInventoryPath,
  parseOpenApiContract,
  parseOpenApiInventory,
  type OpenApiContract,
} from "../openapi-generator.ts";
import {
  collectReadEvidence,
  hasSuccessfulEditResponse,
  isSkippedCodegenTarget,
  joinEvidencePath,
  lookupReadText,
  normalizeEvidencePath,
  reconstructEditedFile,
} from "../visible-file-evidence.ts";

// Upstream ID: openapi / openapi-input-edit (independent implementation).
// E26 only evaluates JSON inputs; E25 handles the generated TypeScript side.
export const E26_PRIORITY = 64;

function changedContractSections(before: OpenApiContract, after: OpenApiContract): string[] {
  const changed: string[] = [];
  for (const key of ["paths", "components", "webhooks"] as const) {
    if (canonicalJson(before[key]) !== canonicalJson(after[key])) changed.push(key);
  }
  return changed;
}

function buildHint(safePath: string): string | null {
  const withPath = `${SOURCE_LABEL} 本次编辑改变了 OpenAPI 输入 ${safePath} 中 paths/components/webhooks 的结构；该文件是 TypeScript 客户端映射的输入，请核对生成产物与受影响消费方。`;
  const fallback = `${SOURCE_LABEL} 本次编辑改变了 OpenAPI 输入中 paths/components/webhooks 的结构；该文件是 TypeScript 客户端映射的输入，请核对生成产物与受影响消费方。`;
  const hint = isHintWithinLimit(withPath) ? withPath : fallback;
  return isHintWithinLimit(hint) ? hint : null;
}

export function evaluateOpenApiInputEdit(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "edit" || result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const rawPath = result.input.path;
  const targetPath = normalizeEvidencePath(rawPath);
  const safePath = normalizeSafeRelativePath(rawPath);
  if (!targetPath || !safePath || !targetPath.endsWith(".json")) return null;
  if (isSkippedCodegenTarget(targetPath)) return null;

  const mappings = findMatchingOpenApiMappings(result, targetPath, "input");
  if (mappings.length !== 1) return null;
  const mapping = mappings[0];

  const entries = collectReadEvidence(result);
  const inventoryText = lookupReadText(entries, openApiInventoryPath(mapping));
  if (inventoryText === null) return null;
  const listed = parseOpenApiInventory(inventoryText);
  const firstClient = listed[0];
  if (!firstClient) return null;
  const firstClientPath = joinEvidencePath(mapping.outputDir, firstClient);
  if (!isPackageOwnedTarget(result, mapping.packageDir, firstClientPath)) return null;
  const firstClientText = lookupReadText(entries, firstClientPath);
  if (firstClientText === null || !hasOpenApiGeneratorWarning(firstClientText)) return null;

  const beforeText = lookupReadText(entries, targetPath);
  if (beforeText === null) return null;
  if (!hasSuccessfulEditResponse(result, rawPath)) return null;
  const texts = reconstructEditedFile(result, beforeText);
  if (!texts) return null;
  const beforeContract = parseOpenApiContract(texts.before);
  const afterContract = parseOpenApiContract(texts.after);
  if (!beforeContract || !afterContract) return null;
  const beforeKey = openApiContractStructureKey(beforeContract);
  const afterKey = openApiContractStructureKey(afterContract);
  if (beforeKey === undefined || afterKey === undefined || beforeKey === afterKey) return null;
  const changed = changedContractSections(beforeContract, afterContract);
  if (changed.length === 0) return null;

  const hint = buildHint(safePath);
  if (!hint) return null;
  return {
    ruleId: "E26",
    upstreamId: "openapi-input-edit",
    priority: E26_PRIORITY,
    factKey: `E26:openapi-input-edit:${JSON.stringify([targetPath, mapping.packageDir, changed])}`,
    hint,
  };
}
