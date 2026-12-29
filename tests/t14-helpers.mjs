import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  contextEditEntries,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runPi,
  SOURCE_LABEL,
} from "./harness.mjs";
import { resetProjectRepo } from "./t11-helpers.mjs";

export const QUESTION = "WAIT_CONFIRMATION?";
export const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

export function pytestFailOutput(path = "tests/test_calc.py", testName = "test_sum", message = "assert 3 == 4") {
  return [
    "============================= test session starts ==============================",
    "collected 1 item",
    "",
    `${path} F                                                     [100%]`,
    "",
    "=================================== FAILURES ===================================",
    `___________________________________ ${testName} ___________________________________`,
    "",
    `    def ${testName}():`,
    ">       assert sum(1, 2) == 4",
    `E       ${message}`,
    "",
    `${path}:3: AssertionError`,
    "=========================== short test summary info ============================",
    `FAILED ${path}::${testName} - ${message}`,
    "============================== 1 failed in 0.01s ===============================",
    "",
  ].join("\n");
}

export const PYTEST_FAIL_OUTPUT = pytestFailOutput();

export const PYTEST_PASS_OUTPUT = [
  "============================= test session starts ==============================",
  "collected 1 item",
  "",
  "tests/test_calc.py .                                                     [100%]",
  "",
  "============================== 1 passed in 0.01s ===============================",
  "",
].join("\n");

export function r08Hint(attempts) {
  return `${SOURCE_LABEL} 同一验证失败特征在修复尝试 ${attempts} 次后仍重复出现；无修改的重跑不计为新修复。`;
}

export function r09Hint(attempts, path, roundTrips, phrase = "已回到修改前内容") {
  return `${SOURCE_LABEL} 同一验证失败特征在修复尝试 ${attempts} 次后仍重复出现；当前变化：${path} 往返 ${roundTrips} 次（${phrase}，未重新检查）。`;
}

export function r09NoPathHint(attempts, roundTrips, phrase = "已回到修改前内容", fileCount = 0) {
  const scope = fileCount > 1 ? `${fileCount} 个文件的已验证修改` : "已验证修改";
  return `${SOURCE_LABEL} 同一验证失败特征在修复尝试 ${attempts} 次后仍重复出现；当前变化：${scope}往返 ${roundTrips} 次（${phrase}，未重新检查）。`;
}

export function writeProjectFile(project, path, content) {
  const target = join(project.projectDir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

export function resetProject(project) {
  resetProjectRepo(project);
}

function createStubCases(project, toolName, cases) {
  const dir = join(project.logsDir, `t14-stub-${project.nextId()}`);
  mkdirSync(dir, { recursive: true });
  cases.forEach((item, index) => {
    const number = index + 1;
    writeFileSync(join(dir, `out-${number}.txt`), item.output);
    writeFileSync(join(dir, `exit-${number}.txt`), String(item.exit ?? 0));
  });
  const script = join(project.binDir, toolName);
  writeFileSync(
    script,
    [
      "#!/bin/sh",
      'dir="$T14_STUB_DIR"',
      'count_file="$dir/count"',
      "n=0",
      'if [ -f "$count_file" ]; then n=$(cat "$count_file"); fi',
      "n=$((n+1))",
      'printf "%s" "$n" > "$count_file"',
      'if [ ! -f "$dir/out-$n.txt" ]; then printf "%s\\n" "unexpected stub call $n: $*" >&2; exit 99; fi',
      'cat "$dir/out-$n.txt"',
      'exit "$(cat "$dir/exit-$n.txt")"',
      "",
    ].join("\n"),
  );
  chmodSync(script, 0o755);
  return { T14_STUB_DIR: dir };
}

export function runPairWithStub(project, options) {
  const { setup = () => {}, responses, cases, toolName = "pytest", ...rest } = options;
  resetProject(project);
  setup();
  const baselineEnv = createStubCases(project, toolName, cases);
  const baseline = runPi(project, {
    ...rest,
    responses,
    product: false,
    env: { ...(rest.env ?? {}), ...baselineEnv },
  });
  resetProject(project);
  setup();
  const loadedEnv = createStubCases(project, toolName, cases);
  const loaded = runPi(project, {
    ...rest,
    responses,
    product: true,
    env: { ...(rest.env ?? {}), ...loadedEnv },
  });
  return { baseline, loaded };
}

export function normalizeToolTimings(value) {
  const encoded = JSON.stringify(value)
    .replace(/\(\d+(?:\.\d+)?m?s\)/g, "(TIME)")
    .replace(/duration_ms \d+(?:\.\d+)?/g, "duration_ms TIME")
    .replace(/\bin \d+\.\d+s\b/g, "in TIME s");
  return JSON.parse(encoded);
}

export function assertStubParity(baseline, loaded) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
  assert.equal(finalAssistantText(loaded), QUESTION);
  assert.equal(finalAssistantText(loaded), finalAssistantText(baseline));
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, false));
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
}

export function assertSilentStubRun(baseline, loaded) {
  assertStubParity(baseline, loaded);
  assert.equal(contextEditEntries(loaded).length, 0);
}

export function bashTurnEnds(run) {
  return run.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
}

export function bashToolResults(run) {
  return run.probeRecords.filter((record) => record.kind === "tool_result");
}
