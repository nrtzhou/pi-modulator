import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateMissingPath } from "./missing-path.ts";
import { evaluateEditMismatch } from "./edit-mismatch.ts";
import { evaluateZeroHitSearchFallback } from "./zero-hit-search-fallback.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  const candidates: Candidate[] = [];
  const pytestCandidate = evaluatePytestEmptySelection(result);
  if (pytestCandidate) candidates.push(pytestCandidate);
  const missingPathCandidate = evaluateMissingPath(result);
  if (missingPathCandidate) candidates.push(missingPathCandidate);
  const editMismatchCandidate = evaluateEditMismatch(result);
  if (editMismatchCandidate) candidates.push(editMismatchCandidate);
  const zeroHitSearchCandidate = evaluateZeroHitSearchFallback(result);
  if (zeroHitSearchCandidate) candidates.push(zeroHitSearchCandidate);
  return candidates;
}
