import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { reactHookCalls, verifyReactEdit, type ReactEditContext } from "../react-edit-evidence.ts";
import { STACK_EDIT_PRIORITY } from "../stack-edit-evidence.ts";

// Upstream ID: react / react-hook-order (independent implementation).
export const E10_RULE_ID = "E10";
export const E10_UPSTREAM_ID = "react-hook-order";
export const E10_PRIORITY = STACK_EDIT_PRIORITY;

const ASSIGNMENT_PREFIX = /\b(?:const|let|var)\s+(?:\w+|\[[\w,\s]+\])\s*=\s*$/;
const IMMEDIATE_GUARD =
  /\bif\s*\((?:[^(){};]|\([^(){};]*\))*\)\s*(?:\{|\{\s*return\b[^;{}\r\n]*;?\s*\}|return\b[^;{}\r\n]*;?)?$/;

function countConditionalHooks(context: ReactEditContext, phase: "before" | "after"): number {
  const scan = phase === "before" ? context.beforeScan : context.afterScan;
  let count = 0;
  for (const call of reactHookCalls(scan)) {
    const rawPrefix = scan.code.slice(Math.max(0, call.index - 384), call.index);
    const prefix = rawPrefix.replace(ASSIGNMENT_PREFIX, "").trimEnd();
    if (IMMEDIATE_GUARD.test(prefix)) count += 1;
  }
  return count;
}

export function evaluateReactHookOrder(result: VerifiedTurn): Candidate | null {
  const context = verifyReactEdit(result);
  if (!context) return null;
  const before = countConditionalHooks(context, "before");
  const after = countConditionalHooks(context, "after");
  if (after === 0 || after <= before) return null;

  const hint = `${SOURCE_LABEL} 本次编辑在 ${context.edit.path} 新增条件分支或提前返回后的 React Hook 调用；请保持每次渲染的 Hook 顺序一致，把条件移入 Hook 内部或拆出独立组件。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E10_RULE_ID,
    upstreamId: E10_UPSTREAM_ID,
    priority: E10_PRIORITY,
    factKey: `${E10_RULE_ID}:${E10_UPSTREAM_ID}:${JSON.stringify([context.edit.path, after])}`,
    hint,
  };
}
