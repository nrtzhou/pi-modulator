import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { isMixLockMismatchOutput, parseMixCommand } from "../mix-diagnostic.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: elixir / elixir-lock-mismatch (independent implementation).
export const ELIXIR_LOCK_MISMATCH_HINT =
  `${SOURCE_LABEL} Mix 报告所列依赖与 mix.lock 不一致（不是未下载依赖）；未授权更新或获取依赖，请先核对项目、环境与锁文件后按项目流程处理。`;

export function evaluateElixirLockMismatch(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || result.exitCode === 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const parsed = parseMixCommand(result.input.command);
  if (!parsed || (parsed.task !== "test" && parsed.task !== "compile")) return null;
  if (!isMixLockMismatchOutput(result.bashOutput)) return null;
  return {
    ruleId: "F11",
    upstreamId: "elixir-lock-mismatch",
    priority: 50,
    factKey: "F11:elixir-lock-mismatch",
    hint: ELIXIR_LOCK_MISMATCH_HINT,
  };
}
