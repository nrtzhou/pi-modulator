const NODE_SPEC_SUITE_START = /^▶\s+(.+?)\s*$/;
const NODE_SPEC_RESULT = /^([✔✖✗×✓﹣])\s+(.+?)\s+\([0-9]+(?:\.[0-9]+)?m?s\)(?:\s+#\s+.*)?$/;
const TAP_RESULT = /^(not ok|ok)\s+\d+\s+-\s+(.+)$/;
const TAP_SUBTEST = /^#\s*Subtest:\s*(.+)$/;
const GO_RUN = /^===\s+RUN\s+(\S+)$/;
const GO_RESULT = /^---\s+(?:PASS|FAIL|SKIP):\s+(\S+)/;
const PYTEST_RESULT = /^(\S+::\S+)\s+(?:PASSED|FAILED|SKIPPED|XFAIL|XPASS|ERROR)\b/;

type OpenKind = "node-suite" | "tap-subtest" | "go-test";

interface OpenSpan {
  kind: OpenKind;
  name: string;
  line: number;
}

export interface TestProgressFacts {
  completed: number;
  lastProgressLine: number;
  openStartLine: number | undefined;
}

function findOpen(open: OpenSpan[], kind: OpenKind, name: string): number {
  for (let index = open.length - 1; index >= 0; index -= 1) {
    if (open[index].kind === kind && open[index].name === name) return index;
  }
  return -1;
}

// Recognizable progress from Node's default test reporter, TAP, Go test and pytest -v.
// Only counts and 1-based line numbers are reported; test names are never echoed.
export function inspectTestProgress(text: unknown): TestProgressFacts | null {
  if (typeof text !== "string" || text.length === 0) return null;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const open: OpenSpan[] = [];
  let completed = 0;
  let lastProgressLine: number | undefined;

  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed === "✖ failing tests:") break;
    const line = index + 1;

    const suiteStart = NODE_SPEC_SUITE_START.exec(trimmed);
    if (suiteStart) {
      open.push({ kind: "node-suite", name: suiteStart[1].trim(), line });
      lastProgressLine = line;
      continue;
    }
    const nodeResult = NODE_SPEC_RESULT.exec(trimmed);
    if (nodeResult) {
      const name = nodeResult[2].trim();
      const closing = findOpen(open, "node-suite", name);
      if (closing >= 0) open.splice(closing, 1);
      else completed += 1;
      lastProgressLine = line;
      continue;
    }
    const tapSubtest = TAP_SUBTEST.exec(trimmed);
    if (tapSubtest) {
      open.push({ kind: "tap-subtest", name: tapSubtest[1].trim(), line });
      lastProgressLine = line;
      continue;
    }
    const tapResult = TAP_RESULT.exec(trimmed);
    if (tapResult) {
      const name = tapResult[2].replace(/\s+#\s+.*$/, "").trim();
      const closing = findOpen(open, "tap-subtest", name);
      if (closing >= 0) open.splice(closing, 1);
      else completed += 1;
      lastProgressLine = line;
      continue;
    }
    const goRun = GO_RUN.exec(trimmed);
    if (goRun) {
      open.push({ kind: "go-test", name: goRun[1], line });
      lastProgressLine = line;
      continue;
    }
    const goResult = GO_RESULT.exec(trimmed);
    if (goResult) {
      const closing = findOpen(open, "go-test", goResult[1]);
      if (closing >= 0) open.splice(closing, 1);
      completed += 1;
      lastProgressLine = line;
      continue;
    }
    if (PYTEST_RESULT.test(trimmed)) {
      completed += 1;
      lastProgressLine = line;
      continue;
    }
  }

  if (lastProgressLine === undefined) return null;
  let openStartLine: number | undefined;
  for (const span of open) {
    if (openStartLine === undefined || span.line < openStartLine) openStartLine = span.line;
  }
  return { completed, lastProgressLine, openStartLine };
}
