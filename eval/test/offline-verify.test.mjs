import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadOfflineSample, verifyOfflineSample } from "../lib/offline-verify.mjs";

const cliPath = fileURLToPath(new URL("../cli.mjs", import.meta.url));
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

test("verifyOfflineSample scores fixtures and matches every synthetic known answer", () => {
  const result = verifyOfflineSample();
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.ok(result.assertions > 50, `expected many automatic assertions, got ${result.assertions}`);

  const { report } = result;
  assert.equal(report.provenance.kind, "offline-synthetic-fixture");
  assert.equal(report.provenance.realModelResults, "not-run");
  assert.equal(report.manifest.permissions.paidModels, false);
  assert.equal(report.manifest.permissions.personalSessions, false);
  assert.equal(report.manifest.permissions.productionTelemetry, false);
  assert.deepEqual(report.manifest.holdout, {
    taskIds: ["event-consumer", "resource-release"],
    tuningTaskIds: ["cart-contract", "retry-idempotency", "pricing-rounding"],
  });
  assert.equal(report.manifest.randomOrder.seed, 20261229);
  for (const order of Object.values(report.manifest.randomOrder.orders)) {
    assert.deepEqual([...order].sort(), ["a33", "b79", "baseline"]);
  }
  for (const fixture of report.manifest.startingPoint.fixtures) {
    assert.match(fixture.fixtureDigest, /^[0-9a-f]{64}$/);
    assert.match(fixture.baseCommit, /^[0-9a-f]{40}$/);
  }

  const a33 = report.pairStats.all.a33;
  assert.equal(a33.validPairs, 4);
  assert.deepEqual(a33.counts, { rescued: 1, lost: 1, bothPass: 1, bothFail: 1 });
  assert.deepEqual(
    a33.excludedPairs.map((pair) => [pair.taskId, pair.reason]),
    [["pricing-rounding", "experiment-interrupted"]],
  );
  const untriggeredPair = a33.pairs.find((pair) => pair.taskId === "event-consumer");
  assert.ok(untriggeredPair, "untriggered valid pair must stay in the valid-pair denominator");
  assert.equal(untriggeredPair.outcome, "both-fail");

  const b79 = report.pairStats.all.b79;
  assert.equal(b79.validPairs, 4);
  assert.deepEqual(b79.counts, { rescued: 1, lost: 1, bothPass: 1, bothFail: 1 });
  assert.equal(b79.pairs.find((pair) => pair.taskId === "retry-idempotency").outcome, "both-pass");
  assert.equal(b79.passRate.differenceCi95.status, "known");

  assert.equal(report.pairStats.holdout.a33.passRate.differenceCi95.status, "unknown");
  assert.equal(report.pairStats.holdout.a33.counts.bothFail, 1);
  assert.equal(report.pairStats.holdout.a33.counts.bothPass, 1);
  assert.equal(report.pairStats.holdout.b79.counts.rescued, 1);
  assert.equal(report.pairStats.holdout.b79.counts.lost, 1);

  const incremental = report.incrementalPairStats.all.b79_vs_a33;
  assert.equal(incremental.validPairs, 4);
  assert.deepEqual(incremental.counts, { rescued: 2, lost: 2, bothPass: 0, bothFail: 0 });
  assert.deepEqual(
    incremental.excludedPairs.map((pair) => [pair.taskId, pair.reason]),
    [["pricing-rounding", "baseline-interrupted"]],
  );
  assert.equal(report.incrementalPairStats.holdout.b79_vs_a33.counts.rescued, 1);
  assert.equal(report.incrementalPairStats.holdout.b79_vs_a33.counts.lost, 1);
  assert.equal(report.incrementalPairStats.tuning.b79_vs_a33.counts.rescued, 1);
  assert.equal(report.incrementalPairStats.tuning.b79_vs_a33.counts.lost, 1);

  assert.deepEqual(report.excluded, {
    interrupted: [{ taskId: "pricing-rounding", group: "a33", reason: "request-budget-exhausted" }],
    invalid: [{ taskId: "pricing-rounding", group: "b79", reason: "workspace-missing" }],
  });

  assert.deepEqual(report.metrics.overall.usage.requests, {
    knownCount: 14,
    unknownCount: 1,
    sum: 63,
    mean: 4.5,
    complete: false,
  });
  assert.equal(report.metrics.overall.usage.costUsd.unknownCount, 4);
  assert.deepEqual(report.metrics.overall.observed.triggeredRuns, {
    knownCount: 8,
    unknownCount: 7,
    triggered: 6,
    notTriggered: 2,
    complete: false,
  });

  const b79Worker = report.strata.role.find(
    (row) => row.group === "b79" && row.value === "worker",
  );
  assert.equal(b79Worker.runCount, 2);
  const b79Unloaded = report.strata.extensionLoaded.find(
    (row) => row.group === "b79" && row.value === false,
  );
  assert.equal(b79Unloaded.runCount, 1);
  const a33Natural = report.strata.triggerMode.find(
    (row) => row.group === "a33" && row.value === "natural",
  );
  assert.equal(a33Natural.runCount, 1);
  assert.equal(a33Natural.observed.triggerCount.knownCount, 1);
  assert.equal(a33Natural.observed.triggerCount.sum, 0);
  const a33Forced = report.strata.triggerMode.find(
    (row) => row.group === "a33" && row.value === "forced",
  );
  assert.equal(a33Forced.runCount, 4);
});

test("verifyOfflineSample reports mismatches instead of silently accepting altered answers", () => {
  const sample = structuredClone(loadOfflineSample());
  sample.manifest.provenance.realModelResults = "measured-by-real-model";
  sample.manifest.permissions.paidModels = true;
  sample.knownAnswers.pairStats.all.a33.validPairs = 99;
  sample.knownAnswers.outcomes["cart-contract"].baseline = "pass";

  const result = verifyOfflineSample({ sample });
  assert.equal(result.ok, false);
  assert.ok(result.errors.length >= 4, `expected several errors, got ${result.errors.join("; ")}`);
  const text = result.errors.join("\n");
  assert.match(text, /realModelResults/i);
  assert.match(text, /paidModels/i);
  assert.match(text, /validPairs|99/);
  assert.match(text, /cart-contract/);
});

test("cli verify runs end-to-end and prints parseable JSON, and help is available", () => {
  const help = spawnSync(process.execPath, [cliPath, "help"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /verify/);
  assert.match(help.stdout, /score/);
  assert.match(help.stdout, /workspaces/);

  const verify = spawnSync(process.execPath, [cliPath, "verify"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.equal(verify.status, 0, verify.stderr || verify.stdout);
  const parsed = JSON.parse(verify.stdout);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.report.provenance.realModelResults, "not-run");
  assert.equal(parsed.report.pairStats.all.b79.validPairs, 4);
});
