import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { bashDiagnosticEvidence } from "../diagnostic-evidence.ts";

// Upstream ID: git / git-push-rejected (independent implementation).
export const F24_RULE_ID = "F24";
export const F24_UPSTREAM_ID = "git-push-rejected";
export const F24_PRIORITY = 50;

const ALLOWED_PUSH_FLAGS = new Set(["--porcelain", "--set-upstream", "-u"]);
const NORMAL_REJECTED =
  /^ ?! +\[rejected\] +\S+ -> \S+ \((non-fast-forward|fetch first)\)$/m;
const PORCELAIN_REJECTED =
  /^!\t[^:\s]+:[^:\s]+\t\[rejected\] \((non-fast-forward|fetch first)\)$/m;

export const F24_NON_FAST_FORWARD_HINT =
  `${SOURCE_LABEL} 本次 git push 有引用因非快进被拒（远端历史与本地不同）；请先核对目标与引用，这不授权强制推送。`;

export const F24_FETCH_FIRST_HINT =
  `${SOURCE_LABEL} 本次 git push 有引用因需先获取被拒（远端有本地未见的提交）；请先核对目标与引用，这不授权强制推送。`;

function gitPushOptions(words: string[]): { porcelain: boolean } | null {
  if (words[0] !== "git" || words[1] !== "push") return null;
  const args = words.slice(2);
  for (const arg of args) {
    if (arg.startsWith("-") && !ALLOWED_PUSH_FLAGS.has(arg)) return null;
  }
  return { porcelain: args.includes("--porcelain") };
}

export function evaluateGitPushRejected(result: VerifiedTurn): Candidate | null {
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence) return null;
  const options = gitPushOptions(evidence.words);
  if (!options) return null;
  const pattern = options.porcelain ? PORCELAIN_REJECTED : NORMAL_REJECTED;
  const match = pattern.exec(evidence.output);
  if (!match) return null;
  const reason = match[1];
  if (reason !== "non-fast-forward" && reason !== "fetch first") return null;
  const hint = reason === "fetch first" ? F24_FETCH_FIRST_HINT : F24_NON_FAST_FORWARD_HINT;
  return {
    ruleId: F24_RULE_ID,
    upstreamId: F24_UPSTREAM_ID,
    priority: F24_PRIORITY,
    factKey: `${F24_RULE_ID}:${F24_UPSTREAM_ID}:${reason}:${JSON.stringify(evidence.words)}`,
    hint,
  };
}
