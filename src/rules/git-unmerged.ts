import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import { extractGitStatus } from "../git-status.ts";
import { collectDiff3ConflictEvidence, type ConflictHunk, type ConflictRange } from "./diff3-conflict.ts";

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

function formatRange(range: ConflictRange | null): string {
  if (!range) return "空";
  return range.startLine === range.endLine ? `L${range.startLine}` : `L${range.startLine}-L${range.endLine}`;
}

function rangeKey(range: ConflictRange | null): string {
  return range ? `${range.startLine}-${range.endLine}` : "empty";
}

function enhancedHint(path: string, count: number, hunks: ConflictHunk[]): string | null {
  const first = hunks[0];
  if (!first) return null;
  const ranges = `基线 ${formatRange(first.base)}、当前侧 ${formatRange(first.ours)}、传入侧 ${formatRange(first.theirs)}`;
  const multi = hunks.length > 1 ? `（首处共 ${hunks.length} 处）` : "";
  const make = (phrase: string) =>
    `${SOURCE_LABEL} git status ${phrase}；此前完整三方标记区间：${ranges}${multi}。请先解决冲突标记，不要直接暂存或提交。`;
  let hint = make(count === 1 ? `未合并路径 ${path}` : `未合并路径 ${path}（共 ${count} 个）`);
  if (!isHintWithinLimit(hint)) hint = make(`未合并路径 ${path}`);
  return isHintWithinLimit(hint) ? hint : null;
}

export function evaluateGitUnmerged(result: VerifiedTurn): Candidate | null {
  const status = extractGitStatus(result);
  if (!status) return null;
  const count = status.unmergedPaths.length;
  if (count === 0) return null;
  const sortedPaths = [...status.unmergedPaths].sort();
  const sortedKey = JSON.stringify(sortedPaths);
  const diff3 = collectDiff3ConflictEvidence(result, status.unmergedPaths);
  if (diff3) {
    const first = diff3.hunks[0];
    if (!first) return null;
    const hint = enhancedHint(diff3.path, count, diff3.hunks);
    if (!hint) return null;
    const diff3Key = JSON.stringify([diff3.path, diff3.hunks.length, rangeKey(first.base), rangeKey(first.ours), rangeKey(first.theirs)]);
    return {
      ruleId: E03_RULE_ID,
      upstreamId: E03_UPSTREAM_ID,
      priority: E03_PRIORITY,
      factKey: `${E03_RULE_ID}:${E03_UPSTREAM_ID}:${sortedKey}:diff3:${diff3Key}`,
      hint,
    };
  }
  const safePath = safeFirstUnmergedPath(status.unmergedPaths);
  const hint = baseHint(count, safePath);
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E03_RULE_ID,
    upstreamId: E03_UPSTREAM_ID,
    priority: E03_PRIORITY,
    factKey: `${E03_RULE_ID}:${E03_UPSTREAM_ID}:${sortedKey}`,
    hint,
  };
}
