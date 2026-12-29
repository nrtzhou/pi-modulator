import test from "node:test";
import assert from "node:assert/strict";
import {
  clopperPearson,
  computePairedStats,
  exactMcNemarPValue,
  wilsonInterval,
} from "../lib/pair-stats.mjs";

function assertClose(actual, expected, tolerance = 1e-4) {
  assert.equal(typeof actual, "number", `expected number, got ${String(actual)}`);
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

function record(taskId, group, passed, overrides = {}) {
  return {
    taskId,
    group,
    split: overrides.split ?? "tuning",
    status: overrides.status ?? "completed",
    reason: overrides.reason ?? null,
    passed,
    metadata: overrides.metadata ?? { extensionLoaded: group !== "baseline" },
    observed: overrides.observed ?? { triggerCount: 1 },
  };
}

test("wilsonInterval matches known score interval values", () => {
  const half = wilsonInterval(5, 10);
  assertClose(half.lower, 0.236593, 1e-5);
  assertClose(half.upper, 0.763407, 1e-5);

  const zero = wilsonInterval(0, 10);
  assertClose(zero.lower, 0, 1e-12);
  assertClose(zero.upper, 0.277533, 1e-5);

  const full = wilsonInterval(10, 10);
  assertClose(full.lower, 0.722467, 1e-5);
  assertClose(full.upper, 1, 1e-12);
});

test("clopperPearson matches known exact binomial confidence intervals", () => {
  const zero = clopperPearson(0, 10);
  assertClose(zero.lower, 0, 1e-12);
  assertClose(zero.upper, 0.308535, 1e-4);

  const full = clopperPearson(10, 10);
  assertClose(full.lower, 0.691465, 1e-4);
  assertClose(full.upper, 1, 1e-12);

  const middle = clopperPearson(5, 10);
  assertClose(middle.lower, 0.187086, 1e-3);
  assertClose(middle.upper, 0.812914, 1e-3);

  const one = clopperPearson(1, 10);
  assertClose(one.lower, 0.002529, 1e-4);
  assertClose(one.upper, 0.4450, 1e-3);

  assert.throws(() => clopperPearson(0, 0), /total/i);
  assert.throws(() => clopperPearson(11, 10), /successes/i);
});

test("exactMcNemarPValue matches exact two-sided binomial literals", () => {
  assertClose(exactMcNemarPValue(9, 1), 22 / 1024, 1e-12);
  assertClose(exactMcNemarPValue(1, 9), 22 / 1024, 1e-12);
  assertClose(exactMcNemarPValue(0, 5), 2 / 32, 1e-12);
  assertClose(exactMcNemarPValue(3, 1), 10 / 16, 1e-12);
  assertClose(exactMcNemarPValue(1, 1), 1, 1e-12);
  assert.equal(exactMcNemarPValue(0, 0), 1);
});

test("computePairedStats reports all four paired categories and lists exclusions with reasons", () => {
  const records = [
    record("a", "baseline", false, { split: "tuning" }),
    record("a", "a33", true, { split: "tuning" }),
    record("b", "baseline", true, { split: "tuning" }),
    record("b", "a33", false, { split: "tuning" }),
    record("c", "baseline", false, { split: "holdout" }),
    record("c", "a33", false, { split: "holdout", observed: { triggerCount: 0 } }),
    record("d", "baseline", true, { split: "holdout" }),
    record("d", "a33", true, { split: "holdout", observed: { triggerCount: 0 } }),
    record("e", "baseline", false, { split: "tuning" }),
    record("e", "a33", null, {
      split: "tuning",
      status: "interrupted",
      reason: "request-budget-exhausted",
    }),
    record("f", "baseline", true, { split: "tuning" }),
    record("f", "a33", null, { split: "tuning", status: "invalid", reason: "workspace-missing" }),
    record("g", "baseline", null, { split: "tuning", status: "interrupted", reason: "user-cancelled" }),
    record("g", "a33", true, { split: "tuning" }),
    record("h", "baseline", false, { split: "tuning" }),
  ];

  const stats = computePairedStats({
    records,
    baselineGroup: "baseline",
    experimentGroup: "a33",
    scope: "all",
  });

  assert.equal(stats.experiment, "a33");
  assert.equal(stats.scope, "all");
  assert.equal(stats.validPairs, 4);
  assert.deepEqual(stats.counts, { rescued: 1, lost: 1, bothPass: 1, bothFail: 1 });
  assert.equal(stats.passRate.baseline.passed, 2);
  assert.equal(stats.passRate.experiment.passed, 2);
  assert.equal(stats.passRate.difference, 0);
  assert.equal(stats.passRate.mcnemarExactPValue, 1);
  assert.equal(stats.pairs.length, 4);
  assert.deepEqual(
    stats.pairs.map((pair) => [pair.taskId, pair.outcome]),
    [
      ["a", "rescued"],
      ["b", "lost"],
      ["c", "both-fail"],
      ["d", "both-pass"],
    ],
  );

  const excludedByTask = Object.fromEntries(stats.excludedPairs.map((pair) => [pair.taskId, pair]));
  assert.deepEqual(Object.keys(excludedByTask).sort(), ["e", "f", "g", "h"]);
  assert.equal(excludedByTask.e.reason, "experiment-interrupted");
  assert.equal(excludedByTask.e.experimentReason, "request-budget-exhausted");
  assert.equal(excludedByTask.f.reason, "experiment-invalid");
  assert.equal(excludedByTask.f.experimentReason, "workspace-missing");
  assert.equal(excludedByTask.g.reason, "baseline-interrupted");
  assert.equal(excludedByTask.g.baselineReason, "user-cancelled");
  assert.equal(excludedByTask.h.reason, "missing-experiment-run");
});

test("computePairedStats computes paired difference CI and unknown uncertainty without discordant pairs", () => {
  const records = [];
  const add = (suffix, baselinePassed, experimentPassed) => {
    records.push(record(`p${suffix}`, "baseline", baselinePassed));
    records.push(record(`p${suffix}`, "a33", experimentPassed));
  };
  // 4 rescued, 1 lost, 3 both pass, 2 both fail => validPairs=10, discordant=5, difference=0.3
  for (let i = 0; i < 4; i += 1) add(`r${i}`, false, true);
  add("l0", true, false);
  for (let i = 0; i < 3; i += 1) add(`b${i}`, true, true);
  for (let i = 0; i < 2; i += 1) add(`f${i}`, false, false);

  const stats = computePairedStats({
    records,
    baselineGroup: "baseline",
    experimentGroup: "a33",
  });

  assert.equal(stats.validPairs, 10);
  assert.equal(stats.counts.rescued, 4);
  assert.equal(stats.counts.lost, 1);
  assertClose(stats.passRate.difference, 0.3, 1e-12);
  assert.equal(stats.passRate.differenceCi95.status, "known");
  assertClose(stats.passRate.differenceCi95.lower, -0.2164, 1e-3);
  assertClose(stats.passRate.differenceCi95.upper, 0.4949, 1e-3);
  assertClose(stats.passRate.mcnemarExactPValue, 12 / 32, 1e-12);

  const sameOutcomeRecords = [
    record("x", "baseline", true),
    record("x", "a33", true),
    record("y", "baseline", false),
    record("y", "a33", false),
  ];
  const same = computePairedStats({
    records: sameOutcomeRecords,
    baselineGroup: "baseline",
    experimentGroup: "a33",
  });
  assert.equal(same.validPairs, 2);
  assert.equal(same.passRate.difference, 0);
  assert.equal(same.passRate.differenceCi95.status, "unknown");
  assert.equal(same.passRate.differenceCi95.reason, "no-discordant-pairs");
  assert.equal(same.passRate.mcnemarExactPValue, 1);
  assert.equal(typeof same.passRate.baseline.ci95.lower, "number");

  const noValid = computePairedStats({
    records: [
      record("z", "baseline", false),
      record("z", "a33", null, { status: "interrupted", reason: "timeout" }),
    ],
    baselineGroup: "baseline",
    experimentGroup: "a33",
  });
  assert.equal(noValid.validPairs, 0);
  assert.equal(noValid.passRate.baseline.rate, "unknown");
  assert.equal(noValid.passRate.experiment.rate, "unknown");
  assert.equal(noValid.passRate.difference, "unknown");
  assert.equal(noValid.passRate.differenceCi95.status, "unknown");
  assert.equal(noValid.passRate.mcnemarExactPValue, "unknown");
  assert.equal(noValid.excludedPairs.length, 1);
});

test("computePairedStats includes untriggered valid pairs and detects duplicate runs", () => {
  const records = [
    record("u1", "baseline", false, { observed: { triggerCount: 0 } }),
    record("u1", "a33", true, { observed: { triggerCount: 0 } }),
    record("u2", "baseline", true, { observed: { triggerCount: 0 } }),
    record("u2", "a33", true, { observed: { triggerCount: 1 } }),
  ];
  const stats = computePairedStats({
    records,
    baselineGroup: "baseline",
    experimentGroup: "a33",
  });
  assert.equal(stats.validPairs, 2);
  assert.equal(stats.counts.rescued, 1);
  assert.equal(stats.counts.bothPass, 1);

  assert.throws(
    () =>
      computePairedStats({
        records: [...records, record("u1", "a33", false)],
        baselineGroup: "baseline",
        experimentGroup: "a33",
      }),
    /duplicate/i,
  );
});
