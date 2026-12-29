import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  const candidates: Candidate[] = [];
  const pytestCandidate = evaluatePytestEmptySelection(result);
  if (pytestCandidate) candidates.push(pytestCandidate);
  return candidates;
}
