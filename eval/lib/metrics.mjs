export const UNKNOWN = "unknown";

export const USAGE_METRICS = [
  "requests",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "costUsd",
  "latencyMs",
  "manualCorrections",
  "repeatedFailures",
];

export const OBSERVED_METRICS = [
  "triggerCount",
  "suppressedMissingEvidence",
  "suppressedBudget",
  "duplicateDiagnostics",
  "equivalentHints",
  "unfixedDefects",
];

export function normalizeMetricValue(value) {
  if (value === undefined || value === null || value === UNKNOWN) return UNKNOWN;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid metric value: ${String(value)}`);
  }
  return value;
}

export function summarizeMetric(values) {
  let knownCount = 0;
  let unknownCount = 0;
  let sum = 0;
  for (const value of values) {
    const normalized = normalizeMetricValue(value);
    if (normalized === UNKNOWN) {
      unknownCount += 1;
    } else {
      knownCount += 1;
      sum += normalized;
    }
  }
  return {
    knownCount,
    unknownCount,
    sum: knownCount > 0 ? sum : UNKNOWN,
    mean: knownCount > 0 ? sum / knownCount : UNKNOWN,
    complete: unknownCount === 0,
  };
}

function summarizeStatus(records) {
  const statusCounts = { completed: 0, interrupted: 0, invalid: 0, other: 0 };
  let completedPassed = 0;
  let completedFailed = 0;
  let completedScored = 0;
  for (const record of records) {
    if (record.status === "completed") {
      statusCounts.completed += 1;
      if (record.passed === true) {
        completedPassed += 1;
        completedScored += 1;
      } else if (record.passed === false) {
        completedFailed += 1;
        completedScored += 1;
      }
    } else if (record.status === "interrupted") {
      statusCounts.interrupted += 1;
    } else if (record.status === "invalid") {
      statusCounts.invalid += 1;
    } else {
      statusCounts.other += 1;
    }
  }
  return { statusCounts, completedPassed, completedFailed, completedScored };
}

function summarizeSourceMetrics(records, sourceKey, metricNames) {
  return Object.fromEntries(
    metricNames.map((metric) => [
      metric,
      summarizeMetric(records.map((record) => record[sourceKey]?.[metric])),
    ]),
  );
}

function summarizeTriggeredRuns(records) {
  const triggerValues = records.map((record) =>
    normalizeMetricValue(record.observed?.triggerCount),
  );
  const knownTriggers = triggerValues.filter((value) => value !== UNKNOWN);
  const triggeredCount = knownTriggers.filter((value) => value > 0).length;
  return {
    knownCount: knownTriggers.length,
    unknownCount: triggerValues.length - knownTriggers.length,
    triggered: knownTriggers.length > 0 ? triggeredCount : UNKNOWN,
    notTriggered: knownTriggers.length > 0 ? knownTriggers.length - triggeredCount : UNKNOWN,
    complete: triggerValues.every((value) => value !== UNKNOWN),
  };
}

export function aggregateRecords(records) {
  const status = summarizeStatus(records);
  const observed = summarizeSourceMetrics(records, "observed", OBSERVED_METRICS);
  observed.triggeredRuns = summarizeTriggeredRuns(records);
  return {
    runCount: records.length,
    ...status,
    passRate: status.completedScored > 0 ? status.completedPassed / status.completedScored : UNKNOWN,
    usage: summarizeSourceMetrics(records, "usage", USAGE_METRICS),
    observed,
  };
}

export function valueAtPath(record, keyPath) {
  let current = record;
  for (const segment of keyPath.split(".")) {
    if (current === null || current === undefined) return undefined;
    current = current[segment];
  }
  return current;
}

function stratumValue(raw) {
  if (raw === undefined || raw === null || raw === UNKNOWN) return UNKNOWN;
  if (typeof raw === "string") return raw.trim() === "" ? UNKNOWN : raw;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : UNKNOWN;
  if (typeof raw === "boolean") return raw;
  return UNKNOWN;
}

function valueRank(value) {
  if (value === UNKNOWN) return 3;
  if (typeof value === "boolean") return 0;
  if (typeof value === "number") return 1;
  return 2;
}

function compareStratumValues(a, b) {
  const rankDiff = valueRank(a) - valueRank(b);
  if (rankDiff !== 0) return rankDiff;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function aggregateRecordsBy(records, keyPath) {
  const groups = new Map();
  for (const record of records) {
    const value = stratumValue(valueAtPath(record, keyPath));
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(record);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => compareStratumValues(a, b))
    .map(([value, groupRecords]) => ({
      value,
      ...aggregateRecords(groupRecords),
    }));
}
