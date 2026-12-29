import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { parseDirectFlutterAnalyzeCommand } from "../web-mobile-command.ts";
import { isFlutterAsyncContextOutput } from "../web-mobile-output.ts";

// Upstream ID: flutter / flutter-async-context (independent implementation).
export const F20_HINT =
  `${SOURCE_LABEL} Dart 或 Flutter 分析报 use_build_context_synchronously：异步等待后仍使用 BuildContext；请确认该 context 在等待后仍 mounted，并测试等待期间离开页面的情况。`;

export function evaluateFlutterAsyncContext(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true || typeof result.exitCode !== "number" || result.exitCode === 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const parsed = parseDirectFlutterAnalyzeCommand(result.input.command);
  if (!parsed) return null;
  if (!isFlutterAsyncContextOutput(result.bashOutput)) return null;
  return {
    ruleId: "F20",
    upstreamId: "flutter-async-context",
    priority: 50,
    factKey: `F20:flutter-async-context:${JSON.stringify(parsed.tokens)}`,
    hint: F20_HINT,
  };
}
