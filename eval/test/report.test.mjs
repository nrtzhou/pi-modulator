import test from "node:test";
import assert from "node:assert/strict";
import { buildEvaluationManifest } from "../lib/manifest.mjs";
import { UNKNOWN } from "../lib/metrics.mjs";
import { buildEvaluationReport } from "../lib/report.mjs";

const GROUPS = {
  baseline: { rules: 0, ruleGroups: [] },
  a33: { rules: 33, ruleGroups: ["F", "R"] },
  b79: { rules: 79, ruleGroups: ["F", "R", "E"] },
};

const TASKS = [
  { id: "t1", split: "tuning" },
  { id: "t2", split: "tuning" },
  { id: "t3", split: "holdout" },
  { id: "t4", split: "holdout" },
];

function manifest() {
  return buildEvaluationManifest({
    metadata: {
      provenance: {
        kind: "offline-synthetic-fixture",
        realModelResults: "not-run",
        note: "synthetic known-answer sample",
      },
      permissions: { network: false, paidModels: false, personalSessions: false },
      inference: { provider: "none-offline-scripted", model: "not-run" },
      budget: { maxRequestsPerRun: "unknown" },
      randomOrderSeed: 42,
    },
    tasks: TASKS,
    startingPoints: Object.fromEntries(
      TASKS.map((task, index) => [
        task.id,
        { fixtureDigest: String(index).repeat(64).slice(0, 64), baseCommit: String(index).repeat(40).slice(0, 40) },
      ]),
    ),
    groups: GROUPS,
  });
}

function record(taskId, group, passed, options = {}) {
  const split = TASKS.find((task) => task.id === taskId)?.split ?? "tuning";
  return {
    taskId,
    group,
    split,
    status: options.status ?? "completed",
    reason: options.reason ?? null,
    passed,
    metadata: options.metadata ?? {
      role: "main",
      extensionLoaded: group !== "baseline",
      triggerMode: group === "baseline" ? "not-applicable" : "natural",
    },
    usage: options.usage ?? {},
    observed: options.observed ?? {},
  };
}

function sampleRecords() {
  return [
    record("t1", "baseline", false, {
      usage: { requests: 2, costUsd: 1, latencyMs: "unknown" },
    }),
    record("t1", "a33", true, {
      metadata: { role: "main", extensionLoaded: true, triggerMode: "forced" },
      usage: { requests: 5, costUsd: "unknown", latencyMs: 100 },
      observed: { triggerCount: 1 },
    }),
    record("t2", "baseline", false),
    record("t2", "a33", false, {
      metadata: { role: "main", extensionLoaded: true, triggerMode: "natural" },
      usage: { requests: 4, costUsd: 2, latencyMs: 200 },
      observed: { triggerCount: 0 },
    }),
    record("t2", "b79", true, {
      metadata: { role: "worker", extensionLoaded: true, triggerMode: "natural" },
      observed: { triggerCount: 1 },
    }),
    record("t3", "baseline", true),
    record("t3", "a33", true, {
      usage: { requests: 3, costUsd: 0.5 },
      observed: { triggerCount: 0 },
    }),
    record("t3", "b79", false, {
      metadata: { role: "worker", extensionLoaded: true, triggerMode: "forced" },
      observed: { triggerCount: 1 },
    }),
    record("t4", "baseline", false, { metadata: {} }),
    record("t4", "a33", null, {
      status: "interrupted",
      reason: "request-budget-exhausted",
      metadata: { role: "main", extensionLoaded: true, triggerMode: "forced" },
      usage: { requests: "unknown" },
      observed: { triggerCount: 1 },
    }),
    record("t4", "b79", null, {
      status: "invalid",
      reason: "workspace-missing",
      metadata: { role: "main", extensionLoaded: true, triggerMode: "natural" },
      observed: { triggerCount: "unknown" },
    }),
  ];
}

test("buildEvaluationReport reports paired statistics per experiment, scope and exclusions", () => {
  const report = buildEvaluationReport({
    records: sampleRecords(),
    groups: GROUPS,
    manifest: manifest(),
  });

  assert.equal(report.schemaVersion, 1);
  assert.equal(report.provenance.kind, "offline-synthetic-fixture");
  assert.equal(report.provenance.realModelResults, "not-run");
  assert.deepEqual(report.groupDefinitions, GROUPS);
  assert.deepEqual(Object.keys(report.pairStats), ["all", "holdout", "tuning"]);

  const a33All = report.pairStats.all.a33;
  assert.equal(a33All.validPairs, 3);
  assert.deepEqual(a33All.counts, { rescued: 1, lost: 0, bothPass: 1, bothFail: 1 });
  assert.equal(a33All.pairs.length, 3);
  assert.equal(a33All.excludedPairs.length, 1);
  assert.equal(a33All.excludedPairs[0].taskId, "t4");
  assert.equal(a33All.excludedPairs[0].reason, "experiment-interrupted");
  assert.equal(a33All.excludedPairs[0].experimentReason, "request-budget-exhausted");

  const a33Holdout = report.pairStats.holdout.a33;
  assert.equal(a33Holdout.validPairs, 1);
  assert.deepEqual(a33Holdout.counts, { rescued: 0, lost: 0, bothPass: 1, bothFail: 0 });
  assert.equal(a33Holdout.pairs[0].taskId, "t3");
  assert.equal(a33Holdout.excludedPairs[0].taskId, "t4");

  const a33Tuning = report.pairStats.tuning.a33;
  assert.equal(a33Tuning.validPairs, 2);
  assert.deepEqual(a33Tuning.counts, { rescued: 1, lost: 0, bothPass: 0, bothFail: 1 });

  const b79All = report.pairStats.all.b79;
  assert.equal(b79All.validPairs, 2);
  assert.deepEqual(b79All.counts, { rescued: 1, lost: 1, bothPass: 0, bothFail: 0 });
  assert.deepEqual(
    b79All.excludedPairs.map((pair) => [pair.taskId, pair.reason]),
    [
      ["t1", "missing-experiment-run"],
      ["t4", "experiment-invalid"],
    ],
  );
  assert.equal(b79All.pairs.find((pair) => pair.taskId === "t2").outcome, "rescued");
  assert.equal(b79All.pairs.find((pair) => pair.taskId === "t3").outcome, "lost");
  assert.equal(report.pairStats.holdout.b79.validPairs, 1);
  assert.equal(report.pairStats.holdout.b79.pairs[0].outcome, "lost");
  assert.equal(report.pairStats.tuning.b79.validPairs, 1);
  assert.equal(report.pairStats.tuning.b79.pairs[0].outcome, "rescued");

  const incrementalAll = report.incrementalPairStats.all.b79_vs_a33;
  assert.equal(incrementalAll.validPairs, 2);
  assert.deepEqual(incrementalAll.counts, { rescued: 1, lost: 1, bothPass: 0, bothFail: 0 });
  assert.deepEqual(
    incrementalAll.excludedPairs.map((pair) => [pair.taskId, pair.reason]),
    [
      ["t1", "missing-experiment-run"],
      ["t4", "baseline-interrupted"],
    ],
  );
  assert.equal(report.incrementalPairStats.holdout.b79_vs_a33.validPairs, 1);
  assert.equal(report.incrementalPairStats.holdout.b79_vs_a33.counts.lost, 1);
  assert.equal(report.incrementalPairStats.tuning.b79_vs_a33.validPairs, 1);
  assert.equal(report.incrementalPairStats.tuning.b79_vs_a33.counts.rescued, 1);

  assert.deepEqual(report.excluded.interrupted, [
    { taskId: "t4", group: "a33", reason: "request-budget-exhausted" },
  ]);
  assert.deepEqual(report.excluded.invalid, [
    { taskId: "t4", group: "b79", reason: "workspace-missing" },
  ]);
});

test("buildEvaluationReport separates metrics and strata across trigger mode, role and loaded state", () => {
  const report = buildEvaluationReport({
    records: sampleRecords(),
    groups: GROUPS,
    manifest: manifest(),
  });

  assert.equal(report.metrics.overall.runCount, 11);
  assert.equal(report.metrics.byGroup.a33.runCount, 4);
  assert.equal(report.metrics.byGroup.a33.usage.requests.knownCount, 3);
  assert.equal(report.metrics.byGroup.a33.usage.requests.sum, 12);
  assert.equal(report.metrics.byGroup.a33.usage.requests.mean, 4);
  assert.equal(report.metrics.byGroup.a33.usage.requests.unknownCount, 1);
  assert.equal(report.metrics.byGroup.a33.usage.costUsd.knownCount, 2);
  assert.equal(report.metrics.byGroup.a33.usage.costUsd.sum, 2.5);
  assert.equal(report.metrics.byGroup.a33.usage.latencyMs.mean, 150);
  assert.deepEqual(report.metrics.byGroup.a33.observed.triggeredRuns, {
    knownCount: 4,
    unknownCount: 0,
    triggered: 2,
    notTriggered: 2,
    complete: true,
  });
  assert.equal(report.metrics.byGroup.baseline.usage.costUsd.unknownCount, 3);
  assert.equal(report.metrics.byGroup.baseline.usage.costUsd.sum, 1);

  assert.deepEqual(Object.keys(report.strata), ["triggerMode", "role", "extensionLoaded"]);

  const a33Forced = report.strata.triggerMode.find(
    (row) => row.group === "a33" && row.value === "forced",
  );
  assert.ok(a33Forced);
  assert.equal(a33Forced.runCount, 2);
  assert.equal(a33Forced.completedPassed, 1);
  assert.equal(a33Forced.statusCounts.interrupted, 1);

  const a33Natural = report.strata.triggerMode.find(
    (row) => row.group === "a33" && row.value === "natural",
  );
  assert.ok(a33Natural);
  assert.equal(a33Natural.runCount, 2);
  assert.equal(a33Natural.completedPassed, 1);

  const b79Natural = report.strata.triggerMode.find(
    (row) => row.group === "b79" && row.value === "natural",
  );
  assert.equal(b79Natural.runCount, 2);
  assert.equal(b79Natural.completedPassed, 1);
  assert.equal(b79Natural.statusCounts.invalid, 1);

  const b79Worker = report.strata.role.find((row) => row.group === "b79" && row.value === "worker");
  assert.equal(b79Worker.runCount, 2);
  const a33Main = report.strata.role.find((row) => row.group === "a33" && row.value === "main");
  assert.equal(a33Main.runCount, 4);

  const a33Loaded = report.strata.extensionLoaded.find(
    (row) => row.group === "a33" && row.value === true,
  );
  assert.equal(a33Loaded.runCount, 4);
  const b79Loaded = report.strata.extensionLoaded.find(
    (row) => row.group === "b79" && row.value === true,
  );
  assert.equal(b79Loaded.runCount, 3);
  const baselineUnloaded = report.strata.extensionLoaded.find(
    (row) => row.group === "baseline" && row.value === false,
  );
  assert.equal(baselineUnloaded.runCount, 3);
  const baselineUnknownLoaded = report.strata.extensionLoaded.find(
    (row) => row.group === "baseline" && row.value === UNKNOWN,
  );
  assert.equal(baselineUnknownLoaded.runCount, 1, "missing loaded metadata is unknown, not false");
  const baselineUnknown = report.strata.role.find(
    (row) => row.group === "baseline" && row.value === UNKNOWN,
  );
  assert.equal(baselineUnknown.runCount, 1, "missing role metadata is grouped as unknown, not false");
});

test("buildEvaluationReport rejects records for tasks outside the manifest fixtures", () => {
  assert.throws(
    () =>
      buildEvaluationReport({
        records: [...sampleRecords(), record("t9", "baseline", false, { metadata: {} })],
        groups: GROUPS,
        manifest: manifest(),
      }),
    /unknown task|t9/i,
  );
});
