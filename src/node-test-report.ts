const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const SUMMARY_KEYS = ["tests", "suites", "pass", "fail", "cancelled", "skipped", "todo", "duration_ms"] as const;
const SUMMARY_LINE = /^ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (.+)$/;
const FAILURES_MARKER = "✖ failing tests:";
const TEST_AT_LINE = /^test at .+:\d+:\d+$/;
const FAILED_CASE_LINE = /^✖ .+ \([0-9]+(?:\.[0-9]+)?m?s\)$/;
const ERROR_CATEGORY_LINE = /^ {2}([A-Za-z][A-Za-z0-9_]{0,31})(?:\s+\[[A-Za-z0-9_]+\])?(?::(?:\s|$)|$)/;

export const NODE_TEST_REPORT_MIN_LINES = 120;

export interface NodeTestCategorySummary {
  category: string;
  count: number;
  firstLine: number;
}

// Index of failures in Node's default test reporter ("spec") output.
// Only the "✖ failing tests:" detail section is counted; each category's firstLine
// is the 1-based line of its error-class detail line in the original text, and
// every detail must agree with the summary block.
export interface NodeTestFailureIndex {
  totalLines: number;
  summaryFail: number;
  failureCount: number;
  categories: NodeTestCategorySummary[];
}

function parseSummaryLine(line: string, expectedKey: (typeof SUMMARY_KEYS)[number]): number | null {
  const match = SUMMARY_LINE.exec(line);
  if (!match || match[1] !== expectedKey) return null;
  const raw = match[2];
  if (expectedKey === "duration_ms") {
    if (!/^\d+(?:\.\d+)?$/.test(raw)) return null;
  } else if (!/^\d+$/.test(raw)) {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function buildNodeTestFailureIndex(text: unknown): NodeTestFailureIndex | null {
  if (typeof text !== "string" || text.length === 0) return null;
  const cleaned = text.replace(ANSI_ESCAPE, "").replace(/\r\n?/g, "\n");
  const lines = cleaned.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines.length <= NODE_TEST_REPORT_MIN_LINES) return null;

  const summaryLines: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].startsWith("ℹ ")) summaryLines.push(index);
  }
  if (summaryLines.length !== SUMMARY_KEYS.length) return null;
  const summaryStart = summaryLines[0];
  for (let offset = 0; offset < SUMMARY_KEYS.length; offset += 1) {
    if (summaryLines[offset] !== summaryStart + offset) return null;
  }

  const summary: Record<string, number> = {};
  for (let offset = 0; offset < SUMMARY_KEYS.length; offset += 1) {
    const key = SUMMARY_KEYS[offset];
    const value = parseSummaryLine(lines[summaryStart + offset], key);
    if (value === null) return null;
    summary[key] = value;
  }
  if (summary.fail < 1 || summary.cancelled !== 0) return null;
  if (summary.tests !== summary.pass + summary.fail + summary.cancelled + summary.skipped + summary.todo) return null;

  let markerIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index] === FAILURES_MARKER) {
      if (markerIndex >= 0) return null;
      markerIndex = index;
    }
  }
  if (markerIndex <= summaryStart) return null;

  const failures: Array<{ category: string; line: number }> = [];
  let index = markerIndex + 1;
  while (index < lines.length) {
    const line = lines[index];
    if (line === "") {
      index += 1;
      continue;
    }
    if (!TEST_AT_LINE.test(line)) return null;
    index += 1;
    if (index >= lines.length || !FAILED_CASE_LINE.test(lines[index])) return null;
    index += 1;
    if (index >= lines.length) return null;
    const categoryMatch = ERROR_CATEGORY_LINE.exec(lines[index]);
    if (!categoryMatch) return null;
    failures.push({ category: categoryMatch[1], line: index + 1 });
    index += 1;
    while (index < lines.length && !TEST_AT_LINE.test(lines[index])) {
      const continuation = lines[index];
      if (continuation !== "" && !/^\s/.test(continuation)) return null;
      index += 1;
    }
  }

  if (failures.length !== summary.fail) return null;

  const byCategory = new Map<string, { count: number; firstLine: number }>();
  for (const failure of failures) {
    const existing = byCategory.get(failure.category);
    if (existing) existing.count += 1;
    else byCategory.set(failure.category, { count: 1, firstLine: failure.line });
  }
  if (byCategory.size < 2) return null;

  const categories = [...byCategory.entries()]
    .map(([category, value]) => ({ category, count: value.count, firstLine: value.firstLine }))
    .sort((left, right) => right.count - left.count || left.firstLine - right.firstLine || left.category.localeCompare(right.category));
  if (!categories.some((category) => category.count >= 3)) return null;

  return { totalLines: lines.length, summaryFail: summary.fail, failureCount: failures.length, categories };
}
