import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateComposeStoppedService } from "./compose-stopped-service.ts";
import { evaluateDjangoMigrationConflict } from "./django-migration-conflict.ts";
import { evaluateGitPushRejected } from "./git-push-rejected.ts";
import { evaluatePrismaFailedMigration } from "./prisma-failed-migration.ts";
import { evaluatePrismaShadowDatabase } from "./prisma-shadow-database.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateRailsIrreversible } from "./rails-irreversible.ts";
import { evaluateRailsPendingMigration } from "./rails-pending-migration.ts";
import { evaluateTerraformStalePlan } from "./terraform-stale-plan.ts";
import { evaluateTerraformStateLock } from "./terraform-state-lock.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  return [
    evaluatePytestEmptySelection(result),
    evaluatePrismaShadowDatabase(result),
    evaluatePrismaFailedMigration(result),
    evaluateDjangoMigrationConflict(result),
    evaluateRailsPendingMigration(result),
    evaluateRailsIrreversible(result),
    evaluateComposeStoppedService(result),
    evaluateTerraformStalePlan(result),
    evaluateTerraformStateLock(result),
    evaluateGitPushRejected(result),
  ].filter((candidate): candidate is Candidate => candidate !== null);
}
