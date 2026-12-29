import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { inspectTestProgress, type TestProgressFacts } from "../test-progress.ts";

// Upstream ID: guard/timeout-liveness-triage (independent implementation).
export const R07_PRIORITY = 45;

export function buildTimeoutLivenessHint(timeoutSeconds: number, facts: TestProgressFacts): string {
  const unclosed = facts.openStartLine === undefined ? "" : `，第 ${facts.openStartLine} 行起有未闭合项`;
  return `${SOURCE_LABEL} 命令在 ${timeoutSeconds} 秒时限后被宿主超时终止；超时前可辨测试进度已完成 ${facts.completed} 项（末次进度第 ${facts.lastProgressLine} 行）${unclosed}。不认定末次进度项为卡点。`;
}

export function evaluateTimeoutLivenessTriage(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.timeoutSeconds !== "number") return null;
  if (typeof result.bashOutput !== "string") return null;
  const facts = inspectTestProgress(result.bashOutput);
  if (!facts) return null;
  const hint = buildTimeoutLivenessHint(result.timeoutSeconds, facts);
  if (!isHintWithinLimit(hint)) return null;
  const factKey = `R07:timeout-liveness-triage:${result.timeoutSeconds}:${facts.completed}:${facts.lastProgressLine}:${facts.openStartLine ?? "none"}`;
  return {
    ruleId: "R07",
    upstreamId: "timeout-liveness-triage",
    priority: R07_PRIORITY,
    factKey,
    hint,
  };
}
