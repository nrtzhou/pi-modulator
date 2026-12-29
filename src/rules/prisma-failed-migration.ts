import { SOURCE_LABEL } from "../budget.ts";
import { hasPrismaFailedMigration, hasPrismaShadowDatabaseError } from "../migration-output.ts";
import { evaluateMigrationDiagnostic } from "../migration-rule.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: prisma-failed-migration (independent implementation).
// A P3006 shadow-database replay failure is reported once by F13 instead.
export const F14_HINT =
  `${SOURCE_LABEL} Prisma 迁移命令明确报迁移失败（P3009/P3018 或失败标记）；迁移未完成，请核对失败迁移状态，勿据此推断已应用进度。`;

function matchesFailedMigration(output: string): boolean {
  if (hasPrismaShadowDatabaseError(output)) return false;
  return hasPrismaFailedMigration(output);
}

export function evaluatePrismaFailedMigration(result: VerifiedTurn): Candidate | null {
  return evaluateMigrationDiagnostic(result, {
    ruleId: "F14",
    upstreamId: "prisma-failed-migration",
    priority: 60,
    family: "prisma",
    subcommands: ["dev", "deploy", "status"],
    matches: matchesFailedMigration,
    hint: F14_HINT,
  });
}
