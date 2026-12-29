import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { gitSuccessEvidence } from "../git-evidence.ts";
import { isHintWithinLimit } from "../limits.ts";

// Upstream ID: git / git-clean-preview (independent implementation).
export const E06_RULE_ID = "E06";
export const E06_UPSTREAM_ID = "git-clean-preview";
export const E06_PRIORITY = 55;

const SHORT_FLAGS = /^-[ndfxXnq]+$/;
const REMOVE_TARGET_LINE = /^(?:Would remove|将删除) (.+)$/;

export function parseGitCleanPreviewCommand(words: string[]): boolean {
  if (words.length < 3 || words[0] !== "git" || words[1] !== "clean") return false;
  let dryRun = false;
  let pathsOnly = false;
  for (const arg of words.slice(2)) {
    if (pathsOnly) continue;
    if (arg === "--") {
      pathsOnly = true;
      continue;
    }
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg.startsWith("--")) return false;
    if (arg.startsWith("-")) {
      if (!SHORT_FLAGS.test(arg)) return false;
      if (arg.includes("n")) dryRun = true;
      continue;
    }
    // Optional pathspec tokens preserve the dry-run preview contract.
  }
  return dryRun;
}

export function parseGitCleanPreviewTargets(output: string): string[] | null {
  const targets: string[] = [];
  for (const line of output.split("\n")) {
    if (line.length === 0) continue;
    const match = REMOVE_TARGET_LINE.exec(line);
    if (!match) return null;
    if (match[1].trim().length === 0) return null;
    targets.push(match[1]);
  }
  return targets.length > 0 ? targets : null;
}

export function evaluateGitCleanPreview(result: VerifiedTurn): Candidate | null {
  const evidence = gitSuccessEvidence(result, "clean");
  if (!evidence) return null;
  if (!parseGitCleanPreviewCommand(evidence.words)) return null;
  const targets = parseGitCleanPreviewTargets(evidence.output);
  if (!targets) return null;
  const hint = `${SOURCE_LABEL} 本次 git clean 预览列出 ${targets.length} 个将删除目标；请先核对目标与授权范围，这不授权执行删除。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E06_RULE_ID,
    upstreamId: E06_UPSTREAM_ID,
    priority: E06_PRIORITY,
    factKey: `${E06_RULE_ID}:${E06_UPSTREAM_ID}:${JSON.stringify(targets)}`,
    hint,
  };
}
