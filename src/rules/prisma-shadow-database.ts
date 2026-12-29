import { SOURCE_LABEL } from "../budget.ts";
import { hasPrismaShadowDatabaseError } from "../migration-output.ts";
import { evaluateMigrationDiagnostic } from "../migration-rule.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: prisma-shadow-database (independent implementation).
// Takes precedence over a nested P3018 (F14 excludes any P3006 output).
export const F13_HINT =
  `${SOURCE_LABEL} Prisma 开发迁移报 P3006：影子库重放失败，当前迁移未完成；请核对影子库权限与迁移历史后再决定如何处理。`;

export function evaluatePrismaShadowDatabase(result: VerifiedTurn): Candidate | null {
  return evaluateMigrationDiagnostic(result, {
    ruleId: "F13",
    upstreamId: "prisma-shadow-database",
    priority: 70,
    family: "prisma",
    subcommands: ["dev"],
    matches: hasPrismaShadowDatabaseError,
    hint: F13_HINT,
  });
}
