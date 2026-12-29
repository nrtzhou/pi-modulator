import { SOURCE_LABEL } from "../budget.ts";
import { isGoModuleDriftOutput, parseGoDiagnosticCommand } from "../go-diagnostic.ts";
import { isPlainObject } from "../json.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: go / go-module-drift (independent implementation).
export const GO_MODULE_DRIFT_HINT =
  `${SOURCE_LABEL} Go 命令明确要求更新 go.mod（模块清单与当前源码或工作区不一致），不同于普通编译错误；未授权整理依赖，请先核对模块与工作区再决定是否更新。`;

export function evaluateGoModuleDrift(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || result.exitCode === 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  if (!parseGoDiagnosticCommand(result.input.command)) return null;
  if (!isGoModuleDriftOutput(result.bashOutput)) return null;
  return {
    ruleId: "F09",
    upstreamId: "go-module-drift",
    priority: 50,
    factKey: "F09:go-module-drift",
    hint: GO_MODULE_DRIFT_HINT,
  };
}
