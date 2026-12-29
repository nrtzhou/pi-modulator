import { SOURCE_LABEL } from "../budget.ts";
import { hasRailsPendingMigration } from "../migration-output.ts";
import { evaluateMigrationDiagnostic } from "../migration-rule.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: rails-pending-migration (independent implementation).
export const F16_HINT =
  `${SOURCE_LABEL} Rails 测试因存在待处理迁移而受阻；未推断目标数据库或执行权限，请核对后在有权限的环境中处理迁移。`;

export function evaluateRailsPendingMigration(result: VerifiedTurn): Candidate | null {
  return evaluateMigrationDiagnostic(result, {
    ruleId: "F16",
    upstreamId: "rails-pending-migration",
    priority: 60,
    family: "rails",
    subcommands: ["test", "test:system"],
    matches: hasRailsPendingMigration,
    hint: F16_HINT,
  });
}
