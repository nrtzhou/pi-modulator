import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateDjangoMigrationConflict } from "./django-migration-conflict.ts";
import { evaluatePrismaFailedMigration } from "./prisma-failed-migration.ts";
import { evaluatePrismaShadowDatabase } from "./prisma-shadow-database.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateRailsIrreversible } from "./rails-irreversible.ts";
import { evaluateRailsPendingMigration } from "./rails-pending-migration.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  return [
    evaluatePytestEmptySelection(result),
    evaluatePrismaShadowDatabase(result),
    evaluatePrismaFailedMigration(result),
    evaluateDjangoMigrationConflict(result),
    evaluateRailsPendingMigration(result),
    evaluateRailsIrreversible(result),
  ].filter((candidate): candidate is Candidate => candidate !== null);
}
