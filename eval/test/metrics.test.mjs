import test from "node:test";
import assert from "node:assert/strict";
import {
  UNKNOWN,
  aggregateRecords,
  aggregateRecordsBy,
  normalizeMetricValue,
  summarizeMetric,
} from "../lib/metrics.mjs";

function run({ status = "completed", passed = false, usage = {}, observed = {}, metadata = {} } = {}) {
  return { taskId: "t", group: "a33", split: "tuning", status, passed, usage, observed, metadata };
}

test("summarizeMetric distinguishes known zero from unknown and never fills missing with zero", () => {
  assert.deepEqual(summarizeMetric([0, 4]), {
    knownCount: 2,
    unknownCount: 0,
    sum: 4,
    mean: 2,
    complete: true,
  });

  const missing = summarizeMetric([undefined, null, "unknown"]);
  assert.deepEqual(missing, {
    knownCount: 0,
    unknownCount: 3,
    sum: UNKNOWN,
    mean: UNKNOWN,
    complete: false,
  });
  assert.notEqual(missing.sum, 0);
  assert.notEqual(missing.mean, 0);

  const partial = summarizeMetric([5, "unknown", undefined]);
  assert.equal(partial.knownCount, 1);
  assert.equal(partial.unknownCount, 2);
  assert.equal(partial.sum, 5);
  assert.equal(partial.mean, 5);
  assert.equal(partial.complete, false);

  const empty = summarizeMetric([]);
  assert.equal(empty.sum, UNKNOWN);
  assert.equal(empty.mean, UNKNOWN);
});

test("normalizeMetricValue rejects invalid negative or non-numeric measurements", () => {
  assert.equal(normalizeMetricValue(0), 0);
  assert.equal(normalizeMetricValue(12.5), 12.5);
  assert.equal(normalizeMetricValue(undefined), UNKNOWN);
  assert.equal(normalizeMetricValue(null), UNKNOWN);
  assert.equal(normalizeMetricValue("unknown"), UNKNOWN);
  assert.throws(() => normalizeMetricValue(-1), /negative|invalid/i);
  assert.throws(() => normalizeMetricValue(Number.NaN), /invalid|finite/i);
  assert.throws(() => normalizeMetricValue("4"), /invalid/i);
});

test("aggregateRecords summarizes usage and observed metrics with unknown fields intact", () => {
  const records = [
    run({
      passed: true,
      usage: {
        requests: 4,
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 300,
        cacheWriteTokens: 0,
        costUsd: 0.5,
        latencyMs: 1200,
        manualCorrections: 0,
        repeatedFailures: 1,
      },
      observed: {
        triggerCount: 1,
        suppressedMissingEvidence: 0,
        suppressedBudget: 2,
        duplicateDiagnostics: 0,
        equivalentHints: 1,
        unfixedDefects: 0,
      },
    }),
    run({
      passed: false,
      usage: {
        requests: 6,
        inputTokens: "unknown",
        outputTokens: 400,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: "unknown",
        latencyMs: 1800,
        manualCorrections: 1,
        repeatedFailures: 0,
      },
      observed: {
        triggerCount: 0,
        suppressedMissingEvidence: 1,
        suppressedBudget: 0,
        duplicateDiagnostics: 1,
        equivalentHints: 0,
        unfixedDefects: 1,
      },
    }),
    run({
      status: "interrupted",
      passed: null,
      usage: { requests: 2 },
      observed: {},
    }),
  ];

  const summary = aggregateRecords(records);
  assert.equal(summary.runCount, 3);
  assert.deepEqual(summary.statusCounts, { completed: 2, interrupted: 1, invalid: 0, other: 0 });
  assert.equal(summary.completedPassed, 1);
  assert.equal(summary.completedFailed, 1);
  assert.equal(summary.completedScored, 2);
  assert.equal(summary.passRate, 0.5);

  assert.equal(summary.usage.requests.knownCount, 3);
  assert.equal(summary.usage.requests.sum, 12);
  assert.equal(summary.usage.requests.mean, 4);

  assert.equal(summary.usage.inputTokens.knownCount, 1);
  assert.equal(summary.usage.inputTokens.unknownCount, 2);
  assert.equal(summary.usage.inputTokens.sum, 1000);
  assert.equal(summary.usage.inputTokens.complete, false);

  assert.equal(summary.usage.costUsd.knownCount, 1);
  assert.equal(summary.usage.costUsd.unknownCount, 2);
  assert.equal(summary.usage.cacheReadTokens.sum, 300);
  assert.equal(summary.usage.cacheWriteTokens.knownCount, 2);
  assert.equal(summary.usage.cacheWriteTokens.sum, 0);
  assert.equal(summary.usage.manualCorrections.sum, 1);
  assert.equal(summary.usage.repeatedFailures.sum, 1);
  assert.equal(summary.usage.latencyMs.mean, 1500);

  assert.equal(summary.observed.triggerCount.knownCount, 2);
  assert.equal(summary.observed.triggerCount.unknownCount, 1);
  assert.deepEqual(summary.observed.triggeredRuns, {
    knownCount: 2,
    unknownCount: 1,
    triggered: 1,
    notTriggered: 1,
    complete: false,
  });
  assert.equal(summary.observed.suppressedBudget.sum, 2);
  assert.equal(summary.observed.duplicateDiagnostics.sum, 1);
  assert.equal(summary.observed.unfixedDefects.sum, 1);
  assert.equal(summary.observed.suppressedMissingEvidence.knownCount, 2);
});

test("aggregateRecords marks all-unknown metrics and triggers as unknown, not zero", () => {
  const summary = aggregateRecords([
    run({ passed: null, usage: {}, observed: {} }),
    run({
      passed: null,
      usage: { requests: "unknown", inputTokens: "unknown", costUsd: "unknown" },
      observed: { triggerCount: "unknown" },
    }),
  ]);
  assert.equal(summary.usage.requests.knownCount, 0);
  assert.equal(summary.usage.requests.unknownCount, 2);
  assert.equal(summary.usage.requests.sum, UNKNOWN);
  assert.equal(summary.usage.requests.mean, UNKNOWN);
  assert.equal(summary.usage.inputTokens.sum, UNKNOWN);
  assert.equal(summary.usage.costUsd.sum, UNKNOWN);
  assert.equal(summary.observed.triggerCount.sum, UNKNOWN);
  assert.deepEqual(summary.observed.triggeredRuns, {
    knownCount: 0,
    unknownCount: 2,
    triggered: UNKNOWN,
    notTriggered: UNKNOWN,
    complete: false,
  });
  assert.equal(summary.passRate, UNKNOWN);
});

test("aggregateRecords treats observed zero triggers as a known zero and separates pass rates by status", () => {
  const summary = aggregateRecords([
    run({ status: "completed", passed: true, observed: { triggerCount: 0 } }),
    run({ status: "completed", passed: true, observed: { triggerCount: 0 } }),
    run({ status: "invalid", passed: null, observed: { triggerCount: 0 } }),
  ]);
  assert.deepEqual(summary.observed.triggeredRuns, {
    knownCount: 3,
    unknownCount: 0,
    triggered: 0,
    notTriggered: 3,
    complete: true,
  });
  assert.equal(summary.statusCounts.invalid, 1);
  assert.equal(summary.completedScored, 2);
  assert.equal(summary.completedPassed, 2);
  assert.equal(summary.passRate, 1);
});

test("aggregateRecordsBy groups by nested metadata while preserving false and marking missing as unknown", () => {
  const records = [
    run({ metadata: { triggerMode: "natural", extensionLoaded: true } }),
    run({ metadata: { triggerMode: "forced", extensionLoaded: false } }),
    run({ metadata: { triggerMode: "natural" } }),
    run({ metadata: {} }),
    run({ metadata: { triggerMode: null, extensionLoaded: "unknown" } }),
  ];

  const byTriggerMode = aggregateRecordsBy(records, "metadata.triggerMode");
  assert.deepEqual(
    byTriggerMode.map((row) => [row.value, row.runCount]),
    [
      ["forced", 1],
      ["natural", 2],
      [UNKNOWN, 2],
    ],
  );

  const byLoaded = aggregateRecordsBy(records, "metadata.extensionLoaded");
  assert.deepEqual(
    byLoaded.map((row) => [row.value, row.runCount]),
    [
      [false, 1],
      [true, 1],
      [UNKNOWN, 3],
    ],
  );
});
