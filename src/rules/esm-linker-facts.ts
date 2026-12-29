import type { Candidate, VerifiedTurn } from "../types.ts";
import { findEsmLinkerFacts } from "../esm-linker-evidence.ts";

// Upstream ID: guard / esm-linker-facts (independent implementation).
// R03 handles relative extension mismatches and takes precedence (R03_PRIORITY > R04_PRIORITY);
// this rule also defers whenever the R03 evidence predicate matches.
export const R04_PRIORITY = 55;

export function evaluateEsmLinkerFacts(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash" || result.isError !== true) return null;
  const facts = findEsmLinkerFacts(result);
  if (!facts) return null;
  return {
    ruleId: "R04",
    upstreamId: "esm-linker-facts",
    priority: R04_PRIORITY,
    factKey: `R04:esm-linker-facts:${JSON.stringify(facts.key)}`,
    hint: facts.hint,
  };
}
