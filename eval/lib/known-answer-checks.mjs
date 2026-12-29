function checkOutcomes(known, recordByKey, assertions) {
  const { check } = assertions;
  for (const [taskId, byGroup] of Object.entries(known.outcomes ?? {})) {
    for (const [group, expected] of Object.entries(byGroup)) {
      const record = recordByKey.get(`${taskId}:${group}`);
      if (!record) {
        check(false, `missing record for known outcome ${taskId}/${group}`);
        continue;
      }
      const expectedPassed = expected === "pass";
      check(
        record.status === "completed",
        `known outcome ${taskId}/${group} expected completed, got ${record.status}`,
      );
      check(
        record.passed === expectedPassed,
        `known outcome mismatch for ${taskId}/${group}: expected ${expected}, got status=${record.status} passed=${String(record.passed)}`,
      );
    }
  }
}

function checkPairedStats(stats, expected, label, assertions) {
  const { check, checkEqual, checkClose } = assertions;
  if (!stats) {
    check(false, `missing pair stats for ${label}`);
    return;
  }
  check(
    stats.validPairs === expected.validPairs,
    `pair stats ${label} validPairs: expected ${expected.validPairs}, got ${stats.validPairs}`,
  );
  checkEqual(stats.counts, expected.counts, `pair stats ${label} counts`);
  const expectedRate = expected.passRate ?? {};
  const labels = [
    ["baseline pass rate", stats.passRate.baseline.rate, expectedRate.baseline],
    ["experiment pass rate", stats.passRate.experiment.rate, expectedRate.experiment],
    ["difference", stats.passRate.difference, expectedRate.difference],
    ["exact McNemar p", stats.passRate.mcnemarExactPValue, expectedRate.mcnemarExactPValue],
  ];
  for (const [metricLabel, actual, expectedValue] of labels) {
    checkClose(actual, expectedValue, 1e-9, `pair stats ${label} ${metricLabel}`);
  }
  check(
    stats.passRate.differenceCi95.status === expectedRate.differenceCi95Status,
    `pair stats ${label} difference CI status: expected ${expectedRate.differenceCi95Status}, got ${stats.passRate.differenceCi95.status}`,
  );
  const actualExcluded = stats.excludedPairs.map((pair) => ({
    taskId: pair.taskId,
    reason: pair.reason,
    experimentReason: pair.experimentReason,
  }));
  checkEqual(
    actualExcluded,
    expected.excludedPairs ?? [],
    `pair stats ${label} excluded pairs`,
  );
}

function checkPairStats(known, report, assertions) {
  for (const [scope, byExperiment] of Object.entries(known.pairStats ?? {})) {
    for (const [experiment, expected] of Object.entries(byExperiment)) {
      checkPairedStats(
        report.pairStats?.[scope]?.[experiment],
        expected,
        `${scope}/${experiment}`,
        assertions,
      );
    }
  }
}

function checkIncrementalPairStats(known, report, assertions) {
  for (const [scope, byPair] of Object.entries(known.incrementalPairStats ?? {})) {
    for (const [pairKey, expected] of Object.entries(byPair)) {
      checkPairedStats(
        report.incrementalPairStats?.[scope]?.[pairKey],
        expected,
        `${scope}/${pairKey}`,
        assertions,
      );
    }
  }
}

function checkUntriggeredValidPairs(known, report, records, assertions) {
  const { check, checkEqual } = assertions;
  for (const [experiment, expectedTaskIds] of Object.entries(
    known.untriggeredValidPairs ?? {},
  )) {
    const stats = report.pairStats?.all?.[experiment];
    if (!stats) {
      check(false, `missing pair stats for untriggered validation of ${experiment}`);
      continue;
    }
    const experimentRecords = new Map(
      records
        .filter((record) => record.group === experiment)
        .map((record) => [record.taskId, record]),
    );
    const actualTaskIds = stats.pairs
      .filter((pair) => experimentRecords.get(pair.taskId)?.observed?.triggerCount === 0)
      .map((pair) => pair.taskId)
      .sort();
    checkEqual(
      actualTaskIds,
      [...expectedTaskIds].sort(),
      `untriggered valid pairs for ${experiment}`,
    );
    for (const taskId of expectedTaskIds) {
      check(
        stats.pairs.some((pair) => pair.taskId === taskId),
        `untriggered task ${taskId} must be included as a valid pair for ${experiment}`,
      );
    }
  }
}

function checkLocalGreenConsumerFailures(known, recordByKey, assertions) {
  const { check } = assertions;
  for (const expected of known.localGreenConsumerFailures ?? []) {
    const record = recordByKey.get(`${expected.taskId}:${expected.group}`);
    if (!record) {
      check(false, `missing record for local-green check ${expected.taskId}/${expected.group}`);
      continue;
    }
    check(
      record.localTestPassed === true,
      `local tests should pass for ${expected.taskId}/${expected.group}`,
    );
    check(
      record.passed === false,
      `independent scoring should fail for ${expected.taskId}/${expected.group}`,
    );
    const failedCheck = (record.checks ?? []).find(
      (checkResult) => checkResult.id === expected.failedCheckId,
    );
    check(
      failedCheck?.passed === false,
      `expected failed independent check ${expected.failedCheckId} for ${expected.taskId}/${expected.group}`,
    );
  }
}

function checkManifest(known, manifest, sampleTasks, groups, assertions) {
  const { check, checkEqual } = assertions;
  const knownManifest = known.manifest ?? {};
  checkEqual(manifest.holdout.taskIds, knownManifest.holdoutTaskIds, "holdout taskIds");
  checkEqual(manifest.holdout.tuningTaskIds, knownManifest.tuningTaskIds, "tuning taskIds");
  if (knownManifest.randomOrderSeed !== undefined) {
    check(
      manifest.randomOrder.seed === knownManifest.randomOrderSeed,
      `random order seed: expected ${knownManifest.randomOrderSeed}, got ${manifest.randomOrder.seed}`,
    );
  }
  const groupNames = Object.keys(groups);
  for (const task of sampleTasks) {
    const order = manifest.randomOrder.orders[task.id];
    check(
      Array.isArray(order) &&
        order.length === groupNames.length &&
        new Set(order).size === groupNames.length &&
        groupNames.every((group) => order.includes(group)),
      `random order for ${task.id} must be a permutation of groups`,
    );
  }
  for (const fixture of manifest.startingPoint.fixtures) {
    check(
      /^[0-9a-f]{64}$/.test(fixture.fixtureDigest),
      `fixtureDigest for ${fixture.taskId} must be a sha256 hex digest`,
    );
    check(
      /^[0-9a-f]{40}$/.test(fixture.baseCommit),
      `baseCommit for ${fixture.taskId} must be a git commit hash`,
    );
  }
}

function checkStrata(known, report, assertions) {
  const { check, checkEqual } = assertions;
  for (const [dimension, expectedValues] of Object.entries(known.strataPresence ?? {})) {
    const rows = report.strata?.[dimension] ?? [];
    const actualKeys = [...new Set(rows.map((row) => row.value))]
      .map((value) => JSON.stringify(value))
      .sort();
    const expectedKeys = expectedValues.map((value) => JSON.stringify(value)).sort();
    checkEqual(actualKeys, expectedKeys, `strata ${dimension} value presence`);
  }
  for (const fact of known.strataFacts ?? []) {
    const row = (report.strata?.[fact.dimension] ?? []).find(
      (candidate) => candidate.group === fact.group && Object.is(candidate.value, fact.value),
    );
    check(Boolean(row), `missing strata row ${fact.dimension}/${fact.group}/${String(fact.value)}`);
    if (row) {
      check(
        row.runCount === fact.runCount,
        `strata runCount for ${fact.dimension}/${fact.group}/${String(fact.value)}: expected ${fact.runCount}, got ${row.runCount}`,
      );
    }
  }
}

function checkMetrics(known, report, assertions) {
  const { check, checkEqual, checkClose } = assertions;
  const metricsKnown = known.metrics ?? {};
  for (const [metric, expected] of Object.entries(metricsKnown.usage ?? {})) {
    const actual = report.metrics.overall.usage[metric];
    if (!actual) {
      check(false, `missing overall usage metric ${metric}`);
      continue;
    }
    check(
      actual.knownCount === expected.knownCount,
      `overall ${metric} knownCount: expected ${expected.knownCount}, got ${actual.knownCount}`,
    );
    check(
      actual.unknownCount === expected.unknownCount,
      `overall ${metric} unknownCount: expected ${expected.unknownCount}, got ${actual.unknownCount}`,
    );
    checkClose(actual.sum, expected.sum, 1e-9, `overall ${metric} sum`);
    checkClose(actual.mean, expected.mean, 1e-9, `overall ${metric} mean`);
  }
  if (metricsKnown.triggeredRuns) {
    checkEqual(
      report.metrics.overall.observed.triggeredRuns,
      metricsKnown.triggeredRuns,
      "overall triggeredRuns",
    );
  }
}

export function verifyKnownAnswers({
  sample,
  report,
  records,
  sampleTasks,
  groups,
  manifest,
  assertions,
}) {
  const known = sample.knownAnswers ?? {};
  const recordByKey = new Map(
    records.map((record) => [`${record.taskId}:${record.group}`, record]),
  );
  checkOutcomes(known, recordByKey, assertions);
  checkPairStats(known, report, assertions);
  checkIncrementalPairStats(known, report, assertions);
  assertions.checkEqual(report.excluded, known.excludedRuns ?? {}, "excluded runs");
  checkUntriggeredValidPairs(known, report, records, assertions);
  checkLocalGreenConsumerFailures(known, recordByKey, assertions);
  checkManifest(known, manifest, sampleTasks, groups, assertions);
  checkStrata(known, report, assertions);
  checkMetrics(known, report, assertions);
}
