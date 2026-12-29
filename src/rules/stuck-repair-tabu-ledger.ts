import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { bashDiagnosticEvidence } from "../diagnostic-evidence.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  applyEditFragments,
  buildRepairTimeline,
  type RepairEvent,
  type RepairModification,
} from "../repair-evidence.ts";
import { classifyBashVerification } from "../verification-failure.ts";
import {
  buildOscillationHintFragment,
  collectOscillationSummary,
  type OscillationSummary,
} from "./charnov-oscillation-reset.ts";

// Upstream ID: guard / stuck-repair-tabu-ledger (independent implementation).
// R09 charnov-oscillation-reset only enriches this hint when verified
// modifications provably oscillate; it never emits a standalone candidate.
export const R08_RULE_ID = "R08";
export const R08_UPSTREAM_ID = "stuck-repair-tabu-ledger";
// Below located failure diagnostics (e.g. R03/R04) and ties broken by ruleId
// against F02, so historical repetition never masks a specific cause.
export const R08_PRIORITY = 40;

interface LedgerAnalysis {
  attempts: number;
  events: RepairEvent[];
  streakStartOrder: number;
  streakModifications: RepairModification[];
  baselineStates: Map<string, string>;
}

function baseLead(attempts: number): string {
  return `${SOURCE_LABEL} 同一验证失败特征在修复尝试 ${attempts} 次后仍重复出现`;
}

function buildBaseHint(attempts: number): string {
  return `${baseLead(attempts)}；无修改的重跑不计为新修复。`;
}

function buildEnhancedHint(attempts: number, summary: OscillationSummary): string | null {
  const lead = baseLead(attempts);
  const withPath = `${lead}；${buildOscillationHintFragment(summary, true)}`;
  if (isHintWithinLimit(withPath)) return withPath;
  const withoutPath = `${lead}；${buildOscillationHintFragment(summary, false)}`;
  return isHintWithinLimit(withoutPath) ? withoutPath : null;
}

function applyModificationState(modification: RepairModification, states: Map<string, string>): boolean {
  if (modification.kind === "write") {
    const known = states.get(modification.path);
    if (known !== undefined && known === modification.content) return false;
    states.set(modification.path, modification.content);
    return true;
  }
  const known = states.get(modification.path);
  if (known === undefined) return true;
  const next = applyEditFragments(known, modification.fragments);
  if (next === null) {
    states.delete(modification.path);
    return true;
  }
  if (next === known) return false;
  states.set(modification.path, next);
  return true;
}

function analyzeLedger(events: RepairEvent[], scopeKey: string, failureKey: string): LedgerAnalysis | null {
  const pathStates = new Map<string, string>();
  let seenFailure = false;
  let attempts = 0;
  let pending: RepairModification[] = [];
  let streakModifications: RepairModification[] = [];
  let streakStartOrder = -1;
  let baselineStates = new Map<string, string>();
  for (const event of events) {
    if (event.type === "read") {
      pathStates.set(event.path, event.text);
      continue;
    }
    if (event.type === "modification") {
      if (!applyModificationState(event.modification, pathStates)) continue;
      pending.push(event.modification);
      if (seenFailure) streakModifications.push(event.modification);
      continue;
    }
    if (event.type === "verification-passed") {
      if (event.scopeKey !== scopeKey) continue;
      seenFailure = false;
      attempts = 0;
      pending = [];
      streakModifications = [];
      streakStartOrder = -1;
      baselineStates = new Map();
      continue;
    }
    if (event.scopeKey !== scopeKey || event.failureKey !== failureKey) continue;
    if (!seenFailure) {
      seenFailure = true;
      attempts = 0;
      pending = [];
      streakModifications = [];
      streakStartOrder = event.order;
      baselineStates = new Map(pathStates);
      continue;
    }
    if (pending.length > 0) {
      attempts += 1;
      pending = [];
    }
  }
  if (!seenFailure) return null;
  if (pending.length > 0) attempts += 1;
  if (attempts < 1) return null;
  return { attempts, events, streakStartOrder, streakModifications, baselineStates };
}

export function evaluateStuckRepairTabuLedger(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash" || result.isError !== true) return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence) return null;
  const classification = classifyBashVerification({
    command: result.input.command,
    isError: true,
    exitCode: result.exitCode,
    output: evidence.output,
  });
  if (!classification || classification.kind !== "failed") return null;
  const ledger = analyzeLedger(
    buildRepairTimeline(result),
    classification.command.scopeKey,
    classification.failureKey,
  );
  if (!ledger) return null;
  const oscillation = collectOscillationSummary({
    events: ledger.events,
    streakStartOrder: ledger.streakStartOrder,
    modifications: ledger.streakModifications,
    baselineStates: ledger.baselineStates,
  });
  const hint = oscillation ? buildEnhancedHint(ledger.attempts, oscillation) : buildBaseHint(ledger.attempts);
  if (!hint || !isHintWithinLimit(hint)) return null;
  const factKey = oscillation
    ? `${R08_RULE_ID}:${R08_UPSTREAM_ID}:${classification.failureKey}:${ledger.attempts}:R09:${oscillation.factKey}`
    : `${R08_RULE_ID}:${R08_UPSTREAM_ID}:${classification.failureKey}:${ledger.attempts}`;
  return {
    ruleId: R08_RULE_ID,
    upstreamId: R08_UPSTREAM_ID,
    priority: R08_PRIORITY,
    factKey,
    hint,
  };
}
