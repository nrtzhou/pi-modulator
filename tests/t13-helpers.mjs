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

export const QUESTION = "WAIT_CONFIRMATION?";
export const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
export const NO_INHERITED_TEST_CONTEXT = { NODE_TEST_CONTEXT: undefined, NODE_TEST_WORKER_ID: undefined };

export function r02Hint(regressedCount) {
  return `${SOURCE_LABEL} 此前通过的 ${regressedCount} 个既有用例在本次检查中连续第 2 次失败（期间观察到生产文件改动，未重新检查，不推断根因）。`;
}

export function r06Hint(failureCount, regressedCount, path, startLine, endLine, intersectionCount) {
  return `${SOURCE_LABEL} 报告 ${failureCount} 个失败（${regressedCount} 个此前已通过）；堆栈与此前确认的改动区间相交：${path}:L${startLine}-L${endLine}（共 ${intersectionCount} 处，仅列交集，不推断因果）。`;
}

export function normalizeNodeTimings(value) {
  const encoded = JSON.stringify(value)
    .replace(/\(\d+(?:\.\d+)?m?s\)/g, "(TIME)")
    .replace(/duration_ms \d+(?:\.\d+)?/g, "duration_ms TIME");
  return JSON.parse(encoded);
}

export function writeFile(project, path, content) {
  const target = join(project.projectDir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

export function writeExecutable(project, path, content) {
  const target = join(project.projectDir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  chmodSync(target, 0o755);
}

export function editCall(path, oldText, newText) {
  return {
    kind: "toolCalls",
    calls: [{ name: "edit", args: { path, edits: [{ oldText, newText }] } }],
  };
}

export function multiEditCall(path, edits) {
  return { kind: "toolCalls", calls: [{ name: "edit", args: { path, edits } }] };
}

export function bashCall(command, extra = {}) {
  return { kind: "toolCalls", calls: [{ name: "bash", args: { command, ...extra } }] };
}

export function writeCall(path, content) {
  return { kind: "toolCalls", calls: [{ name: "write", args: { path, content } }] };
}

export function runPair(project, prepare, options = {}) {
  prepare();
  const baseline = runPi(project, { ...options, product: false });
  prepare();
  const loaded = runPi(project, { ...options, product: true });
  return { baseline, loaded };
}

export function assertNormalizedParity(baseline, loaded, expectedQuestion = QUESTION) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
  assert.equal(finalAssistantText(loaded), expectedQuestion);
  assert.equal(finalAssistantText(baseline), expectedQuestion);
  assert.ok(!loaded.stderr.includes("SENTINEL"));
  assert.deepEqual(
    normalizeNodeTimings(normalizedProviderRequests(loaded, true)),
    normalizeNodeTimings(normalizedProviderRequests(baseline, false)),
  );
  assert.deepEqual(normalizeNodeTimings(normalizedOriginalEvents(loaded)), normalizeNodeTimings(normalizedOriginalEvents(baseline)));
}

export function assertSilentRun(run) {
  assert.equal(run.status, 0, run.stderr);
  assert.equal(contextEditEntries(run).length, 0);
  assert.equal(finalAssistantText(run), QUESTION);
  assert.ok(!run.stderr.includes("SENTINEL"));
}
