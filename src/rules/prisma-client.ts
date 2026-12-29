import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import {
  changedPrismaModelNames,
  hasPrismaClientGenerator,
  packageHasPrismaDependency,
  parsePrismaSchema,
} from "../prisma-schema.ts";
import {
  collectReadEvidence,
  hasSuccessfulEditResponse,
  hasSuccessfulWriteResponse,
  lookupReadText,
  nearestVisiblePackage,
  normalizeEvidencePath,
  reconstructEditedFile,
  reconstructWrittenFile,
  relativePathFromDir,
} from "../visible-file-evidence.ts";

// Upstream ID: prisma / prisma-client (independent implementation).
// E23 only evaluates `.prisma` schema edits/writes, so it does not overlap the
// generated-output and OpenAPI rules that target other file types.
export const E23_PRIORITY = 62;

function parsePackageJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function buildHint(safePath: string): string | null {
  const withPath = `${SOURCE_LABEL} 本次操作改变了 Prisma schema ${safePath} 的模型或字段；该 schema 配置了客户端生成器，请核对受影响的调用方与类型，并按所属包流程决定是否重新生成。`;
  const fallback = `${SOURCE_LABEL} 本次操作改变了 Prisma schema 的模型或字段；该 schema 配置了客户端生成器，请核对受影响的调用方与类型，并按所属包流程决定是否重新生成。`;
  const hint = isHintWithinLimit(withPath) ? withPath : fallback;
  return isHintWithinLimit(hint) ? hint : null;
}

export function evaluatePrismaClient(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "edit" && result.toolName !== "write") return null;
  if (result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const rawPath = result.input.path;
  const targetPath = normalizeEvidencePath(rawPath);
  const safePath = normalizeSafeRelativePath(rawPath);
  if (!targetPath || !safePath) return null;

  const pkg = nearestVisiblePackage(result, targetPath);
  if (!pkg || pkg.text === null) return null;
  if (!packageHasPrismaDependency(parsePackageJson(pkg.text))) return null;
  const relative = relativePathFromDir(pkg.dir, targetPath);
  if (relative !== "schema.prisma" && relative !== "prisma/schema.prisma") return null;

  const beforeText = lookupReadText(collectReadEvidence(result), targetPath);
  if (beforeText === null) return null;
  const beforeInfo = parsePrismaSchema(beforeText);
  if (!beforeInfo || !hasPrismaClientGenerator(beforeInfo)) return null;

  let afterText: string;
  if (result.toolName === "edit") {
    if (!hasSuccessfulEditResponse(result, rawPath)) return null;
    const texts = reconstructEditedFile(result, beforeText);
    if (!texts) return null;
    afterText = texts.after;
  } else {
    if (!hasSuccessfulWriteResponse(result, rawPath)) return null;
    const texts = reconstructWrittenFile(result, beforeText);
    if (!texts) return null;
    afterText = texts.after;
  }
  const afterInfo = parsePrismaSchema(afterText);
  if (!afterInfo || !hasPrismaClientGenerator(afterInfo)) return null;
  const changedModels = changedPrismaModelNames(beforeInfo, afterInfo);
  if (changedModels.length === 0) return null;

  const hint = buildHint(safePath);
  if (!hint) return null;
  return {
    ruleId: "E23",
    upstreamId: "prisma-client",
    priority: E23_PRIORITY,
    factKey: `E23:prisma-client:${JSON.stringify([targetPath, changedModels])}`,
    hint,
  };
}
