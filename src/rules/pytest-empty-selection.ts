import type { Candidate, VerifiedTurn } from "../types.ts";
import { isPlainObject } from "../json.ts";
import { parseDirectPytestCommand } from "../pytest-command.ts";
import { isPytestEmptySelectionOutput } from "../pytest-output.ts";

// Upstream ID: python-pytest / pytest-empty-selection (independent implementation).
export const F03_SOURCE_LABEL = "[pi-modulator · 观察，非工具原文]";
export const F03_HINT =
  `${F03_SOURCE_LABEL} pytest 退出码 5，本次零选中用例（不同于断言失败或用法错误）；当前改动未被这次运行验证，请核对 pytest 根目录、配置和选择器后重新运行预期用例。`;

export function evaluatePytestEmptySelection(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true || result.exitCode !== 5) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const parsed = parseDirectPytestCommand(result.input.command);
  if (!parsed) return null;
  if (!isPytestEmptySelectionOutput(result.bashOutput)) return null;
  return {
    ruleId: "F03",
    upstreamId: "pytest-empty-selection",
    priority: 50,
    factKey: `F03:pytest-empty-selection:${JSON.stringify(parsed.tokens)}`,
    hint: F03_HINT,
  };
}
