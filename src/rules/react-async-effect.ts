import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { reactHookCalls, verifyReactEdit, type ReactEditContext } from "../react-edit-evidence.ts";
import { STACK_EDIT_PRIORITY } from "../stack-edit-evidence.ts";

// Upstream ID: react / react-async-effect (independent implementation).
export const E11_RULE_ID = "E11";
export const E11_UPSTREAM_ID = "react-async-effect";
export const E11_PRIORITY = STACK_EDIT_PRIORITY;

const ASYNC_EFFECT_CALLBACK = /^\s*async\s*(?:function\b|\(\s*\)\s*=>)/;

function countAsyncEffects(context: ReactEditContext, phase: "before" | "after"): number {
  const scan = phase === "before" ? context.beforeScan : context.afterScan;
  let count = 0;
  for (const call of reactHookCalls(scan)) {
    if (call.name !== "useEffect" && call.name !== "useLayoutEffect") continue;
    const callbackStart = scan.code.slice(call.end, call.end + 96);
    if (ASYNC_EFFECT_CALLBACK.test(callbackStart)) count += 1;
  }
  return count;
}

export function evaluateReactAsyncEffect(result: VerifiedTurn): Candidate | null {
  const context = verifyReactEdit(result);
  if (!context) return null;
  const before = countAsyncEffects(context, "before");
  const after = countAsyncEffects(context, "after");
  if (after === 0 || after <= before) return null;

  const hint = `${SOURCE_LABEL} 本次编辑在 ${context.edit.path} 给 React effect 直接传入异步回调；请在同步 effect 内启动异步任务并按需返回清理函数，并留意卸载或输入变化竞态。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E11_RULE_ID,
    upstreamId: E11_UPSTREAM_ID,
    priority: E11_PRIORITY,
    factKey: `${E11_RULE_ID}:${E11_UPSTREAM_ID}:${JSON.stringify([context.edit.path, after])}`,
    hint,
  };
}
