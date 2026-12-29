import { createHash } from "node:crypto";
import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { parseDirectNodeTestCommand } from "./node-test-command.ts";
import { parseDirectPytestCommand } from "./pytest-command.ts";

// Recognized verification commands and their complete failure/pass reports.
// Supported formats are Node's default test reporter and pytest's short test
// summary; anything else stays silent instead of guessing a failure feature.

export type VerificationFormat = "node-test" | "pytest";

export interface VerificationCommand {
  format: VerificationFormat;
  tokens: string[];
  scopeKey: string;
}

export type VerificationClassification =
  | { kind: "passed"; command: VerificationCommand }
  | { kind: "failed"; command: VerificationCommand; failureKey: string }
  | { kind: "unrecognized"; command: VerificationCommand };

export interface BashVerificationInput {
  command: string;
  isError: boolean;
  exitCode: number | null | undefined;
  output: string;
}

interface ReportFacts {
  passed: number;
  failed: number;
  failureIds: string[];
}

const NODE_SUMMARY_KEYS = ["tests", "suites", "pass", "fail", "cancelled", "skipped", "todo", "duration_ms"] as const;
const NODE_SUMMARY_LINE = /^ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (.+)$/;
const NODE_TEST_AT = /^test at (.+):(\d+):(\d+)$/;
const NODE_FAILED_CASE = /^✖ (.+) \(\d+(?:\.\d+)?m?s\)$/;
const PYTEST_FOOTER =
  /^(?:=+\s*)?((?:\d+\s+(?:passed|failed|errors?|skipped|deselected|xfailed|xpassed|warnings?)(?:,\s*)?)+)\s+in\s+[\d.]+s(?:\s*=+)?$/;
const PYTEST_SHORT_HEADER = /^=+\s*short test summary info\s*=+$/;

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
}

function normalizeIdentityPath(raw: string): string {
  let path = raw.replaceAll("\\", "/");
  while (path.startsWith("./")) path = path.slice(2);
  return path;
}

function parseNodeSummary(lines: string[]): { start: number; counts: Record<string, number> } | null {
  const indices: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].startsWith("ℹ ")) indices.push(index);
  }
  if (indices.length !== NODE_SUMMARY_KEYS.length) return null;
  const start = indices[0];
  for (let offset = 0; offset < NODE_SUMMARY_KEYS.length; offset += 1) {
    if (indices[offset] !== start + offset) return null;
  }
  const counts: Record<string, number> = {};
  for (let offset = 0; offset < NODE_SUMMARY_KEYS.length; offset += 1) {
    const key = NODE_SUMMARY_KEYS[offset];
    const match = NODE_SUMMARY_LINE.exec(lines[start + offset]);
    if (!match || match[1] !== key) return null;
    const raw = match[2];
    if (key === "duration_ms") {
      if (!/^\d+(?:\.\d+)?$/.test(raw)) return null;
    } else if (!/^\d+$/.test(raw)) {
      return null;
    }
    counts[key] = Number(raw);
  }
  if (counts.cancelled !== 0) return null;
  if (counts.tests !== counts.pass + counts.fail + counts.cancelled + counts.skipped + counts.todo) return null;
  return { start, counts };
}

function parseNodeReport(lines: string[]): ReportFacts | null {
  const summary = parseNodeSummary(lines);
  if (!summary) return null;
  const { start, counts } = summary;
  if (counts.fail === 0) {
    if (counts.pass < 1) return null;
    return { passed: counts.pass, failed: 0, failureIds: [] };
  }
  let markerIndex = -1;
  for (let index = start + NODE_SUMMARY_KEYS.length; index < lines.length; index += 1) {
    if (lines[index] === "✖ failing tests:") {
      if (markerIndex >= 0) return null;
      markerIndex = index;
    }
  }
  if (markerIndex < 0) return null;
  const failureIds: string[] = [];
  let index = markerIndex + 1;
  while (index < lines.length) {
    if (lines[index] === "") {
      index += 1;
      continue;
    }
    const at = NODE_TEST_AT.exec(lines[index]);
    if (!at) return null;
    const testPath = normalizeIdentityPath(at[1]);
    index += 1;
    if (index >= lines.length) return null;
    const nameMatch = NODE_FAILED_CASE.exec(lines[index]);
    if (!nameMatch) return null;
    const testName = nameMatch[1];
    index += 1;
    let detailLines = 0;
    while (index < lines.length && !NODE_TEST_AT.test(lines[index])) {
      const line = lines[index];
      if (line !== "") {
        if (!/^\s/.test(line)) return null;
        detailLines += 1;
      }
      index += 1;
    }
    if (detailLines === 0) return null;
    failureIds.push(JSON.stringify([testPath, testName]));
  }
  if (failureIds.length !== counts.fail) return null;
  failureIds.sort();
  return { passed: counts.pass, failed: counts.fail, failureIds };
}

function parsePytestSummaryLine(line: string): { passed: number; failed: number; errors: number } | null {
  const match = PYTEST_FOOTER.exec(line.trim());
  if (!match) return null;
  const result = { passed: 0, failed: 0, errors: 0 };
  const parts = match[1].split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  for (const part of parts) {
    const item = /^(\d+)\s+(passed|failed|errors?|skipped|deselected|xfailed|xpassed|warnings?)$/.exec(part);
    if (!item) return null;
    const count = Number(item[1]);
    const label = item[2];
    if (label === "passed") result.passed = count;
    else if (label === "failed") result.failed = count;
    else if (label === "error" || label === "errors") result.errors += count;
  }
  return result;
}

function parsePytestReport(lines: string[]): ReportFacts | null {
  let footerIndex = -1;
  let summary: { passed: number; failed: number; errors: number } | null = null;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].trim() === "") continue;
    const parsed = parsePytestSummaryLine(lines[index]);
    if (parsed) {
      footerIndex = index;
      summary = parsed;
      break;
    }
  }
  if (!summary || footerIndex < 0) return null;
  if (summary.errors > 0) return null;
  if (summary.failed === 0) {
    if (summary.passed < 1) return null;
    return { passed: summary.passed, failed: 0, failureIds: [] };
  }
  let headerIndex = -1;
  for (let index = 0; index < footerIndex; index += 1) {
    if (PYTEST_SHORT_HEADER.test(lines[index].trim())) {
      if (headerIndex >= 0) return null;
      headerIndex = index;
    }
  }
  if (headerIndex < 0) return null;
  const failureIds: string[] = [];
  for (let index = headerIndex + 1; index < footerIndex; index += 1) {
    const line = lines[index].trim();
    if (line === "") continue;
    if (!line.startsWith("FAILED ")) return null;
    const rest = line.slice("FAILED ".length).trim();
    const separator = rest.indexOf(" - ");
    const nodeId = (separator >= 0 ? rest.slice(0, separator) : rest).trim();
    const pathSeparator = nodeId.indexOf("::");
    if (pathSeparator <= 0 || pathSeparator + 2 >= nodeId.length) return null;
    const testPath = normalizeIdentityPath(nodeId.slice(0, pathSeparator));
    const testName = nodeId.slice(pathSeparator + 2);
    if (!testPath || !testName) return null;
    failureIds.push(JSON.stringify([testPath, testName]));
  }
  if (failureIds.length !== summary.failed) return null;
  failureIds.sort();
  return { passed: summary.passed, failed: summary.failed, failureIds };
}

export function classifyVerificationCommand(command: unknown): VerificationCommand | null {
  const nodeTest = parseDirectNodeTestCommand(command);
  if (nodeTest) {
    return {
      format: "node-test",
      tokens: nodeTest.tokens,
      scopeKey: digest(["scope", "node-test", nodeTest.tokens]),
    };
  }
  const pytest = parseDirectPytestCommand(command);
  if (pytest) {
    return {
      format: "pytest",
      tokens: pytest.tokens,
      scopeKey: digest(["scope", "pytest", pytest.tokens]),
    };
  }
  return null;
}

export function classifyBashVerification(input: BashVerificationInput): VerificationClassification | null {
  const command = classifyVerificationCommand(input.command);
  if (!command) return null;
  const normalized = normalizeDiagnosticText(input.output);
  if (normalized === null) return null;
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const isSuccess = input.isError === false && input.exitCode === 0;
  const isFailure =
    input.isError === true &&
    typeof input.exitCode === "number" &&
    Number.isInteger(input.exitCode) &&
    input.exitCode > 0;
  if (!isSuccess && !isFailure) return { kind: "unrecognized", command };
  if (isFailure && input.exitCode !== 1) return { kind: "unrecognized", command };
  const facts = command.format === "node-test" ? parseNodeReport(lines) : parsePytestReport(lines);
  if (!facts) return { kind: "unrecognized", command };
  if (isSuccess) {
    if (facts.failed !== 0 || facts.passed < 1) return { kind: "unrecognized", command };
    return { kind: "passed", command };
  }
  if (facts.failed < 1 || facts.failureIds.length !== facts.failed) return { kind: "unrecognized", command };
  return {
    kind: "failed",
    command,
    failureKey: digest(["failure", command.format, command.scopeKey, facts.failureIds]),
  };
}
