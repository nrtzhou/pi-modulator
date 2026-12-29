import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateExpoDependencyMismatch } from "./expo-dependency-mismatch.ts";
import { evaluateFlutterAsyncContext } from "./flutter-async-context.ts";
import { evaluateNextClientHook } from "./next-client-hook.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  const candidates: Candidate[] = [];
  const pytestCandidate = evaluatePytestEmptySelection(result);
  if (pytestCandidate) candidates.push(pytestCandidate);
  const nextCandidate = evaluateNextClientHook(result);
  if (nextCandidate) candidates.push(nextCandidate);
  const expoCandidate = evaluateExpoDependencyMismatch(result);
  if (expoCandidate) candidates.push(expoCandidate);
  const flutterCandidate = evaluateFlutterAsyncContext(result);
  if (flutterCandidate) candidates.push(flutterCandidate);
  return candidates;
}
