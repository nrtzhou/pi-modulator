import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateAcquireReleaseGuard } from "./acquire-release-guard.ts";
import { evaluateAngularImportScope } from "./angular-import-scope.ts";
import { evaluateCodegenProvenance } from "./codegen-provenance.ts";
import { evaluateComposePortBinding } from "./compose-port-binding.ts";
import { evaluateComposeStoppedService } from "./compose-stopped-service.ts";
import { evaluateComposeState } from "./compose-state.ts";
import { evaluateConvexArguments } from "./convex-arguments.ts";
import { evaluateDiffHygiene } from "./diff-hygiene.ts";
import { evaluateDjangoMigrationConflict } from "./django-migration-conflict.ts";
import { evaluateDjangoRemoval } from "./django-removal.ts";
import { evaluateDjangoSchema } from "./django-schema.ts";
import { evaluateEditMismatch } from "./edit-mismatch.ts";
import { evaluateElixirLockMismatch } from "./elixir-lock-mismatch.ts";
import { evaluateElixirTestPath } from "./elixir-test-path.ts";
import { evaluateEsmLinkerFacts } from "./esm-linker-facts.ts";
import { evaluateExceptionContractGuard } from "./exception-contract-guard.ts";
import { evaluateExpoDependencyMismatch } from "./expo-dependency-mismatch.ts";
import { evaluateExpoNativeDependency } from "./expo-native-dependency.ts";
import { evaluateFlutterAsyncContext } from "./flutter-async-context.ts";
import { evaluateFlutterGenerated } from "./flutter-generated.ts";
import { evaluateGitCleanPreview } from "./git-clean-preview.ts";
import { evaluateGitMixedIndex } from "./git-mixed-index.ts";
import { evaluateGitPushRejected } from "./git-push-rejected.ts";
import { evaluateGitStageReview } from "./git-stage-review.ts";
import { evaluateGitUnmerged } from "./git-unmerged.ts";
import { evaluateGoGeneratedEdit } from "./go-generated-edit.ts";
import { evaluateGoModuleDrift } from "./go-module-drift.ts";
import { evaluateGradleWrapperChecksum } from "./gradle-wrapper-checksum.ts";
import { evaluateJsonWireGuard } from "./json-wire-guard.ts";
import { evaluateGrayAsyncToctouGuard } from "./gray-async-toctou-guard.ts";
import { evaluateHoareSharedGuard } from "./hoare-shared-guard.ts";
import { evaluateGreenCheckpoint } from "./green-checkpoint.ts";
import { evaluateHttpRouteGuard } from "./http-route-guard.ts";
import { evaluateMissingPath } from "./missing-path.ts";
import { evaluateMypyUntypedImport } from "./mypy-untyped-import.ts";
import { evaluateNextClientHook } from "./next-client-hook.ts";
import { evaluateOpenApiBindingEdit } from "./openapi-binding-edit.ts";
import { evaluateOpenApiInputEdit } from "./openapi-input-edit.ts";
import { evaluateNextClientServer } from "./next-client-server.ts";
import { evaluateOchiaiFailingTestTriage } from "./ochiai-failing-test-triage.ts";
import { evaluatePnpmFrozenInstall } from "./pnpm-frozen-install.ts";
import { evaluatePnpmManagerChange } from "./pnpm-manager-change.ts";
import { evaluatePnpmWorkspaceRoot } from "./pnpm-workspace-root.ts";
import { evaluatePrismaClient } from "./prisma-client.ts";
import { evaluatePrismaFailedMigration } from "./prisma-failed-migration.ts";
import { evaluatePrismaOutputEdit } from "./prisma-output-edit.ts";
import { evaluatePrismaShadowDatabase } from "./prisma-shadow-database.ts";
import { evaluatePubSubContractGuard } from "./pubsub-contract-guard.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateRailsIrreversible } from "./rails-irreversible.ts";
import { evaluateRailsPendingMigration } from "./rails-pending-migration.ts";
import { evaluateRailsRemoval } from "./rails-removal.ts";
import { evaluateRailsSnapshotEdit } from "./rails-snapshot-edit.ts";
import { evaluateReactAsyncEffect } from "./react-async-effect.ts";
import { evaluateReactHookOrder } from "./react-hook-order.ts";
import { evaluateRetryIdempotencyGuard } from "./retry-idempotency-guard.ts";
import { evaluateRecoverTruncatedWrite } from "./recover-truncated-write.ts";
import { evaluateReturnShapeGuard } from "./return-shape-guard.ts";
import { evaluateRuffPackageExport } from "./ruff-package-export.ts";
import { evaluateRustError } from "./rust-error.ts";
import { evaluateRustLockDrift } from "./rust-lock-drift.ts";
import { evaluateSchemaQueryGuard } from "./schema-query-guard.ts";
import { evaluateShellOutputCompact } from "./shell-output-compact.ts";
import { evaluateStuckRepairTabuLedger } from "./stuck-repair-tabu-ledger.ts";
import { evaluateSwiftObservedObject } from "./swift-observed-object.ts";
import { evaluateTailwindConfigRemoved } from "./tailwind-config-removed.ts";
import { evaluateTerraformAddress } from "./terraform-address.ts";
import { evaluateTerraformStalePlan } from "./terraform-stale-plan.ts";
import { evaluateTerraformStateLock } from "./terraform-state-lock.ts";
import { evaluateTsNodeEsmImportExtension } from "./ts-node-esm-import-extension.ts";
import { evaluateTimeoutLivenessTriage } from "./timeout-liveness-triage.ts";
import { evaluateTypeScriptSafety } from "./typescript-safety.ts";
import { evaluateUvLockEdit } from "./uv-lock-edit.ts";
import { evaluateUvLockStale } from "./uv-lock-stale.ts";
import { evaluateValdiReactHook } from "./valdi-react-hook.ts";
import { evaluateVuePropMutation } from "./vue-prop-mutation.ts";
import { evaluateZeroHitSearchFallback } from "./zero-hit-search-fallback.ts";

// Flat registry of all rule evaluators: keeping one ordered list in this file
// makes rule coverage auditable; splitting it would hide the registry.
export function evaluateRules(result: VerifiedTurn): Candidate[] {
  return [
    evaluatePytestEmptySelection(result),
    evaluateMypyUntypedImport(result),
    evaluateRuffPackageExport(result),
    evaluateUvLockStale(result),
    evaluatePnpmWorkspaceRoot(result),
    evaluatePnpmFrozenInstall(result),
    evaluateGoModuleDrift(result),
    evaluateHttpRouteGuard(result),
    evaluatePubSubContractGuard(result),
    evaluateSchemaQueryGuard(result),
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
    evaluateExpoNativeDependency(result),
    evaluateFlutterAsyncContext(result),
    evaluateComposeStoppedService(result),
    evaluateComposeState(result),
    evaluateTerraformStalePlan(result),
    evaluateTerraformStateLock(result),
    evaluateGitPushRejected(result),
    evaluateShellOutputCompact(result),
    evaluateTimeoutLivenessTriage(result),
    evaluateMissingPath(result),
    evaluateEditMismatch(result),
    evaluateGreenCheckpoint(result),
    evaluateOchiaiFailingTestTriage(result),
    evaluateZeroHitSearchFallback(result),
    evaluateEsmLinkerFacts(result),
    evaluateExceptionContractGuard(result),
    evaluateTsNodeEsmImportExtension(result),
    evaluateGitUnmerged(result),
    evaluateGitMixedIndex(result),
    evaluateGitStageReview(result),
    evaluateGitCleanPreview(result),
    evaluateDiffHygiene(result),
    evaluateSwiftObservedObject(result),
    evaluateRecoverTruncatedWrite(result),
    evaluateReturnShapeGuard(result),
    evaluatePrismaClient(result),
    evaluatePrismaOutputEdit(result),
    evaluateOpenApiBindingEdit(result),
    evaluateOpenApiInputEdit(result),
    evaluateFlutterGenerated(result),
    evaluateGoGeneratedEdit(result),
    evaluateJsonWireGuard(result),
    evaluateCodegenProvenance(result),
    evaluateStuckRepairTabuLedger(result),
    evaluateTypeScriptSafety(result),
    evaluateRustError(result),
    evaluateReactHookOrder(result),
    evaluateReactAsyncEffect(result),
    evaluateNextClientServer(result),
    evaluateRetryIdempotencyGuard(result),
    evaluateAcquireReleaseGuard(result),
    evaluateAngularImportScope(result),
    evaluateVuePropMutation(result),
    evaluateConvexArguments(result),
    evaluateValdiReactHook(result),
    evaluateTailwindConfigRemoved(result),
    evaluateDjangoSchema(result),
    evaluateDjangoRemoval(result),
    evaluateRailsRemoval(result),
    evaluateRailsSnapshotEdit(result),
    evaluateUvLockEdit(result),
    evaluatePnpmManagerChange(result),
    evaluateGradleWrapperChecksum(result),
    evaluateComposePortBinding(result),
    evaluateTerraformAddress(result),
    evaluateHoareSharedGuard(result),
    evaluateGrayAsyncToctouGuard(result),
  ].filter((candidate): candidate is Candidate => candidate !== null);
}
