import type { Candidate, VerifiedTurn } from "../types.ts";
import { evaluateComposeStoppedService } from "./compose-stopped-service.ts";
import { evaluateGitPushRejected } from "./git-push-rejected.ts";
import { evaluatePytestEmptySelection } from "./pytest-empty-selection.ts";
import { evaluateTerraformStalePlan } from "./terraform-stale-plan.ts";
import { evaluateTerraformStateLock } from "./terraform-state-lock.ts";

const RULE_EVALUATORS = [
  evaluateComposeStoppedService,
  evaluateGitPushRejected,
  evaluatePytestEmptySelection,
  evaluateTerraformStalePlan,
  evaluateTerraformStateLock,
];

export function evaluateRules(result: VerifiedTurn): Candidate[] {
  const candidates: Candidate[] = [];
  for (const evaluate of RULE_EVALUATORS) {
    const candidate = evaluate(result);
    if (candidate) candidates.push(candidate);
  }
  return candidates;
}
