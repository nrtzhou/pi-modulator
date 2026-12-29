import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  diffDjangoModelShapes,
  hasDjangoProjectEvidence,
  isDjangoModelPath,
  parseDjangoModelShape,
} from "../django-schema-evidence.ts";
import { reconstructEditTexts, verifySuccessfulEdit, verifySuccessfulWrite } from "../edit-replay.ts";
import { findLatestSafeCompleteRead } from "../seen-project.ts";

// Upstream ID: django / django-schema (independent implementation).
// E28 describes confirmed Django model field changes only and never
// authorizes generating or applying migrations.
export const E28_PRIORITY = 60;

function countFields(shape: ReturnType<typeof parseDjangoModelShape>): number {
  let count = 0;
  for (const fields of shape.values()) count += fields.size;
  return count;
}

export function evaluateDjangoSchema(result: VerifiedTurn): Candidate | null {
  if (result.isError !== false) return null;
  if (result.toolName !== "edit" && result.toolName !== "write") return null;
  if (result.toolName === "write") {
    const written = verifySuccessfulWrite(result);
    if (!written || !isDjangoModelPath(written.path)) return null;
    if (!hasDjangoProjectEvidence(result, written.path)) return null;
    const shape = parseDjangoModelShape(written.content);
    const fields = countFields(shape);
    if (fields === 0) return null;
    const prior = findLatestSafeCompleteRead(result, written.path);
    if (prior && diffDjangoModelShapes(parseDjangoModelShape(prior.text), shape).length === 0) return null;
    const hint =
      `${SOURCE_LABEL} 本次写入确认 Django 模型文件 ${written.path} 的字段结构（${fields} 个字段声明）；` +
      "不授权生成或应用迁移，请核对迁移归属与项目流程。";
    if (!isHintWithinLimit(hint)) return null;
    return {
      ruleId: "E28",
      upstreamId: "django-schema",
      priority: E28_PRIORITY,
      factKey: `E28:django-schema:${JSON.stringify([written.path, "write", fields])}`,
      hint,
    };
  }

  const edit = verifySuccessfulEdit(result);
  if (!edit || !isDjangoModelPath(edit.path)) return null;
  if (!hasDjangoProjectEvidence(result, edit.path)) return null;
  const texts = reconstructEditTexts(result, edit);
  if (!texts) return null;
  const changed = diffDjangoModelShapes(parseDjangoModelShape(texts.before), parseDjangoModelShape(texts.after));
  if (changed.length === 0) return null;
  const hint =
    `${SOURCE_LABEL} 本次编辑改变 Django 模型文件 ${edit.path} 的字段结构（${changed.length} 处）；` +
    "不授权生成或应用迁移，请核对迁移归属与项目流程。";
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "E28",
    upstreamId: "django-schema",
    priority: E28_PRIORITY,
    factKey: `E28:django-schema:${JSON.stringify([
      edit.path,
      "edit",
      changed.length,
      edit.change.firstChangedLine,
    ])}`,
    hint,
  };
}
