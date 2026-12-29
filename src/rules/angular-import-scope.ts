import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  collectEditTransition,
  hasPackageDependency,
  parseModuleImports,
  parseObjectProperties,
} from "../framework-edit-evidence.ts";

// Upstream ID: angular / angular-import-scope (independent implementation).
export const E13_RULE_ID = "E13";
export const E13_UPSTREAM_ID = "angular-import-scope";
export const E13_PRIORITY = 55;

function countNonStandaloneComponentImports(text: string): number {
  const { code, has } = parseModuleImports(text);
  if (!has("@angular/core", "Component")) return 0;
  let count = 0;
  for (const match of code.matchAll(/@Component\s*\(\s*\{/g)) {
    const fields = parseObjectProperties(code, match.index + match[0].length);
    if (!fields) continue;
    if (fields.get("standalone") === "false" && fields.has("imports")) count += 1;
  }
  return count;
}

export function evaluateAngularImportScope(result: VerifiedTurn): Candidate | null {
  const transition = collectEditTransition(result);
  if (!transition) return null;
  if (!transition.path.endsWith(".ts")) return null;
  if (!hasPackageDependency(result, transition.path, "@angular/core")) return null;
  const beforeCount = countNonStandaloneComponentImports(transition.before);
  const afterCount = countNonStandaloneComponentImports(transition.after);
  if (afterCount === 0 || afterCount <= beforeCount) return null;
  const hint = `${SOURCE_LABEL} 本次修改在 ${transition.path} 为 standalone:false 的 Angular 组件新增组件级 imports；非独立组件的 imports 不属于组件元数据，请核对所属 NgModule。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E13_RULE_ID,
    upstreamId: E13_UPSTREAM_ID,
    priority: E13_PRIORITY,
    factKey: `${E13_RULE_ID}:${E13_UPSTREAM_ID}:${JSON.stringify([transition.path, afterCount])}`,
    hint,
  };
}
