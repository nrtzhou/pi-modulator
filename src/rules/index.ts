import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateShellOutputCompact } from "./shell-output-compact.ts";
import { evaluateTimeoutLivenessTriage } from "./timeout-liveness-triage.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  const candidates: Candidate[] = [];
  const pytestCandidate = evaluatePytestEmptySelection(result);
  if (pytestCandidate) candidates.push(pytestCandidate);
  const compactCandidate = evaluateShellOutputCompact(result);
  if (compactCandidate) candidates.push(compactCandidate);
  const timeoutCandidate = evaluateTimeoutLivenessTriage(result);
  if (timeoutCandidate) candidates.push(timeoutCandidate);
  return candidates;
}
