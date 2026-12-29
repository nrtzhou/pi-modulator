import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateElixirLockMismatch } from "./elixir-lock-mismatch.ts";
import { evaluateElixirTestPath } from "./elixir-test-path.ts";
import { evaluateGoModuleDrift } from "./go-module-drift.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateRustLockDrift } from "./rust-lock-drift.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  const candidates: Candidate[] = [];
  const pytestCandidate = evaluatePytestEmptySelection(result);
  if (pytestCandidate) candidates.push(pytestCandidate);
  const goCandidate = evaluateGoModuleDrift(result);
  if (goCandidate) candidates.push(goCandidate);
  const rustCandidate = evaluateRustLockDrift(result);
  if (rustCandidate) candidates.push(rustCandidate);
  const mixLockCandidate = evaluateElixirLockMismatch(result);
  if (mixLockCandidate) candidates.push(mixLockCandidate);
  const mixPathCandidate = evaluateElixirTestPath(result);
  if (mixPathCandidate) candidates.push(mixPathCandidate);
  return candidates;
}
