import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { collectEditTransition, hasValdiProject, parseModuleImports } from "../framework-edit-evidence.ts";

// Upstream ID: valdi / valdi-react-hook (independent implementation).
export const E16_RULE_ID = "E16";
export const E16_UPSTREAM_ID = "valdi-react-hook";
export const E16_PRIORITY = 55;

const HOOK_CALL =
  /(?<![\w$.])(use(?:Effect|LayoutEffect|InsertionEffect|State|Reducer|Memo|Callback|Ref|Context|Id|DebugValue|DeferredValue|Transition|SyncExternalStore|ImperativeHandle|Optimistic|ActionState|FormStatus)?)\s*(?:<[^;()]{1,128}>\s*)?\(/g;

function hasValdiClassComponent(text: string): boolean {
  const { code, has } = parseModuleImports(text);
  for (const match of code.matchAll(/\bextends\s+((?:Stateful)?Component)\b/g)) {
    if (has("valdi_core/src/Component", match[1])) return true;
  }
  return false;
}

function countReactHookCalls(text: string): number {
  const { code, has } = parseModuleImports(text);
  let count = 0;
  for (const match of code.matchAll(HOOK_CALL)) {
    if (has("react", match[1])) count += 1;
  }
  return count;
}

export function evaluateValdiReactHook(result: VerifiedTurn): Candidate | null {
  const transition = collectEditTransition(result);
  if (!transition) return null;
  if (!transition.path.endsWith(".tsx")) return null;
  if (!hasValdiProject(result, transition.path)) return null;
  if (!hasValdiClassComponent(transition.before) || !hasValdiClassComponent(transition.after)) return null;
  const beforeCount = countReactHookCalls(transition.before);
  const afterCount = countReactHookCalls(transition.after);
  if (afterCount === 0 || afterCount <= beforeCount) return null;
  const hint = `${SOURCE_LABEL} 本次修改在 ${transition.path} 的 Valdi 类组件文件新增 React Hook；请核对该渲染器是否支持 React Hook 或应改用 Valdi 生命周期。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E16_RULE_ID,
    upstreamId: E16_UPSTREAM_ID,
    priority: E16_PRIORITY,
    factKey: `${E16_RULE_ID}:${E16_UPSTREAM_ID}:${JSON.stringify([transition.path, afterCount])}`,
    hint,
  };
}
