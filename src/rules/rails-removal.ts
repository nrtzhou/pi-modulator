import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { reconstructEditTexts, verifySuccessfulEdit } from "../edit-replay.ts";
import {
  countRailsForwardRemovals,
  hasRailsProjectEvidence,
  isRailsMigrationPath,
} from "../rails-schema-evidence.ts";

// Upstream ID: rails / rails-removal (independent implementation).
// E30 reports only newly added direct column/table removals in forward or
// bidirectional migration methods; reverse migrations and dynamic helpers
// stay silent.
export const E30_PRIORITY = 60;

export function evaluateRailsRemoval(result: VerifiedTurn): Candidate | null {
  if (result.isError !== false || result.toolName !== "edit") return null;
  const edit = verifySuccessfulEdit(result);
  if (!edit || !isRailsMigrationPath(edit.path)) return null;
  if (!hasRailsProjectEvidence(result, edit.path)) return null;
  const texts = reconstructEditTexts(result, edit);
  if (!texts) return null;
  const before = countRailsForwardRemovals(texts.before);
  const after = countRailsForwardRemovals(texts.after);
  if (after <= before) return null;
  const delta = after - before;
  const hint =
    `${SOURCE_LABEL} 本次编辑在 Rails 迁移 ${edit.path} 的 up/change 新增 ${delta} 个明确删列或删表操作；` +
    "不授权迁移，请核对旧数据依赖与迁移归属。";
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "E30",
    upstreamId: "rails-removal",
    priority: E30_PRIORITY,
    factKey: `E30:rails-removal:${JSON.stringify([edit.path, after])}`,
    hint,
  };
}
