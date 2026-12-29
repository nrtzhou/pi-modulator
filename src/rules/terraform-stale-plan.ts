import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { bashDiagnosticEvidence } from "../diagnostic-evidence.ts";
import { terraformAction } from "../terraform-command.ts";

// Upstream ID: terraform / terraform-stale-plan (independent implementation).
export const F22_RULE_ID = "F22";
export const F22_UPSTREAM_ID = "terraform-stale-plan";
export const F22_PRIORITY = 50;

const STALE_PLAN = /^[ \t│]*Error: Saved plan is stale\b/m;

export const F22_HINT =
  `${SOURCE_LABEL} Terraform apply 报告保存的计划已过期，本次未应用；这与普通应用失败不同，不授权重新生成或应用计划。`;

export function evaluateTerraformStalePlan(result: VerifiedTurn): Candidate | null {
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence) return null;
  if (terraformAction(evidence.words) !== "apply") return null;
  if (!STALE_PLAN.test(evidence.output)) return null;
  return {
    ruleId: F22_RULE_ID,
    upstreamId: F22_UPSTREAM_ID,
    priority: F22_PRIORITY,
    factKey: `${F22_RULE_ID}:${F22_UPSTREAM_ID}:${JSON.stringify(evidence.words)}`,
    hint: F22_HINT,
  };
}
