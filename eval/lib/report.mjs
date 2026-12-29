import { UNKNOWN, aggregateRecords, aggregateRecordsBy } from "./metrics.mjs";
import { computePairedStats } from "./pair-stats.mjs";

const BASELINE_GROUP = "baseline";

const STRATA_DIMENSIONS = {
  triggerMode: "metadata.triggerMode",
  role: "metadata.role",
  extensionLoaded: "metadata.extensionLoaded",
};

function validateReportInputs({ records, groups, manifest }) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("manifest is required");
  }
  if (!groups || typeof groups !== "object" || Object.keys(groups).length === 0) {
    throw new Error("groups must be a non-empty group definition object");
  }
  if (!Array.isArray(records)) {
    throw new Error("records must be an array");
  }
  const groupSet = new Set(Object.keys(groups));
  if (!groupSet.has(BASELINE_GROUP)) {
    throw new Error("group definitions must include the baseline group");
  }
  const taskSet = new Set(manifest.startingPoint.fixtures.map((fixture) => fixture.taskId));
  for (const record of records) {
    if (!taskSet.has(record.taskId)) {
      throw new Error(`Unknown task ${record.taskId} not present in manifest fixtures`);
    }
    if (!groupSet.has(record.group)) {
      throw new Error(`Unknown group ${record.group} not present in group definitions`);
    }
  }
}

function buildScopes(records, manifest) {
  const allTaskIds = manifest.startingPoint.fixtures.map((fixture) => fixture.taskId);
  const holdoutSet = new Set(manifest.holdout.taskIds);
  const tuningSet = new Set(manifest.holdout.tuningTaskIds);
  return {
    all: { records, taskIds: allTaskIds },
    holdout: {
      records: records.filter((record) => holdoutSet.has(record.taskId)),
      taskIds: manifest.holdout.taskIds,
    },
    tuning: {
      records: records.filter((record) => tuningSet.has(record.taskId)),
      taskIds: manifest.holdout.tuningTaskIds,
    },
  };
}

function buildPairStats({ records, experimentGroups, manifest }) {
  const scopes = buildScopes(records, manifest);
  const pairStats = {};
  for (const [scope, scoped] of Object.entries(scopes)) {
    pairStats[scope] = Object.fromEntries(
      experimentGroups.map((experimentGroup) => [
        experimentGroup,
        computePairedStats({
          records: scoped.records,
          baselineGroup: BASELINE_GROUP,
          experimentGroup,
          taskIds: scoped.taskIds,
          scope,
        }),
      ]),
    );
  }
  return pairStats;
}

function orderedExperimentGroups(experimentGroups, groups) {
  return [...experimentGroups].sort((left, right) => {
    const leftRules = groups[left]?.rules;
    const rightRules = groups[right]?.rules;
    if (typeof leftRules === "number" && typeof rightRules === "number" && leftRules !== rightRules) {
      return leftRules - rightRules;
    }
    return left.localeCompare(right);
  });
}

function buildIncrementalPairStats({ records, experimentGroups, groups, manifest }) {
  const ordered = orderedExperimentGroups(experimentGroups, groups);
  if (ordered.length < 2) return {};
  const scopes = buildScopes(records, manifest);
  const incrementalPairStats = {};
  for (const [scope, scoped] of Object.entries(scopes)) {
    incrementalPairStats[scope] = {};
    for (let index = 0; index < ordered.length - 1; index += 1) {
      const baselineGroup = ordered[index];
      const experimentGroup = ordered[index + 1];
      incrementalPairStats[scope][`${experimentGroup}_vs_${baselineGroup}`] = computePairedStats({
        records: scoped.records,
        baselineGroup,
        experimentGroup,
        taskIds: scoped.taskIds,
        scope,
      });
    }
  }
  return incrementalPairStats;
}

function buildMetrics(records, groupNames) {
  return {
    overall: aggregateRecords(records),
    byGroup: Object.fromEntries(
      groupNames.map((group) => [
        group,
        aggregateRecords(records.filter((record) => record.group === group)),
      ]),
    ),
  };
}

function buildStrata(records, groupNames) {
  const strata = {};
  for (const [dimension, keyPath] of Object.entries(STRATA_DIMENSIONS)) {
    const rows = [];
    for (const group of groupNames) {
      const groupRecords = records.filter((record) => record.group === group);
      for (const row of aggregateRecordsBy(groupRecords, keyPath)) {
        rows.push({ group, ...row });
      }
    }
    strata[dimension] = rows;
  }
  return strata;
}

function excludedEntries(records, status) {
  return records
    .filter((record) => record.status === status)
    .map((record) => ({
      taskId: record.taskId,
      group: record.group,
      reason: record.reason ?? UNKNOWN,
    }))
    .sort((a, b) => a.taskId.localeCompare(b.taskId) || a.group.localeCompare(b.group));
}

export function buildEvaluationReport({ records, groups, manifest }) {
  validateReportInputs({ records, groups, manifest });
  const groupNames = Object.keys(groups);
  const experimentGroups = groupNames.filter((group) => group !== BASELINE_GROUP);
  return {
    schemaVersion: 1,
    provenance: manifest.provenance,
    groupDefinitions: groups,
    manifest,
    pairStats: buildPairStats({ records, experimentGroups, manifest }),
    incrementalPairStats: buildIncrementalPairStats({ records, experimentGroups, groups, manifest }),
    metrics: buildMetrics(records, groupNames),
    strata: buildStrata(records, groupNames),
    excluded: {
      interrupted: excludedEntries(records, "interrupted"),
      invalid: excludedEntries(records, "invalid"),
    },
  };
}
