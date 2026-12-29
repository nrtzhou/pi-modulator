import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateMypyUntypedImport } from "./mypy-untyped-import.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  const candidates: Candidate[] = [];
  const pytestCandidate = evaluatePytestEmptySelection(result);
  if (pytestCandidate) candidates.push(pytestCandidate);
  const mypyCandidate = evaluateMypyUntypedImport(result);
  if (mypyCandidate) candidates.push(mypyCandidate);
  return candidates;
}
