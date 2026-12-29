import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  collectNodeTestHistory,
  currentNodeTestFailure,
  declaredTestPaths,
  type NodeTestHistoryEvent,
  type ProjectedChangeRange,
} from "../node-test-history.ts";
import type { NodeTestFailureDetail } from "../node-test-cases.ts";

// Upstream ID: guard / ochiai-failing-test-triage (independent implementation).
// R06 intersects verified failing stack frames with currently valid confirmed
// edit ranges observed after the failing case's last verified pass. It only
// lists bounded path/line intersections and never asserts causality. R06
// outranks R02 when both match the same turn because it is more localized.
export const R06_PRIORITY = 55;

export function buildOchiaiFailingTestHint(
  failureCount: number,
  regressedCount: number,
  top: { path: string; startLine: number; endLine: number },
  intersectionCount: number,
): string {
  return `${SOURCE_LABEL} 报告 ${failureCount} 个失败（${regressedCount} 个此前已通过）；堆栈与此前确认的改动区间相交：${top.path}:L${top.startLine}-L${top.endLine}（共 ${intersectionCount} 处，仅列交集，不推断因果）。`;
}

interface RangeHit {
  path: string;
  startLine: number;
  endLine: number;
  cases: Set<string>;
}

interface FailureEntry {
  key: string;
  detail: NodeTestFailureDetail;
  passIndex: number | undefined;
}

function collectPassHistory(events: NodeTestHistoryEvent[]): Map<string, number> {
  const passHistory = new Map<string, number>();
  for (const event of events) {
    if (event.kind === "barrier" || event.kind === "definition") {
      passHistory.clear();
      continue;
    }
    if (event.kind !== "run" || !event.report || event.outcome === "invalid") continue;
    for (const identity of event.report.passedCases) passHistory.set(identity, event.index);
  }
  return passHistory;
}

function buildFailureEntries(
  failures: NodeTestFailureDetail[],
  passHistory: Map<string, number>,
): FailureEntry[] {
  return failures.map((detail) => {
    const key = detail.identity
      ? `identity:${detail.identity}`
      : `detail:${detail.declaredPath ?? "unknown"}:${detail.declaredLine}:${detail.label}`;
    const passIndex = detail.identity ? passHistory.get(detail.identity) : undefined;
    return { key, detail, passIndex };
  });
}

function addRangeHits(
  entry: FailureEntry,
  ranges: ProjectedChangeRange[],
  hits: Map<string, RangeHit>,
): void {
  if (entry.passIndex === undefined) return;
  for (const frame of entry.detail.frames) {
    for (const range of ranges) {
      if (range.recordIndex <= entry.passIndex) continue;
      if (range.path !== frame.path) continue;
      if (frame.line < range.startLine || frame.line > range.endLine) continue;
      const key = `${range.path}:${range.startLine}-${range.endLine}`;
      let hit = hits.get(key);
      if (!hit) {
        hit = { path: range.path, startLine: range.startLine, endLine: range.endLine, cases: new Set() };
        hits.set(key, hit);
      }
      hit.cases.add(entry.key);
    }
  }
}

function selectTopHit(hits: Map<string, RangeHit>): RangeHit | null {
  if (hits.size === 0) return null;
  const ranked = [...hits.values()].sort(
    (left, right) =>
      right.cases.size - left.cases.size ||
      left.path.localeCompare(right.path) ||
      left.startLine - right.startLine ||
      left.endLine - right.endLine,
  );
  return ranked[0];
}

export function evaluateOchiaiFailingTestTriage(result: VerifiedTurn): Candidate | null {
  const failure = currentNodeTestFailure(result);
  if (!failure) return null;
  if (failure.report.summary.fail < 2 || failure.report.failures.length < 2) return null;
  const history = collectNodeTestHistory(result, failure.check, declaredTestPaths(failure.report));
  const passHistory = collectPassHistory(history.events);
  const entries = buildFailureEntries(failure.report.failures, passHistory);
  const regressed = entries.filter((entry) => entry.passIndex !== undefined);
  if (regressed.length === 0) return null;
  const hits = new Map<string, RangeHit>();
  for (const entry of regressed) addRangeHits(entry, history.ranges, hits);
  const top = selectTopHit(hits);
  if (!top) return null;
  const hint = buildOchiaiFailingTestHint(failure.report.failures.length, regressed.length, top, hits.size);
  if (!isHintWithinLimit(hint)) return null;
  const hitKeys = [...hits.values()]
    .map((hit) => `${hit.path}:${hit.startLine}-${hit.endLine}`)
    .sort();
  const factKey = `R06:ochiai-failing-test-triage:${JSON.stringify([
    failure.check.key,
    failure.report.failures.length,
    regressed.length,
    hitKeys,
  ])}`;
  return {
    ruleId: "R06",
    upstreamId: "ochiai-failing-test-triage",
    priority: R06_PRIORITY,
    factKey,
    hint,
  };
}
