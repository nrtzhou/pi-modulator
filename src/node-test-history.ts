import type { VerifiedChangeRange, VerifiedRecord } from "./history.ts";
import { findProjectedRecord, type ProjectedRecord } from "./history-projection.ts";
import { isPlainObject } from "./json.ts";
import { parseDirectNodeTestCommand } from "./node-test-command.ts";
import { parseNodeTestReport, type NodeTestReport } from "./node-test-cases.ts";
import { normalizeCwd, normalizeSafeRelativePath } from "./path-safety.ts";
import { containsSensitiveText } from "./sensitive.ts";
import { hasUnsafeTextMarkers } from "./tools.ts";
import type { VerifiedTurn } from "./types.ts";

// Shared history projection for R02/R06. Only verified turns in the current
// branch projection are reused; writes and definition changes invalidate older
// snapshots, and test runs are compared only for the same project, command
// scope and test cases.

export interface NodeTestCheck {
  tokens: string[];
  files: string[];
  key: string;
}

export interface NodeTestRunEvent {
  kind: "run";
  index: number;
  outcome: "pass" | "fail" | "invalid";
  report: NodeTestReport | null;
  record: VerifiedRecord;
}

export interface NodeTestDefinitionEvent {
  kind: "definition";
  index: number;
}

export interface NodeTestProductionEvent {
  kind: "production";
  index: number;
  path: string;
  confirmed: boolean;
}

export interface NodeTestBarrierEvent {
  kind: "barrier";
  index: number;
}

export type NodeTestHistoryEvent = NodeTestRunEvent | NodeTestDefinitionEvent | NodeTestProductionEvent | NodeTestBarrierEvent;

export interface ProjectedChangeRange extends VerifiedChangeRange {
  recordIndex: number;
}

export interface NodeTestHistoryProjection {
  events: NodeTestHistoryEvent[];
  ranges: ProjectedChangeRange[];
}

export interface CurrentNodeTestFailure {
  check: NodeTestCheck;
  report: NodeTestReport;
}

const SCRIPT_EXTENSION = /\.(?:[cm]?[jt]sx?)$/i;
const TEST_DIRECTORY = /(?:^|\/)(?:tests?|__tests__|spec|specs)\//i;
const TEST_FILE_NAME = /\.(?:test|spec)\.[cm]?[jt]sx?$|_test\.[cm]?[jt]sx?$/i;

export function parseNodeTestCheck(command: unknown): NodeTestCheck | null {
  const parsed = parseDirectNodeTestCommand(command);
  if (!parsed) return null;
  const files: string[] = [];
  for (const raw of parsed.files) {
    const normalized = normalizeSafeRelativePath(raw);
    if (!normalized) return null;
    files.push(normalized);
  }
  return { tokens: parsed.tokens, files, key: JSON.stringify(parsed.tokens) };
}

export function isTestDefinitionPath(path: string, explicitFiles: readonly string[]): boolean {
  if (explicitFiles.includes(path)) return true;
  if (!SCRIPT_EXTENSION.test(path)) return false;
  return TEST_DIRECTORY.test(path) || TEST_FILE_NAME.test(path);
}

export function declaredTestPaths(report: NodeTestReport): string[] {
  const paths = new Set<string>();
  for (const failure of report.failures) {
    if (failure.declaredPath) paths.add(failure.declaredPath);
  }
  return [...paths];
}

function projectedBashOutput(projected: ProjectedRecord, record: VerifiedRecord): string | null {
  const first = projected.resultContent[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  const text = first.text;
  if (hasUnsafeTextMarkers(text) || containsSensitiveText(text)) return null;
  if (record.exitCode === null || record.exitCode === undefined) return null;
  if (record.exitCode === 0) return text === "(no output)" ? "" : text;
  const suffix = `\n\nCommand exited with code ${record.exitCode}`;
  if (!text.endsWith(suffix)) return null;
  return text.slice(0, text.length - suffix.length);
}

function classifyRun(record: VerifiedRecord, report: NodeTestReport): "pass" | "fail" | "invalid" {
  if (report.summary.fail === 0 && record.isError === false && record.exitCode === 0) {
    return report.summary.pass > 0 ? "pass" : "invalid";
  }
  if (
    report.summary.fail >= 1 &&
    record.isError === true &&
    typeof record.exitCode === "number" &&
    record.exitCode > 0
  ) {
    return "fail";
  }
  return "invalid";
}

function validChangeRanges(record: VerifiedRecord, path: string): VerifiedChangeRange[] | undefined {
  if (!Array.isArray(record.changeRanges)) return undefined;
  const ranges: VerifiedChangeRange[] = [];
  for (const range of record.changeRanges) {
    if (!isPlainObject(range)) return undefined;
    if (range.path !== path) return undefined;
    if (!Number.isInteger(range.startLine) || !Number.isInteger(range.endLine)) return undefined;
    if (range.startLine < 1 || range.endLine < range.startLine) return undefined;
    ranges.push({ path, startLine: range.startLine, endLine: range.endLine });
  }
  return ranges;
}

function processWriteRecord(
  record: VerifiedRecord,
  projected: ProjectedRecord,
  index: number,
  testPaths: Set<string>,
  activeRanges: Map<string, ProjectedChangeRange[]>,
  events: NodeTestHistoryEvent[],
): void {
  if (record.isError !== false) return;
  const path = projected.path;
  if (!path) {
    activeRanges.clear();
    events.push({ kind: "barrier", index });
    return;
  }
  if (testPaths.has(path) || isTestDefinitionPath(path, [])) {
    activeRanges.delete(path);
    events.push({ kind: "definition", index });
    return;
  }
  if (record.toolName === "write") {
    activeRanges.delete(path);
    events.push({ kind: "production", index, path, confirmed: true });
    return;
  }
  const ranges = validChangeRanges(record, path);
  if (ranges === undefined) {
    activeRanges.delete(path);
    events.push({ kind: "production", index, path, confirmed: false });
    return;
  }
  if (ranges.length === 0) activeRanges.delete(path);
  else activeRanges.set(path, ranges.map((range) => ({ ...range, recordIndex: index })));
  events.push({ kind: "production", index, path, confirmed: true });
}

function processBashRecord(
  record: VerifiedRecord,
  projected: ProjectedRecord,
  index: number,
  check: NodeTestCheck,
  cwdValue: string | null,
  testPaths: Set<string>,
  events: NodeTestHistoryEvent[],
): void {
  if (!isPlainObject(projected.args) || typeof projected.args.command !== "string") {
    events.push({ kind: "barrier", index });
    return;
  }
  const parsed = parseNodeTestCheck(projected.args.command);
  if (!parsed || parsed.key !== check.key) return;
  const output = projectedBashOutput(projected, record);
  const report = output === null ? null : parseNodeTestReport(output, cwdValue);
  const outcome = report ? classifyRun(record, report) : "invalid";
  events.push({ kind: "run", index, outcome, report, record });
  if (report) {
    for (const path of declaredTestPaths(report)) testPaths.add(path);
  }
}

export function collectNodeTestHistory(
  result: VerifiedTurn,
  check: NodeTestCheck,
  extraTestPaths: readonly string[],
): NodeTestHistoryProjection {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  const cwdValue = normalizeCwd(result.cwd);
  const testPaths = new Set<string>([...check.files, ...extraTestPaths]);
  const activeRanges = new Map<string, ProjectedChangeRange[]>();
  const events: NodeTestHistoryEvent[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record.toolName === "read") continue;
    const projected = findProjectedRecord(result, record);
    if (!projected) {
      if ((record.toolName === "edit" || record.toolName === "write") && record.isError !== false) continue;
      activeRanges.clear();
      events.push({ kind: "barrier", index });
      continue;
    }
    if (record.toolName === "edit" || record.toolName === "write") {
      processWriteRecord(record, projected, index, testPaths, activeRanges, events);
    } else if (record.toolName === "bash") {
      processBashRecord(record, projected, index, check, cwdValue, testPaths, events);
    }
  }
  return { events, ranges: [...activeRanges.values()].flat() };
}

export function currentNodeTestFailure(result: VerifiedTurn): CurrentNodeTestFailure | null {
  if (result.toolName !== "bash" || result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || !Number.isInteger(result.exitCode) || result.exitCode <= 0) return null;
  if (result.timeoutSeconds !== undefined) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  if (hasUnsafeTextMarkers(result.bashOutput) || containsSensitiveText(result.bashOutput)) return null;
  const check = parseNodeTestCheck(result.input.command);
  if (!check) return null;
  const report = parseNodeTestReport(result.bashOutput, normalizeCwd(result.cwd));
  if (!report || report.summary.fail < 1) return null;
  return { check, report };
}
