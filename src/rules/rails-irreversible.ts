import { SOURCE_LABEL } from "../budget.ts";
import { hasRailsIrreversibleMigration } from "../migration-output.ts";
import { evaluateMigrationDiagnostic } from "../migration-rule.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: rails-irreversible (independent implementation).
export const F17_HINT =
  `${SOURCE_LABEL} Rails 回滚/向下迁移/重做明确报不可逆迁移（IrreversibleMigration）；操作被中止，不代表数据已恢复，请人工评估。`;

export function evaluateRailsIrreversible(result: VerifiedTurn): Candidate | null {
  return evaluateMigrationDiagnostic(result, {
    ruleId: "F17",
    upstreamId: "rails-irreversible",
    priority: 60,
    family: "rails",
    subcommands: ["db:rollback", "db:migrate:down", "db:migrate:redo"],
    matches: hasRailsIrreversibleMigration,
    hint: F17_HINT,
  });
}
