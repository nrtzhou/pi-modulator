import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { reconstructEditTexts, verifySuccessfulEdit } from "../edit-replay.ts";
import { hasEquivalentDiagnostic } from "../mobile-edit-evidence.ts";
import { isScopedStackPath } from "../stack-edit-evidence.ts";
import { collectSafeCompleteFiles } from "../seen-project.ts";
import { safeIdentifier } from "../js-identifiers.ts";
import { collectSharedDefaultMutations } from "../shared-default-evidence.ts";

// Upstream ID: guard / hoare-shared-guard (independent implementation).
// E45 reports a newly introduced in-place nested mutation reached through an
// alias or shallow copy of a visible shared default object. Independent deep
// copies and intentional Map/Set registries stay silent.
export const E45_RULE_ID = "E45";
export const E45_UPSTREAM_ID = "hoare-shared-guard";
export const E45_PRIORITY = 55;

const JS_TS_PATH = /\.(?:[cm]?[jt]sx?)$/i;
const MAX_SOURCE_CHARS = 256 * 1024;
const EXISTING_SHARED_DIAGNOSTIC =
  /(?:hoare[-_ ]?shared|shared[-_ ]?mutable|shared default|共享默认对象)/i;

export function buildHoareSharedGuardHint(
  path: string,
  symbol: string | null,
  key: string | null,
): string {
  const safeSymbol = safeIdentifier(symbol);
  const safeKey = safeIdentifier(key);
  const target = safeSymbol && safeKey ? `${safeSymbol}.${safeKey}` : safeSymbol;
  const subject = target ? `共享默认对象 ${target} ` : "共享默认对象";
  const detailed = `${SOURCE_LABEL} 本次编辑在 ${path} 通过别名或浅拷贝原地修改${subject}的嵌套值；请改用独立深拷贝。`;
  if (isHintWithinLimit(detailed)) return detailed;
  return `${SOURCE_LABEL} 本次编辑在 ${path} 通过别名或浅拷贝原地修改共享默认对象的嵌套值；请改用独立深拷贝。`;
}

export function evaluateHoareSharedGuard(result: VerifiedTurn): Candidate | null {
  const context = verifySuccessfulEdit(result);
  if (!context) return null;
  if (!JS_TS_PATH.test(context.path) || !isScopedStackPath(context.path)) return null;
  if (hasEquivalentDiagnostic(result, EXISTING_SHARED_DIAGNOSTIC)) return null;
  const texts = reconstructEditTexts(result, context);
  if (!texts) return null;
  if (texts.before.length > MAX_SOURCE_CHARS || texts.after.length > MAX_SOURCE_CHARS) return null;
  const seenFiles = collectSafeCompleteFiles(result);
  const beforeFindings = collectSharedDefaultMutations(context.path, texts.before, seenFiles);
  const afterFindings = collectSharedDefaultMutations(context.path, texts.after, seenFiles);
  if (afterFindings.length === 0 || afterFindings.length <= beforeFindings.length) return null;
  const first = afterFindings[0];
  const hint = buildHoareSharedGuardHint(context.path, first.symbol, first.key);
  if (!isHintWithinLimit(hint)) return null;
  const factSymbol = safeIdentifier(first.symbol);
  const factKey = safeIdentifier(first.key);
  return {
    ruleId: E45_RULE_ID,
    upstreamId: E45_UPSTREAM_ID,
    priority: E45_PRIORITY,
    factKey: `${E45_RULE_ID}:${E45_UPSTREAM_ID}:${JSON.stringify([
      context.path,
      factSymbol,
      factKey,
      afterFindings.length,
    ])}`,
    hint,
  };
}
