import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { reconstructEditTexts, verifySuccessfulEdit } from "../edit-replay.ts";
import {
  diffRailsSnapshotShapes,
  hasRailsProjectEvidence,
  isRailsSchemaPath,
  railsSnapshotShape,
} from "../rails-schema-evidence.ts";

// Upstream ID: rails / rails-snapshot-edit (independent implementation).
// E31 compares structural directives before and after a directly edited
// generated db/schema.rb; version, comment and whitespace-only edits stay
// silent.
export const E31_PRIORITY = 60;

export function evaluateRailsSnapshotEdit(result: VerifiedTurn): Candidate | null {
  if (result.isError !== false || result.toolName !== "edit") return null;
  const edit = verifySuccessfulEdit(result);
  if (!edit || !isRailsSchemaPath(edit.path)) return null;
  if (!hasRailsProjectEvidence(result, edit.path)) return null;
  const texts = reconstructEditTexts(result, edit);
  if (!texts) return null;
  const before = railsSnapshotShape(texts.before);
  const after = railsSnapshotShape(texts.after);
  if (!before || !after) return null;
  const changes = diffRailsSnapshotShapes(before, after);
  if (changes === 0) return null;
  const hint =
    `${SOURCE_LABEL} 本次编辑直接修改 Rails 结构快照 ${edit.path} 的结构指令；` +
    "仅改快照不会更新既有数据库，不授权迁移，请与对应迁移核对。";
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "E31",
    upstreamId: "rails-snapshot-edit",
    priority: E31_PRIORITY,
    factKey: `E31:rails-snapshot-edit:${JSON.stringify([
      edit.path,
      edit.change.firstChangedLine,
      before.length,
      after.length,
    ])}`,
    hint,
  };
}
