import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateComposeStoppedService } from "./compose-stopped-service.ts";
import { evaluateDjangoMigrationConflict } from "./django-migration-conflict.ts";
import { evaluateEditMismatch } from "./edit-mismatch.ts";
import { evaluateElixirLockMismatch } from "./elixir-lock-mismatch.ts";
import { evaluateElixirTestPath } from "./elixir-test-path.ts";
import { evaluateExpoDependencyMismatch } from "./expo-dependency-mismatch.ts";
import { evaluateFlutterAsyncContext } from "./flutter-async-context.ts";
import { evaluateGitPushRejected } from "./git-push-rejected.ts";
import { evaluateGoModuleDrift } from "./go-module-drift.ts";
import { evaluateMissingPath } from "./missing-path.ts";
import { evaluateNextClientHook } from "./next-client-hook.ts";
import { evaluatePrismaFailedMigration } from "./prisma-failed-migration.ts";
import { evaluatePrismaShadowDatabase } from "./prisma-shadow-database.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateRailsIrreversible } from "./rails-irreversible.ts";
import { evaluateRailsPendingMigration } from "./rails-pending-migration.ts";
import { evaluateRustLockDrift } from "./rust-lock-drift.ts";
import { evaluateShellOutputCompact } from "./shell-output-compact.ts";
import { evaluateTerraformStalePlan } from "./terraform-stale-plan.ts";
import { evaluateTerraformStateLock } from "./terraform-state-lock.ts";
import { evaluateTimeoutLivenessTriage } from "./timeout-liveness-triage.ts";
import { evaluateZeroHitSearchFallback } from "./zero-hit-search-fallback.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  return [
    evaluatePytestEmptySelection(result),
    evaluateGoModuleDrift(result),
    evaluateRustLockDrift(result),
    evaluateElixirLockMismatch(result),
    evaluateElixirTestPath(result),
    evaluatePrismaShadowDatabase(result),
    evaluatePrismaFailedMigration(result),
    evaluateDjangoMigrationConflict(result),
    evaluateRailsPendingMigration(result),
    evaluateRailsIrreversible(result),
    evaluateNextClientHook(result),
    evaluateExpoDependencyMismatch(result),
    evaluateFlutterAsyncContext(result),
    evaluateComposeStoppedService(result),
    evaluateTerraformStalePlan(result),
    evaluateTerraformStateLock(result),
    evaluateGitPushRejected(result),
    evaluateShellOutputCompact(result),
    evaluateTimeoutLivenessTriage(result),
    evaluateMissingPath(result),
    evaluateEditMismatch(result),
    evaluateZeroHitSearchFallback(result),
  ].filter((candidate): candidate is Candidate => candidate !== null);
}
