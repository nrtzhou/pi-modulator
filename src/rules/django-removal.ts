import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { countDjangoDirectRemovals } from "../django-migration-evidence.ts";
import { hasDjangoProjectEvidence, isDjangoMigrationPath } from "../django-schema-evidence.ts";
import { reconstructEditTexts, verifySuccessfulEdit } from "../edit-replay.ts";

// Upstream ID: django / django-removal (independent implementation).
// E29 counts only newly added direct RemoveField/DeleteModel operations in a
// numbered Django migration; state-only or nested operations stay silent.
export const E29_PRIORITY = 60;

export function evaluateDjangoRemoval(result: VerifiedTurn): Candidate | null {
  if (result.isError !== false || result.toolName !== "edit") return null;
  const edit = verifySuccessfulEdit(result);
  if (!edit || !isDjangoMigrationPath(edit.path)) return null;
  if (!hasDjangoProjectEvidence(result, edit.path)) return null;
  const texts = reconstructEditTexts(result, edit);
  if (!texts) return null;
  const before = countDjangoDirectRemovals(texts.before);
  const after = countDjangoDirectRemovals(texts.after);
  if (after <= before) return null;
  const delta = after - before;
  const hint =
    `${SOURCE_LABEL} 本次编辑在 Django 迁移 ${edit.path} 的 operations 新增 ${delta} 个直接移除操作` +
    "（RemoveField/DeleteModel）；不推断改名，不授权迁移，请核对数据保留。";
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "E29",
    upstreamId: "django-removal",
    priority: E29_PRIORITY,
    factKey: `E29:django-removal:${JSON.stringify([edit.path, after])}`,
    hint,
  };
}
