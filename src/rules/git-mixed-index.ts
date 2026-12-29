import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { extractGitStatus } from "../git-status.ts";

// Upstream ID: git / git-mixed-index (independent implementation).
// E03 (unmerged) has higher priority and wins when one status shows both.
export const E04_RULE_ID = "E04";
export const E04_UPSTREAM_ID = "git-mixed-index";
export const E04_PRIORITY = 60;

export function evaluateGitMixedIndex(result: VerifiedTurn): Candidate | null {
  const status = extractGitStatus(result);
  if (!status) return null;
  if (status.unmergedPaths.length > 0) return null;
  if (status.stagedCount === 0) return null;
  const unstagedOrUntracked = status.unstagedCount + status.untrackedCount;
  if (unstagedOrUntracked === 0) return null;
  const hint = `${SOURCE_LABEL} git status 同时显示已暂存 ${status.stagedCount} 项与未暂存/未跟踪 ${unstagedOrUntracked} 项；两类改动可能来源不同，请分别核对暂存区与工作区，不要一并提交。`;
  if (!isHintWithinLimit(hint)) return null;
  const entryKey = status.entries
    .map((entry) => `${entry.xy}:${entry.path ?? ""}`)
    .sort()
    .join("\n");
  return {
    ruleId: E04_RULE_ID,
    upstreamId: E04_UPSTREAM_ID,
    priority: E04_PRIORITY,
    factKey: `${E04_RULE_ID}:${E04_UPSTREAM_ID}:${entryKey}`,
    hint,
  };
}
