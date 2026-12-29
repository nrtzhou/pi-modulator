import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { bashDiagnosticEvidence } from "../diagnostic-evidence.ts";
import { terraformAction } from "../terraform-command.ts";

// Upstream ID: terraform / terraform-state-lock (independent implementation).
export const F23_RULE_ID = "F23";
export const F23_UPSTREAM_ID = "terraform-state-lock";
export const F23_PRIORITY = 50;

const STATE_LOCK_ACTIONS = new Set(["plan", "apply", "destroy", "import", "refresh"]);
const STATE_LOCK = /^[ \t│]*Error: Error acquiring the state lock\b/m;

export const F23_HINT =
  `${SOURCE_LABEL} Terraform 该操作未能获取状态锁，本次未执行；这不说明锁已失效或可删除，请核对工作区、后端与锁持有者。`;

export function evaluateTerraformStateLock(result: VerifiedTurn): Candidate | null {
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence) return null;
  const action = terraformAction(evidence.words);
  if (!action || !STATE_LOCK_ACTIONS.has(action)) return null;
  if (!STATE_LOCK.test(evidence.output)) return null;
  return {
    ruleId: F23_RULE_ID,
    upstreamId: F23_UPSTREAM_ID,
    priority: F23_PRIORITY,
    factKey: `${F23_RULE_ID}:${F23_UPSTREAM_ID}:${JSON.stringify(evidence.words)}`,
    hint: F23_HINT,
  };
}
