import { SOURCE_LABEL } from "../budget.ts";
import { hasDjangoMigrationConflict } from "../migration-output.ts";
import { evaluateMigrationDiagnostic } from "../migration-rule.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: django-migration-conflict (independent implementation).
export const F15_HINT =
  `${SOURCE_LABEL} Django 迁移检测到同一迁移图的多个叶节点（迁移冲突）；未推定可自动合并，请人工核对迁移图后再决定如何处理。`;

export function evaluateDjangoMigrationConflict(result: VerifiedTurn): Candidate | null {
  return evaluateMigrationDiagnostic(result, {
    ruleId: "F15",
    upstreamId: "django-migration-conflict",
    priority: 60,
    family: "django",
    subcommands: ["migrate", "makemigrations"],
    matches: hasDjangoMigrationConflict,
    hint: F15_HINT,
  });
}
