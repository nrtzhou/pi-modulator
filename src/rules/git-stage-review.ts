import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { gitSuccessEvidence } from "../git-evidence.ts";
import { findLatestVisibleGitStatusBaseline } from "../git-history.ts";
import { isHintWithinLimit } from "../limits.ts";

// Upstream ID: git / git-stage-review (independent implementation).
export const E05_RULE_ID = "E05";
export const E05_UPSTREAM_ID = "git-stage-review";
export const E05_PRIORITY = 55;

export const E05_HINT =
  `${SOURCE_LABEL} 此前可见工作区存在改动；本次 git add -A/--all 为全仓范围暂存，可能包含任务外改动，请核对暂存范围（不推断实际入索引的文件）。`;

function isRepositoryWideAdd(words: string[]): boolean {
  if (words[0] !== "git" || words[1] !== "add") return false;
  const args = words.slice(2);
  return args.length === 1 && (args[0] === "-A" || args[0] === "--all");
}

export function evaluateGitStageReview(result: VerifiedTurn): Candidate | null {
  const evidence = gitSuccessEvidence(result, "add");
  if (!evidence || !isRepositoryWideAdd(evidence.words)) return null;
  const baseline = findLatestVisibleGitStatusBaseline(result);
  if (!baseline) return null;
  if (!isHintWithinLimit(E05_HINT)) return null;
  return {
    ruleId: E05_RULE_ID,
    upstreamId: E05_UPSTREAM_ID,
    priority: E05_PRIORITY,
    factKey: `${E05_RULE_ID}:${E05_UPSTREAM_ID}:${baseline.record.entryId}`,
    hint: E05_HINT,
  };
}
