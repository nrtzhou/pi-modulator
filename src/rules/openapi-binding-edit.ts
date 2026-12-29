import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import {
  findMatchingOpenApiMappings,
  hasOpenApiGeneratorWarning,
  openApiInputDocumentValid,
  openApiInventoryPath,
  parseOpenApiInventory,
} from "../openapi-generator.ts";
import {
  collectReadEvidence,
  hasSuccessfulEditResponse,
  isSkippedCodegenTarget,
  lookupReadText,
  normalizeEvidencePath,
  reconstructEditedFile,
  relativePathFromDir,
} from "../visible-file-evidence.ts";

// Upstream ID: openapi / openapi-binding-edit (independent implementation).
// E24 (Prisma generated output) outranks E25 if one file ever carries both
// generated headers; otherwise binding ownership requires a unique mapping.
export const E25_PRIORITY = 65;

function buildHint(safePath: string): string | null {
  const withPath = `${SOURCE_LABEL} 本次编辑直接修改了 OpenAPI 生成的 TypeScript 绑定 ${safePath}；再次生成可能覆盖该改动，请追溯到契约或生成配置并按所属包流程核对。`;
  const fallback = `${SOURCE_LABEL} 本次编辑直接修改了 OpenAPI 生成器清单列出的 TypeScript 绑定；再次生成可能覆盖该改动，请追溯到契约或生成配置并按所属包流程核对。`;
  const hint = isHintWithinLimit(withPath) ? withPath : fallback;
  return isHintWithinLimit(hint) ? hint : null;
}

export function evaluateOpenApiBindingEdit(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "edit" || result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const rawPath = result.input.path;
  const targetPath = normalizeEvidencePath(rawPath);
  const safePath = normalizeSafeRelativePath(rawPath);
  if (!targetPath || !safePath || !targetPath.endsWith(".ts")) return null;
  if (isSkippedCodegenTarget(targetPath)) return null;

  const mappings = findMatchingOpenApiMappings(result, targetPath, "output");
  if (mappings.length !== 1) return null;
  const mapping = mappings[0];
  const relativeBinding = relativePathFromDir(mapping.outputDir, targetPath);
  if (!relativeBinding) return null;

  const entries = collectReadEvidence(result);
  const inventoryText = lookupReadText(entries, openApiInventoryPath(mapping));
  if (inventoryText === null) return null;
  const listed = parseOpenApiInventory(inventoryText);
  if (!listed.includes(relativeBinding)) return null;

  const inputText = lookupReadText(entries, mapping.inputPath);
  if (inputText === null || !openApiInputDocumentValid(mapping.inputPath, inputText)) return null;

  const beforeText = lookupReadText(entries, targetPath);
  if (beforeText === null) return null;
  if (!hasSuccessfulEditResponse(result, rawPath)) return null;
  const texts = reconstructEditedFile(result, beforeText);
  if (!texts) return null;
  if (!hasOpenApiGeneratorWarning(texts.before) || !hasOpenApiGeneratorWarning(texts.after)) return null;

  const hint = buildHint(safePath);
  if (!hint) return null;
  return {
    ruleId: "E25",
    upstreamId: "openapi-binding-edit",
    priority: E25_PRIORITY,
    factKey: `E25:openapi-binding-edit:${JSON.stringify([targetPath, mapping.packageDir])}`,
    hint,
  };
}
