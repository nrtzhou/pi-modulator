import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateMypyUntypedImport } from "./mypy-untyped-import.ts";
import { evaluatePnpmFrozenInstall } from "./pnpm-frozen-install.ts";
import { evaluatePnpmWorkspaceRoot } from "./pnpm-workspace-root.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateRuffPackageExport } from "./ruff-package-export.ts";
import { evaluateUvLockStale } from "./uv-lock-stale.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  const candidates: Candidate[] = [];
  const pytestCandidate = evaluatePytestEmptySelection(result);
  if (pytestCandidate) candidates.push(pytestCandidate);
  const mypyCandidate = evaluateMypyUntypedImport(result);
  if (mypyCandidate) candidates.push(mypyCandidate);
  const ruffCandidate = evaluateRuffPackageExport(result);
  if (ruffCandidate) candidates.push(ruffCandidate);
  const uvCandidate = evaluateUvLockStale(result);
  if (uvCandidate) candidates.push(uvCandidate);
  const pnpmRootCandidate = evaluatePnpmWorkspaceRoot(result);
  if (pnpmRootCandidate) candidates.push(pnpmRootCandidate);
  const pnpmFrozenCandidate = evaluatePnpmFrozenInstall(result);
  if (pnpmFrozenCandidate) candidates.push(pnpmFrozenCandidate);
  return candidates;
}
