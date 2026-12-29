import { fileURLToPath } from "node:url";
import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { normalizeCwd, normalizeSafeRelativePath } from "./path-safety.ts";

// Default Node "spec" reporter output for a single direct `node --test` run.
// Summary lines, result lines and the trailing "✖ failing tests:" detail
// section are cross-checked so summary and detail counts are never double
// counted, duplicate detail blocks are excluded, and unrecognized formats stay
// silent.

const SUMMARY_KEYS = ["tests", "suites", "pass", "fail", "cancelled", "skipped", "todo", "duration_ms"] as const;
const SUMMARY_LINE = /^ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (.+)$/;
const SUITE_OPEN = /^(\s*)▶\s+(.+?)\s*$/;
const RESULT_LINE = /^(\s*)([✔✖✗×﹣✓])\s+(.+?)\s+\(([0-9]+(?:\.[0-9]+)?)m?s\)(?:\s+#\s+(SKIP|TODO))?$/;
const FAILING_TESTS_MARKER = "✖ failing tests:";
const TEST_AT_LINE = /^test at (.+):(\d+):(\d+)$/;
const DETAIL_RESULT_LINE = /^[✖✗×]\s+(.+?)\s+\([0-9]+(?:\.[0-9]+)?m?s\)$/;
const STACK_FRAME_LINE = /^\s+at\s+(?:async\s+)?(?:.*?\s+\((.+)\)|(.+))$/;
const LOCATION = /^(.+?):(\d+)(?::(\d+))?$/;

export interface NodeTestSummary {
  tests: number;
  suites: number;
  pass: number;
  fail: number;
  cancelled: number;
  skipped: number;
  todo: number;
  durationMs: number;
}

export interface NodeTestStackFrame {
  path: string;
  line: number;
}

export interface NodeTestFailureDetail {
  label: string;
  identity: string | null;
  declaredPath: string | null;
  declaredLine: number;
  frames: NodeTestStackFrame[];
}

export interface NodeTestReport {
  summary: NodeTestSummary;
  passedCases: string[];
  failedCases: string[];
  ambiguousCases: string[];
  failures: NodeTestFailureDetail[];
}

interface MainOccurrence {
  identity: string;
  status: "pass" | "fail";
}

interface SuiteSpan {
  indent: number;
  name: string;
}

interface ParsedDetailBlock {
  key: string;
  label: string;
  declaredPathRaw: string;
  declaredLine: number;
  frames: NodeTestStackFrame[];
}

function parseSummaryBlock(lines: string[]): { index: number; summary: NodeTestSummary } | null {
  const summaryIndexes: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].startsWith("ℹ ")) summaryIndexes.push(index);
  }
  if (summaryIndexes.length !== SUMMARY_KEYS.length) return null;
  const start = summaryIndexes[0];
  for (let offset = 0; offset < SUMMARY_KEYS.length; offset += 1) {
    if (summaryIndexes[offset] !== start + offset) return null;
  }
  const values: Record<string, number> = {};
  for (let offset = 0; offset < SUMMARY_KEYS.length; offset += 1) {
    const key = SUMMARY_KEYS[offset];
    const match = SUMMARY_LINE.exec(lines[start + offset]);
    if (!match || match[1] !== key) return null;
    const raw = match[2];
    if (key === "duration_ms") {
      if (!/^\d+(?:\.\d+)?$/.test(raw)) return null;
    } else if (!/^\d+$/.test(raw)) {
      return null;
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) return null;
    values[key] = value;
  }
  const summary: NodeTestSummary = {
    tests: values.tests,
    suites: values.suites,
    pass: values.pass,
    fail: values.fail,
    cancelled: values.cancelled,
    skipped: values.skipped,
    todo: values.todo,
    durationMs: values.duration_ms,
  };
  if (summary.cancelled !== 0) return null;
  if (summary.tests !== summary.pass + summary.fail + summary.cancelled + summary.skipped + summary.todo) return null;
  return { index: start, summary };
}

interface MainState {
  suites: SuiteSpan[];
  occurrences: MainOccurrence[];
  suiteOpenCount: number;
  passCount: number;
  failCount: number;
  skipMarkCount: number;
  todoCount: number;
}

function handleResultLine(state: MainState, result: RegExpExecArray): boolean {
  const indent = result[1].length;
  const marker = result[2];
  const name = result[3].trim();
  const suffix = result[5];
  const top = state.suites[state.suites.length - 1];
  if (top && top.indent === indent && top.name === name) {
    state.suites.pop();
    return true;
  }
  const pathNames = state.suites.filter((suite) => suite.indent < indent).map((suite) => suite.name);
  const identity = JSON.stringify([...pathNames, name]);
  if (marker === "✔" || marker === "✓") {
    if (suffix === "TODO") state.todoCount += 1;
    else if (suffix === undefined) {
      state.passCount += 1;
      state.occurrences.push({ identity, status: "pass" });
    } else return false;
    return true;
  }
  if (marker === "﹣") {
    if (suffix !== "SKIP" && suffix !== undefined) return false;
    state.skipMarkCount += 1;
    return true;
  }
  if (marker !== "✖" && marker !== "✗" && marker !== "×") return false;
  if (suffix !== undefined) return false;
  state.failCount += 1;
  state.occurrences.push({ identity, status: "fail" });
  return true;
}

function parseMainLines(
  lines: string[],
  summary: NodeTestSummary,
): { occurrences: MainOccurrence[]; passedCount: number; failedCount: number } | null {
  const state: MainState = {
    suites: [],
    occurrences: [],
    suiteOpenCount: 0,
    passCount: 0,
    failCount: 0,
    skipMarkCount: 0,
    todoCount: 0,
  };
  for (const line of lines) {
    if (line.trim() === "") continue;
    const open = SUITE_OPEN.exec(line);
    if (open) {
      const indent = open[1].length;
      while (state.suites.length > 0 && state.suites[state.suites.length - 1].indent >= indent) state.suites.pop();
      state.suites.push({ indent, name: open[2].trim() });
      state.suiteOpenCount += 1;
      continue;
    }
    const result = RESULT_LINE.exec(line);
    if (result && !handleResultLine(state, result)) return null;
  }
  if (state.suites.length !== 0) return null;
  if (state.suiteOpenCount > summary.suites) return null;
  if (state.passCount !== summary.pass || state.failCount !== summary.fail) return null;
  const skippedSuiteCount = summary.suites - state.suiteOpenCount;
  if (state.skipMarkCount < skippedSuiteCount) return null;
  if (state.skipMarkCount - skippedSuiteCount !== summary.skipped) return null;
  if (state.todoCount !== summary.todo) return null;
  return { occurrences: state.occurrences, passedCount: state.passCount, failedCount: state.failCount };
}

function resolveStackPath(rawPath: string, cwd: string | null): string | null {
  let candidate = rawPath.trim();
  if (candidate.length === 0 || candidate.startsWith("node:")) return null;
  if (candidate.startsWith("file://")) {
    try {
      candidate = fileURLToPath(candidate);
    } catch {
      return null;
    }
  }
  if (candidate.includes("node_modules/") || candidate.includes("node_modules\\")) return null;
  if (candidate.startsWith("/")) {
    if (!cwd) return null;
    if (!candidate.startsWith(`${cwd}/`)) return null;
    candidate = candidate.slice(cwd.length + 1);
  }
  return normalizeSafeRelativePath(candidate);
}

function parseLocation(raw: string, cwd: string | null): NodeTestStackFrame | null {
  const match = LOCATION.exec(raw.trim());
  if (!match) return null;
  const line = Number(match[2]);
  if (!Number.isInteger(line) || line < 1) return null;
  const path = resolveStackPath(match[1], cwd);
  if (!path) return null;
  return { path, line };
}

function parseFrames(bodyLines: string[], cwd: string | null): NodeTestStackFrame[] {
  const frames: NodeTestStackFrame[] = [];
  for (const line of bodyLines) {
    if (!/^\s+at\s+/.test(line)) continue;
    const match = STACK_FRAME_LINE.exec(line);
    if (!match) continue;
    const location = parseLocation(match[1] ?? match[2] ?? "", cwd);
    if (location) frames.push(location);
  }
  return frames;
}

function parseDetailBlock(
  headerMatch: RegExpExecArray,
  label: string,
  bodyLines: string[],
  cwd: string | null,
): ParsedDetailBlock | null {
  const declaredLine = Number(headerMatch[2]);
  if (!Number.isInteger(declaredLine) || declaredLine < 1) return null;
  const declaredPathRaw = headerMatch[1];
  const declaredPath = resolveStackPath(declaredPathRaw, cwd);
  const key = JSON.stringify([declaredPathRaw, declaredLine, label]);
  return {
    key,
    label,
    declaredPathRaw,
    declaredLine,
    frames: parseFrames(bodyLines, cwd),
  };
}

function skipBlankLines(lines: string[], index: number): number {
  let cursor = index;
  while (cursor < lines.length && lines[cursor].trim() === "") cursor += 1;
  return cursor;
}

function consumeDetailBody(lines: string[], index: number): { bodyLines: string[]; next: number } {
  const bodyLines: string[] = [];
  let cursor = index;
  while (cursor < lines.length) {
    const trimmed = lines[cursor].trim();
    if (trimmed === "") {
      bodyLines.push(lines[cursor]);
      cursor += 1;
      continue;
    }
    if (/^test at .+:\d+:\d+$/.test(trimmed)) break;
    bodyLines.push(lines[cursor]);
    cursor += 1;
  }
  return { bodyLines, next: cursor };
}

function consumeDetailBlock(
  lines: string[],
  index: number,
  cwd: string | null,
): { block: ParsedDetailBlock; next: number } | null {
  const start = skipBlankLines(lines, index);
  if (start >= lines.length) return null;
  const header = TEST_AT_LINE.exec(lines[start].trim());
  if (!header) return null;
  const resultIndex = skipBlankLines(lines, start + 1);
  if (resultIndex >= lines.length) return null;
  const result = DETAIL_RESULT_LINE.exec(lines[resultIndex].trim());
  if (!result) return null;
  const body = consumeDetailBody(lines, resultIndex + 1);
  const block = parseDetailBlock(header, result[1].trim(), body.bodyLines, cwd);
  return block ? { block, next: body.next } : null;
}

function parseDetailSection(
  lines: string[],
  start: number,
  failCount: number,
  cwd: string | null,
): ParsedDetailBlock[] | null {
  if (failCount === 0) {
    for (let index = start; index < lines.length; index += 1) {
      if (lines[index].trim() !== "") return null;
    }
    return [];
  }
  let index = skipBlankLines(lines, start);
  if (index >= lines.length || lines[index].trim() !== FAILING_TESTS_MARKER) return null;
  index += 1;
  const blocks: ParsedDetailBlock[] = [];
  const seenKeys = new Set<string>();
  while (index < lines.length) {
    const nextIndex = skipBlankLines(lines, index);
    if (nextIndex >= lines.length) break;
    const consumed = consumeDetailBlock(lines, nextIndex, cwd);
    if (!consumed) return null;
    index = consumed.next;
    if (seenKeys.has(consumed.block.key)) continue;
    seenKeys.add(consumed.block.key);
    blocks.push(consumed.block);
  }
  if (blocks.length !== failCount) return null;
  return blocks;
}

function finalizeOccurrences(occurrences: MainOccurrence[]): {
  passedCases: string[];
  failedCases: string[];
  ambiguousCases: string[];
} {
  const counts = new Map<string, number>();
  for (const occurrence of occurrences) counts.set(occurrence.identity, (counts.get(occurrence.identity) ?? 0) + 1);
  const ambiguous = new Set<string>();
  for (const [identity, count] of counts) if (count > 1) ambiguous.add(identity);
  const passed = new Set<string>();
  const failed = new Set<string>();
  for (const occurrence of occurrences) {
    if (ambiguous.has(occurrence.identity)) continue;
    if (occurrence.status === "pass") passed.add(occurrence.identity);
    else failed.add(occurrence.identity);
  }
  return {
    passedCases: [...passed],
    failedCases: [...failed],
    ambiguousCases: [...ambiguous],
  };
}

function identityLabel(identity: string): string | null {
  try {
    const parts = JSON.parse(identity);
    if (!Array.isArray(parts) || parts.length === 0) return null;
    return typeof parts[parts.length - 1] === "string" ? parts[parts.length - 1] : null;
  } catch {
    return null;
  }
}

function resolveFailureIdentity(label: string, failedCases: string[]): string | null {
  const matches = failedCases.filter((identity) => identityLabel(identity) === label);
  return matches.length === 1 ? matches[0] : null;
}

function stripTrailingEmptyLine(lines: string[]): string[] {
  const result = [...lines];
  while (result.length > 0 && result[result.length - 1] === "") result.pop();
  return result;
}

export function parseNodeTestReport(text: unknown, cwdValue: unknown): NodeTestReport | null {
  const normalized = normalizeDiagnosticText(text);
  if (normalized === null || normalized.length === 0) return null;
  const cwd = normalizeCwd(cwdValue);
  const lines = stripTrailingEmptyLine(normalized.split("\n"));
  const summaryResult = parseSummaryBlock(lines);
  if (!summaryResult) return null;
  const { index: summaryStart, summary } = summaryResult;
  const main = parseMainLines(lines.slice(0, summaryStart), summary);
  if (!main) return null;
  const details = parseDetailSection(lines, summaryStart + SUMMARY_KEYS.length, summary.fail, cwd);
  if (!details) return null;
  const cases = finalizeOccurrences(main.occurrences);
  const failures: NodeTestFailureDetail[] = details.map((block) => ({
    label: block.label,
    identity: resolveFailureIdentity(block.label, cases.failedCases),
    declaredPath: resolveStackPath(block.declaredPathRaw, cwd),
    declaredLine: block.declaredLine,
    frames: block.frames,
  }));
  return {
    summary,
    passedCases: cases.passedCases,
    failedCases: cases.failedCases,
    ambiguousCases: cases.ambiguousCases,
    failures,
  };
}
