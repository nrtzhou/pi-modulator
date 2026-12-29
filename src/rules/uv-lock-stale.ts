import { SOURCE_LABEL } from "../budget.ts";
import { bashDiagnosticEvidence } from "../diagnostic-evidence.ts";
import { isToolExecutable } from "../direct-command.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: uv / uv-lock-stale (independent implementation).
export const F06_HINT =
  `${SOURCE_LABEL} uv 报 uv.lock 已过期，且诊断中的 --check/--locked 与本次调用选项一致；这不等于环境安装失败，也不决定应刷新锁还是复现旧环境，请按项目约束保留该检查。`;

const STALE_LOCK_DIAGNOSTIC =
  /^[ \t]*(?:error:[ \t]*)?The lockfile at `(?:[^`\r\n]+\/)?uv\.lock` needs to be updated, but `(--check|--locked)` was provided\.[ \t]*$/;

function staleLockFlag(cleaned: string): "--check" | "--locked" | null {
  let found: "--check" | "--locked" | null = null;
  for (const line of cleaned.split("\n")) {
    const match = STALE_LOCK_DIAGNOSTIC.exec(line);
    if (!match) continue;
    const flag = match[1] === "--check" ? "--check" : "--locked";
    if (found !== null && found !== flag) return null;
    found = flag;
  }
  return found;
}

export function evaluateUvLockStale(result: VerifiedTurn): Candidate | null {
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence || !isToolExecutable(evidence.words[0], "uv")) return null;
  const action = evidence.words[1];
  const args = evidence.words.slice(2);
  let expectedFlag: "--check" | "--locked";
  if (action === "lock") {
    if (!args.includes("--check")) return null;
    expectedFlag = "--check";
  } else if (action === "sync") {
    if (!args.includes("--locked")) return null;
    expectedFlag = "--locked";
  } else if (action === "run") {
    if (args[0] !== "--locked") return null;
    expectedFlag = "--locked";
  } else {
    return null;
  }
  if (staleLockFlag(evidence.output) !== expectedFlag) return null;
  return {
    ruleId: "F06",
    upstreamId: "uv-lock-stale",
    priority: 50,
    factKey: `F06:uv-lock-stale:${JSON.stringify(evidence.words)}`,
    hint: F06_HINT,
  };
}
