import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  collectNodeTestHistory,
  currentNodeTestFailure,
  declaredTestPaths,
  type NodeTestHistoryEvent,
  type NodeTestRunEvent,
} from "../node-test-history.ts";

// Upstream ID: universal / green-checkpoint (independent implementation).
// R02 reports a previously passing existing case failing twice consecutively
// on the same check after an observed production change. R06 (localized
// stack/change intersection) outranks R02 when both match the same turn.
export const R02_PRIORITY = 50;

export function buildGreenCheckpointHint(regressedCount: number): string {
  return `${SOURCE_LABEL} 此前通过的 ${regressedCount} 个既有用例在本次检查中连续第 2 次失败（期间观察到生产文件改动，未重新检查，不推断根因）。`;
}

interface GreenHistoryState {
  greenPass: Set<string> | null;
  greenEntryId: string | null;
  productionChanged: boolean;
  failStreak: Set<string>[];
}

function clearGreenState(state: GreenHistoryState): void {
  state.greenPass = null;
  state.greenEntryId = null;
  state.productionChanged = false;
  state.failStreak = [];
}

function applyRunEvent(state: GreenHistoryState, event: NodeTestRunEvent): void {
  if (event.outcome === "pass" && event.report) {
    state.greenPass = new Set(event.report.passedCases);
    state.greenEntryId = event.record.entryId;
    state.productionChanged = false;
    state.failStreak = [];
    return;
  }
  if (event.outcome === "fail" && event.report) {
    state.failStreak.push(new Set(event.report.failedCases));
    return;
  }
  state.failStreak = [];
  state.productionChanged = false;
}

function applyHistoryEvent(state: GreenHistoryState, event: NodeTestHistoryEvent): void {
  if (event.kind === "barrier" || event.kind === "definition") {
    clearGreenState(state);
    return;
  }
  if (event.kind === "production") {
    state.productionChanged = true;
    state.failStreak = [];
    return;
  }
  applyRunEvent(state, event);
}

function regressedCases(state: GreenHistoryState, currentFailures: Set<string>): string[] | null {
  if (!state.greenPass || state.greenPass.size === 0) return null;
  if (!state.productionChanged || state.failStreak.length === 0) return null;
  const previousFailures = state.failStreak[state.failStreak.length - 1];
  const regressed: string[] = [];
  for (const identity of currentFailures) {
    if (state.greenPass.has(identity) && previousFailures.has(identity)) regressed.push(identity);
  }
  return regressed.length > 0 ? regressed.sort() : null;
}

export function evaluateGreenCheckpoint(result: VerifiedTurn): Candidate | null {
  const failure = currentNodeTestFailure(result);
  if (!failure) return null;
  const history = collectNodeTestHistory(result, failure.check, declaredTestPaths(failure.report));
  const state: GreenHistoryState = {
    greenPass: null,
    greenEntryId: null,
    productionChanged: false,
    failStreak: [],
  };
  for (const event of history.events) applyHistoryEvent(state, event);
  const currentFailures = new Set(failure.report.failedCases);
  const regressed = regressedCases(state, currentFailures);
  if (!regressed) return null;
  const hint = buildGreenCheckpointHint(regressed.length);
  if (!isHintWithinLimit(hint)) return null;
  const factKey = `R02:green-checkpoint:${JSON.stringify([failure.check.key, state.greenEntryId, regressed])}`;
  return {
    ruleId: "R02",
    upstreamId: "green-checkpoint",
    priority: R02_PRIORITY,
    factKey,
    hint,
  };
}
