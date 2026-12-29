import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import {
  hasPrismaClientGenerator,
  hasPrismaGeneratedHeader,
  packageHasPrismaDependency,
  parsePrismaSchema,
  resolvePrismaOutputDir,
} from "../prisma-schema.ts";
import {
  collectReadEvidence,
  hasSuccessfulEditResponse,
  isAncestorDir,
  isSkippedCodegenTarget,
  joinEvidencePath,
  lookupReadText,
  nearestVisiblePackage,
  normalizeEvidencePath,
  reconstructEditedFile,
} from "../visible-file-evidence.ts";

// Upstream ID: prisma / prisma-output-edit (independent implementation).
// E24 outranks E25 when one file could somehow match both generated headers.
export const E24_PRIORITY = 66;

function parsePackageJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function buildHint(safePath: string): string | null {
  const withPath = `${SOURCE_LABEL} 本次编辑直接修改了 Prisma 生成目录中的产物 ${safePath}；前后生成头吻合，再次生成可能覆盖该改动，请核对所属 schema 与生成流程。`;
  const fallback = `${SOURCE_LABEL} 本次编辑直接修改了 Prisma 显式生成输出目录中的产物；前后生成头吻合，再次生成可能覆盖该改动，请核对所属 schema 与生成流程。`;
  const hint = isHintWithinLimit(withPath) ? withPath : fallback;
  return isHintWithinLimit(hint) ? hint : null;
}

function collectMatchingOutputDirs(result: VerifiedTurn, targetPath: string, entries: ReturnType<typeof collectReadEvidence>): string[] | null {
  const pkg = nearestVisiblePackage(result, targetPath);
  if (!pkg || pkg.text === null) return null;
  if (!packageHasPrismaDependency(parsePackageJson(pkg.text))) return null;
  const outputs: string[] = [];
  const schemaLocations: Array<{ relative: string; baseDir: string }> = [
    { relative: "schema.prisma", baseDir: "" },
    { relative: "prisma/schema.prisma", baseDir: "prisma" },
  ];
  for (const location of schemaLocations) {
    const schemaPath = joinEvidencePath(pkg.dir, location.relative);
    const schemaPkg = nearestVisiblePackage(result, schemaPath);
    if (!schemaPkg || schemaPkg.dir !== pkg.dir || schemaPkg.path !== pkg.path || schemaPkg.text === null) continue;
    const schemaText = lookupReadText(entries, schemaPath);
    if (schemaText === null) continue;
    const info = parsePrismaSchema(schemaText);
    if (!info || !hasPrismaClientGenerator(info)) continue;
    for (const generator of info.generators) {
      if (generator.providerAssignments !== 1 || generator.outputAssignments !== 1 || generator.output === null) continue;
      if (generator.provider !== "prisma-client" && generator.provider !== "prisma-client-js") continue;
      const resolved = resolvePrismaOutputDir(location.baseDir, generator.output);
      if (!resolved) continue;
      const fullOutputDir = joinEvidencePath(pkg.dir, resolved);
      if (isAncestorDir(fullOutputDir, targetPath)) outputs.push(fullOutputDir);
    }
  }
  return outputs;
}

export function evaluatePrismaOutputEdit(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "edit" || result.isError !== false) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const rawPath = result.input.path;
  const targetPath = normalizeEvidencePath(rawPath);
  const safePath = normalizeSafeRelativePath(rawPath);
  if (!targetPath || !safePath) return null;
  if (!/\.[cm]?[jt]s$/i.test(targetPath) || isSkippedCodegenTarget(targetPath)) return null;

  const entries = collectReadEvidence(result);
  const outputDirs = collectMatchingOutputDirs(result, targetPath, entries);
  if (!outputDirs) return null;
  if (outputDirs.length !== 1) return null;
  const outputDir = outputDirs[0];

  const beforeText = lookupReadText(entries, targetPath);
  if (beforeText === null) return null;
  if (!hasSuccessfulEditResponse(result, rawPath)) return null;
  const texts = reconstructEditedFile(result, beforeText);
  if (!texts) return null;
  if (!hasPrismaGeneratedHeader(texts.before) || !hasPrismaGeneratedHeader(texts.after)) return null;

  const hint = buildHint(safePath);
  if (!hint) return null;
  return {
    ruleId: "E24",
    upstreamId: "prisma-output-edit",
    priority: E24_PRIORITY,
    factKey: `E24:prisma-output-edit:${JSON.stringify([targetPath, outputDir])}`,
    hint,
  };
}
