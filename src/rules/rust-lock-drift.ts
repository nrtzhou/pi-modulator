import { SOURCE_LABEL } from "../budget.ts";
import { isCargoLockDriftOutput, parseLockedCargoCommand } from "../cargo-diagnostic.ts";
import { isPlainObject } from "../json.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: rust / rust-lock-drift (independent implementation).
export const RUST_LOCK_DRIFT_HINT =
  `${SOURCE_LABEL} Cargo 在自身 --locked 模式下拒绝更新已有 Cargo.lock（非缺锁或解析失败）；未授权改动锁文件，请先核对清单与工作区再决定如何处理。`;

export function evaluateRustLockDrift(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || result.exitCode === 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  if (!parseLockedCargoCommand(result.input.command)) return null;
  if (!isCargoLockDriftOutput(result.bashOutput)) return null;
  return {
    ruleId: "F10",
    upstreamId: "rust-lock-drift",
    priority: 50,
    factKey: "F10:rust-lock-drift",
    hint: RUST_LOCK_DRIFT_HINT,
  };
}
