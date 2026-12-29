import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { reconstructEditTexts, verifySuccessfulEdit } from "../edit-replay.ts";
import { hasEquivalentDiagnostic } from "../mobile-edit-evidence.ts";
import { isScopedStackPath } from "../stack-edit-evidence.ts";
import { safeIdentifier, safeReceiver } from "../js-identifiers.ts";
import { countAsyncToctouWindows } from "../async-toctou-evidence.ts";

// Upstream ID: guard / gray-async-toctou-guard (independent implementation).
// E46 reports a newly introduced unlocked async wait between a check/read and
// write of the same state identity. Transactions, mutex wrappers, atomic
// interfaces, different objects and unknown state identity stay silent.
export const E46_RULE_ID = "E46";
export const E46_UPSTREAM_ID = "gray-async-toctou-guard";
export const E46_PRIORITY = 55;

const JS_TS_PATH = /\.(?:[cm]?[jt]sx?)$/i;
const MAX_SOURCE_CHARS = 256 * 1024;
const EXISTING_TOCTOU_DIAGNOSTIC =
  /(?:async[-_ ]?toctou|gray[-_ ]?(?:async|toctou)|toctou|check[- ]then[- ]act)/i;

export function buildGrayAsyncToctouHint(path: string, state: string | null): string {
  const safeState = safeReceiver(state ?? "");
  const detailed = safeState
    ? `${SOURCE_LABEL} 本次编辑在 ${path} 的异步流程中，同一状态 ${safeState} 的检查与写入之间新增 await 等待；请核对并发交错，或改用事务、互斥或原子接口。`
    : `${SOURCE_LABEL} 本次编辑在 ${path} 的异步流程中，同一状态的检查与写入之间新增 await 等待；请核对并发交错，或改用事务、互斥或原子接口。`;
  if (isHintWithinLimit(detailed)) return detailed;
  return `${SOURCE_LABEL} 本次编辑在 ${path} 的异步流程中，同一状态的检查与写入之间新增 await 等待；请核对并发交错或改用事务/互斥/原子接口。`;
}

export function evaluateGrayAsyncToctouGuard(result: VerifiedTurn): Candidate | null {
  const context = verifySuccessfulEdit(result);
  if (!context) return null;
  if (!JS_TS_PATH.test(context.path) || !isScopedStackPath(context.path)) return null;
  if (hasEquivalentDiagnostic(result, EXISTING_TOCTOU_DIAGNOSTIC)) return null;
  const texts = reconstructEditTexts(result, context);
  if (!texts) return null;
  if (texts.before.length > MAX_SOURCE_CHARS || texts.after.length > MAX_SOURCE_CHARS) return null;
  const beforeFindings = countAsyncToctouWindows(texts.before);
  const afterFindings = countAsyncToctouWindows(texts.after);
  if (afterFindings.length === 0 || afterFindings.length <= beforeFindings.length) return null;
  const first = afterFindings[0];
  const hint = buildGrayAsyncToctouHint(context.path, first.state);
  if (!isHintWithinLimit(hint)) return null;
  const factState = safeReceiver(first.state);
  const factFunction = safeIdentifier(first.functionName);
  return {
    ruleId: E46_RULE_ID,
    upstreamId: E46_UPSTREAM_ID,
    priority: E46_PRIORITY,
    factKey: `${E46_RULE_ID}:${E46_UPSTREAM_ID}:${JSON.stringify([
      context.path,
      factState,
      factFunction,
      afterFindings.length,
    ])}`,
    hint,
  };
}
