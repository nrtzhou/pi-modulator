import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { parseDirectNodeTestCommand } from "../node-test-command.ts";
import { buildNodeTestFailureIndex, type NodeTestFailureIndex } from "../node-test-report.ts";

// Upstream ID: universal/shell-output-compact (independent implementation).
export const F02_PRIORITY = 40;

export function buildShellOutputCompactHint(index: NodeTestFailureIndex): string {
  const listed = index.categories
    .map((category) => `${category.category} ×${category.count}（首处 L${category.firstLine}）`)
    .join("，");
  return `${SOURCE_LABEL} 输出内 ${index.failureCount} 处失败：${listed}。仅按类别，不推定同根。`;
}

export function evaluateShellOutputCompact(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || result.exitCode === 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  if (!parseDirectNodeTestCommand(result.input.command)) return null;
  const index = buildNodeTestFailureIndex(result.bashOutput);
  if (!index) return null;
  const hint = buildShellOutputCompactHint(index);
  if (!isHintWithinLimit(hint)) return null;
  const categories = index.categories.map((category) => `${category.category}:${category.count}:${category.firstLine}`).join(",");
  return {
    ruleId: "F02",
    upstreamId: "shell-output-compact",
    priority: F02_PRIORITY,
    factKey: `F02:shell-output-compact:${index.failureCount}:${categories}`,
    hint,
  };
}
