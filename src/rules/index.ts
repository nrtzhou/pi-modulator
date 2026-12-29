import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateMypyUntypedImport } from "./mypy-untyped-import.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateRuffPackageExport } from "./ruff-package-export.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  const candidates: Candidate[] = [];
  const pytestCandidate = evaluatePytestEmptySelection(result);
  if (pytestCandidate) candidates.push(pytestCandidate);
  const mypyCandidate = evaluateMypyUntypedImport(result);
  if (mypyCandidate) candidates.push(mypyCandidate);
  const ruffCandidate = evaluateRuffPackageExport(result);
  if (ruffCandidate) candidates.push(ruffCandidate);
  return candidates;
}
