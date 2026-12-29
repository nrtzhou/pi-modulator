import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import { extractGitStatus } from "../git-status.ts";

// Upstream ID: git / git-unmerged (independent implementation).
export const E03_RULE_ID = "E03";
export const E03_UPSTREAM_ID = "git-unmerged";
export const E03_PRIORITY = 70;

function safeFirstUnmergedPath(paths: string[]): string | null {
  for (const raw of paths) {
    const safe = normalizeSafeRelativePath(raw);
    if (safe) return safe;
  }
  return null;
}

function baseHint(count: number, safePath: string | null): string {
  if (count === 1 && safePath) {
    return `${SOURCE_LABEL} git status 显示未合并路径 ${safePath}；请先解决冲突标记，不要直接暂存或提交。`;
  }
  if (safePath) {
    return `${SOURCE_LABEL} git status 显示 ${count} 个未合并路径（含 ${safePath}）；请先解决冲突标记，不要直接暂存或提交。`;
  }
  return `${SOURCE_LABEL} git status 显示 ${count} 个未合并路径；请先解决冲突标记，不要直接暂存或提交。`;
}

export function evaluateGitUnmerged(result: VerifiedTurn): Candidate | null {
  const status = extractGitStatus(result);
  if (!status) return null;
  const count = status.unmergedPaths.length;
  if (count === 0) return null;
  const safePath = safeFirstUnmergedPath(status.unmergedPaths);
  const hint = baseHint(count, safePath);
  if (!isHintWithinLimit(hint)) return null;
  const sortedPaths = [...status.unmergedPaths].sort();
  return {
    ruleId: E03_RULE_ID,
    upstreamId: E03_UPSTREAM_ID,
    priority: E03_PRIORITY,
    factKey: `${E03_RULE_ID}:${E03_UPSTREAM_ID}:${JSON.stringify(sortedPaths)}`,
    hint,
  };
}
