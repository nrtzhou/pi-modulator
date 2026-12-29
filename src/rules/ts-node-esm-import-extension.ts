import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  findEsmExtensionMismatch,
  safeSpecifierForHint,
  type EsmExtensionMismatch,
} from "../esm-import-evidence.ts";

// Upstream ID: typescript-node / ts-node-esm-import-extension (independent implementation).
export const R03_PRIORITY = 65;

export function buildEsmImportExtensionHint(facts: EsmExtensionMismatch): string {
  const specifier = safeSpecifierForHint(facts.specifier);
  if (facts.missingExtension) {
    const lead = specifier ? `相对导入 ${specifier} 缺少显式扩展` : "相对导入缺少显式扩展";
    return `${SOURCE_LABEL} ${lead}；已读目标为 ${facts.targetPath}（Node ESM 解析差异，未重新检查）。`;
  }
  const lead = specifier ? `相对导入 ${specifier} 与已读目标` : "相对导入与已读目标";
  return `${SOURCE_LABEL} ${lead} ${facts.targetPath} 的扩展名不一致（Node ESM 解析差异，未重新检查）。`;
}

export function evaluateTsNodeEsmImportExtension(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash" || result.isError !== true) return null;
  const facts = findEsmExtensionMismatch(result);
  if (!facts) return null;
  const hint = buildEsmImportExtensionHint(facts);
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "R03",
    upstreamId: "ts-node-esm-import-extension",
    priority: R03_PRIORITY,
    factKey: `R03:ts-node-esm-import-extension:${JSON.stringify([facts.importerPath, facts.specifier, facts.targetPath])}`,
    hint,
  };
}
