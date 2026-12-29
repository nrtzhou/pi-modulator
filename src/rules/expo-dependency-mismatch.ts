import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { parseDirectExpoCheckCommand } from "../web-mobile-command.ts";
import { isExpoDependencyMismatchOutput } from "../web-mobile-output.ts";

// Upstream ID: expo / expo-dependency-mismatch (independent implementation).
export const F19_HINT =
  `${SOURCE_LABEL} Expo Doctor 或 expo install --check 报 SDK 依赖版本不一致；请核对已安装 SDK、报告版本与项目排除配置，仅按授权调整受影响包，不要自动安装依赖。`;

export function evaluateExpoDependencyMismatch(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true || typeof result.exitCode !== "number" || result.exitCode === 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const parsed = parseDirectExpoCheckCommand(result.input.command);
  if (!parsed) return null;
  if (!isExpoDependencyMismatchOutput(result.bashOutput)) return null;
  return {
    ruleId: "F19",
    upstreamId: "expo-dependency-mismatch",
    priority: 50,
    factKey: `F19:expo-dependency-mismatch:${JSON.stringify(parsed.tokens)}`,
    hint: F19_HINT,
  };
}
