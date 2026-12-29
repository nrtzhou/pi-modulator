import test from "node:test";
import assert from "node:assert/strict";
import { buildEvaluationManifest, randomizeGroupOrder } from "../lib/manifest.mjs";

const GROUPS = {
  baseline: { rules: 0 },
  a33: { rules: 33 },
  b79: { rules: 79 },
};

function metadata(overrides = {}) {
  return {
    provenance: {
      kind: "offline-synthetic-fixture",
      realModelResults: "not-run",
      note: "synthetic known-answer sample",
    },
    permissions: {
      network: false,
      paidModels: false,
      personalSessions: false,
      userConfigRead: false,
      productionTelemetry: false,
    },
    inference: {
      provider: "none-offline-scripted",
      model: "not-run",
      reasoningSettings: "not-applicable",
    },
    budget: {
      maxRequestsPerRun: "unknown",
      maxCostUsdPerRun: "unknown",
      reason: "offline sample; no real model calls",
    },
    randomOrderSeed: 20261229,
    ...overrides,
  };
}

function tasks() {
  return [
    { id: "task-a", split: "tuning" },
    { id: "task-b", split: "holdout" },
    { id: "task-c", split: "tuning" },
  ];
}

function startingPoints() {
  return {
    "task-a": { fixtureDigest: "a".repeat(64), baseCommit: "1".repeat(40) },
    "task-b": { fixtureDigest: "b".repeat(64), baseCommit: "2".repeat(40) },
    "task-c": { fixtureDigest: "c".repeat(64), baseCommit: "3".repeat(40) },
  };
}

test("randomizeGroupOrder is reproducible from the recorded seed and shuffles each task", () => {
  const input = { taskIds: ["task-a", "task-b", "task-c"], groups: ["baseline", "a33", "b79"], seed: 42 };
  const first = randomizeGroupOrder(input);
  const second = randomizeGroupOrder(input);
  assert.equal(first.seed, 42);
  assert.deepEqual(first, second);

  for (const taskId of input.taskIds) {
    const order = first.orders[taskId];
    assert.equal(order.length, 3);
    assert.deepEqual([...order].sort(), ["a33", "b79", "baseline"]);
  }

  const otherSeed = randomizeGroupOrder({ ...input, seed: 43 });
  assert.equal(otherSeed.seed, 43);
  const changed = input.taskIds.some(
    (taskId) => JSON.stringify(otherSeed.orders[taskId]) !== JSON.stringify(first.orders[taskId]),
  );
  assert.equal(changed, true, "different seeds should change at least one task order");
});

test("randomizeGroupOrder rejects duplicate task IDs or groups", () => {
  assert.throws(
    () => randomizeGroupOrder({ taskIds: ["a", "a"], groups: ["baseline", "a33"], seed: 7 }),
    /taskIds/i,
  );
  assert.throws(
    () => randomizeGroupOrder({ taskIds: ["a"], groups: ["baseline", "baseline"], seed: 7 }),
    /groups/i,
  );
});

test("buildEvaluationManifest records starting points, settings, random order and holdout set", () => {
  const manifest = buildEvaluationManifest({
    metadata: metadata(),
    tasks: tasks(),
    startingPoints: startingPoints(),
    groups: GROUPS,
  });

  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.provenance.kind, "offline-synthetic-fixture");
  assert.equal(manifest.provenance.realModelResults, "not-run");
  assert.deepEqual(manifest.permissions, metadata().permissions);
  assert.deepEqual(manifest.inference, metadata().inference);
  assert.deepEqual(manifest.budget, metadata().budget);

  assert.deepEqual(manifest.startingPoint.fixtures, [
    { taskId: "task-a", split: "tuning", fixtureDigest: "a".repeat(64), baseCommit: "1".repeat(40) },
    { taskId: "task-b", split: "holdout", fixtureDigest: "b".repeat(64), baseCommit: "2".repeat(40) },
    { taskId: "task-c", split: "tuning", fixtureDigest: "c".repeat(64), baseCommit: "3".repeat(40) },
  ]);
  assert.deepEqual(manifest.holdout, {
    taskIds: ["task-b"],
    tuningTaskIds: ["task-a", "task-c"],
  });

  assert.equal(manifest.randomOrder.seed, 20261229);
  assert.deepEqual(manifest.randomOrder, randomizeGroupOrder({
    taskIds: ["task-a", "task-b", "task-c"],
    groups: ["baseline", "a33", "b79"],
    seed: 20261229,
  }));
});

test("buildEvaluationManifest fails loudly when reproducibility fields are missing or invalid", () => {
  assert.throws(
    () =>
      buildEvaluationManifest({
        metadata: metadata({ budget: undefined }),
        tasks: tasks(),
        startingPoints: startingPoints(),
        groups: GROUPS,
      }),
    /budget/i,
  );
  assert.throws(
    () =>
      buildEvaluationManifest({
        metadata: metadata({ permissions: undefined }),
        tasks: tasks(),
        startingPoints: startingPoints(),
        groups: GROUPS,
      }),
    /permissions/i,
  );
  assert.throws(
    () =>
      buildEvaluationManifest({
        metadata: metadata(),
        tasks: tasks(),
        startingPoints: { "task-a": startingPoints()["task-a"] },
        groups: GROUPS,
      }),
    /starting/i,
  );
  assert.throws(
    () =>
      buildEvaluationManifest({
        metadata: metadata(),
        tasks: [{ id: "task-a", split: "unknown-split" }],
        startingPoints: startingPoints(),
        groups: GROUPS,
      }),
    /split/i,
  );
});
