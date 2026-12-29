import { SOURCE_LABEL } from "../budget.ts";
import { isToolExecutable, parseDirectCommand } from "../direct-command.ts";
import { normalizeDiagnosticText } from "../diagnostic-text.ts";
import { isPlainObject } from "../json.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: uv / uv-lock-stale (independent implementation).
export const F06_HINT =
  `${SOURCE_LABEL} uv 报 uv.lock 已过期，且诊断中的 --check/--locked 与本次调用选项一致；这不等于环境安装失败，也不决定应刷新锁还是复现旧环境，请按项目约束保留该检查。`;

const STALE_LOCK_DIAGNOSTIC =
  /^[ \t]*(?:error:[ \t]*)?The lockfile at `(?:[^`\r\n]+\/)?uv\.lock` needs to be updated, but `(--check|--locked)` was provided\.[ \t]*$/;

function staleLockFlag(output: string): "--check" | "--locked" | null {
  const cleaned = normalizeDiagnosticText(output);
  if (cleaned === null) return null;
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
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || result.exitCode <= 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const tokens = parseDirectCommand(result.input.command);
  if (!tokens || !isToolExecutable(tokens[0], "uv")) return null;
  const action = tokens[1];
  const args = tokens.slice(2);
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
  if (staleLockFlag(result.bashOutput) !== expectedFlag) return null;
  return {
    ruleId: "F06",
    upstreamId: "uv-lock-stale",
    priority: 50,
    factKey: `F06:uv-lock-stale:${JSON.stringify(tokens)}`,
    hint: F06_HINT,
  };
}
