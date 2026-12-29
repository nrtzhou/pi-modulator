import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TASKS } from "../fixtures/tasks.mjs";
import { createAssertions } from "./assertions.mjs";
import { verifyKnownAnswers } from "./known-answer-checks.mjs";
import { buildEvaluationManifest } from "./manifest.mjs";
import { buildEvaluationReport } from "./report.mjs";
import { runLocalTests, scoreWorkspace } from "./scoring.mjs";
import { createIsolatedWorkspaces } from "./workspace.mjs";

const SAMPLE_URL = new URL("../samples/known-answer.json", import.meta.url);
const POLICY_FLAGS = [
  "network",
  "paidModels",
  "personalSessions",
  "productionTelemetry",
  "userConfigRead",
];

export function loadOfflineSample() {
  return JSON.parse(fs.readFileSync(SAMPLE_URL, "utf8"));
}

function validatePolicy(sample, assertions) {
  const { check } = assertions;
  check(sample.schemaVersion === 1, "sample.schemaVersion must be 1");
  const metadata = sample.manifest ?? {};
  const provenance = metadata.provenance ?? {};
  check(
    provenance.kind === "offline-synthetic-fixture",
    `manifest.provenance.kind must be offline-synthetic-fixture, got ${JSON.stringify(provenance.kind)}`,
  );
  check(
    provenance.realModelResults === "not-run",
    `manifest.provenance.realModelResults must be "not-run" for offline samples, got ${JSON.stringify(provenance.realModelResults)}`,
  );
  const permissions = metadata.permissions ?? {};
  for (const flag of POLICY_FLAGS) {
    check(
      permissions[flag] === false,
      `manifest.permissions.${flag} must be false for offline samples, got ${JSON.stringify(permissions[flag])}`,
    );
  }
  check(
    metadata.inference !== null && typeof metadata.inference === "object",
    "manifest.inference is required",
  );
  check(
    metadata.budget !== null && typeof metadata.budget === "object",
    "manifest.budget is required",
  );
  check(
    Number.isInteger(metadata.randomOrderSeed),
    "manifest.randomOrderSeed must be an integer",
  );
}

function validateTasks(sample, tasks, assertions) {
  const { check, checkEqual } = assertions;
  const fixtureById = new Map(tasks.map((task) => [task.id, task]));
  const sampleTasks = Array.isArray(sample.tasks) ? sample.tasks : [];
  check(sampleTasks.length > 0, "sample.tasks must be a non-empty array");
  checkEqual(
    sampleTasks.map((task) => task.id).sort(),
    [...fixtureById.keys()].sort(),
    "sample.tasks must match the available fixture tasks",
  );
  for (const task of sampleTasks) {
    const fixture = fixtureById.get(task.id);
    if (fixture) {
      check(
        task.split === fixture.split,
        `task ${task.id} split mismatch: expected ${fixture.split}, got ${String(task.split)}`,
      );
    }
  }
  return { fixtureById, sampleTasks };
}

function validateGroups(sample, assertions) {
  const groups = sample.groups ?? {};
  for (const group of ["baseline", "a33", "b79"]) {
    assertions.check(Object.hasOwn(groups, group), `groups must define ${group}`);
  }
  return groups;
}

function baseRecordFor(run, task) {
  return {
    taskId: run.taskId,
    group: run.group,
    split: task.split,
    status: run.status,
    reason: run.reason ?? null,
    passed: null,
    metadata: run.metadata ?? {},
    usage: run.usage ?? {},
    observed: run.observed ?? {},
    localTestPassed: null,
    checks: null,
  };
}

function scoreCompletedRun(record, { fixture, workspace }) {
  const score = scoreWorkspace({
    workspaceDir: workspace.workspaceDir,
    checks: fixture.behaviorChecks,
    timeoutMs: 15000,
    homeDir: workspace.homeDir,
  });
  if (fixture.localTest) {
    record.localTestPassed = runLocalTests(workspace.workspaceDir, {
      timeoutMs: 15000,
      homeDir: workspace.homeDir,
    }).passed;
  }
  if (score.status !== "valid") {
    record.status = "invalid";
    record.reason = score.reason;
    return;
  }
  record.passed = score.passed;
  record.checks = score.checks.map((checkResult) => ({
    id: checkResult.id,
    role: checkResult.role,
    passed: checkResult.passed,
    exitCode: checkResult.exitCode,
  }));
}

function materializeTaskWorkspaces({ task, fixture, taskRuns, tempRoot, startingPoints, assertions }) {
  const scorableRuns = taskRuns.filter(
    (run) => run.status === "completed" && fixture.variants.includes(run.variant),
  );
  const labels = [...new Set(scorableRuns.map((run) => run.group))];
  const variants = {};
  for (const run of scorableRuns) {
    if (!(run.group in variants)) variants[run.group] = run.variant;
  }
  if (labels.length === 0) return {};
  try {
    const workspaces = createIsolatedWorkspaces({
      task: fixture,
      rootDir: path.join(tempRoot, task.id),
      labels,
      variants,
    });
    const first = workspaces[labels[0]];
    startingPoints[task.id] = {
      fixtureDigest: first.fixtureDigest,
      baseCommit: first.startingCommit,
    };
    for (const label of labels) {
      assertions.check(
        workspaces[label].fixtureDigest === first.fixtureDigest &&
          workspaces[label].startingCommit === first.startingCommit,
        `task ${task.id} workspaces must share one starting point`,
      );
    }
    return workspaces;
  } catch (error) {
    assertions.check(false, `workspace materialization failed for ${task.id}: ${error.message}`);
    return {};
  }
}

function collectTaskRecords({ task, fixture, taskRuns, tempRoot, startingPoints, assertions }) {
  const seenRunKeys = new Set();
  for (const run of taskRuns) {
    const key = `${run.taskId}:${run.group}`;
    assertions.check(!seenRunKeys.has(key), `duplicate run record for ${key}`);
    seenRunKeys.add(key);
    if (run.status === "completed") {
      assertions.check(
        fixture.variants.includes(run.variant),
        `task ${task.id} run ${run.group} uses unknown variant ${JSON.stringify(run.variant)}`,
      );
    }
  }
  const workspaces = materializeTaskWorkspaces({
    task,
    fixture,
    taskRuns,
    tempRoot,
    startingPoints,
    assertions,
  });
  return taskRuns.map((run) => {
    const record = baseRecordFor(run, task);
    if (run.status !== "completed") return record;
    const workspace = workspaces[run.group];
    if (!workspace) {
      record.status = "invalid";
      record.reason = "workspace-materialization-failed";
      return record;
    }
    scoreCompletedRun(record, { fixture, workspace });
    return record;
  });
}

function collectRecords({ sample, fixtureById, sampleTasks, groups, tempRoot, assertions }) {
  const runs = Array.isArray(sample.runs) ? sample.runs : [];
  assertions.check(Array.isArray(sample.runs), "sample.runs must be an array");
  const runsByTask = new Map();
  for (const run of runs) {
    assertions.check(fixtureById.has(run.taskId), `run references unknown task ${run.taskId}`);
    assertions.check(Object.hasOwn(groups, run.group), `run references unknown group ${run.group}`);
    if (!runsByTask.has(run.taskId)) runsByTask.set(run.taskId, []);
    runsByTask.get(run.taskId).push(run);
  }
  const records = [];
  const startingPoints = {};
  for (const task of sampleTasks) {
    const fixture = fixtureById.get(task.id);
    if (!fixture) continue;
    records.push(
      ...collectTaskRecords({
        task,
        fixture,
        taskRuns: runsByTask.get(task.id) ?? [],
        tempRoot,
        startingPoints,
        assertions,
      }),
    );
  }
  return { records, startingPoints };
}

function buildReportOrFailure({ sample, sampleTasks, groups, startingPoints, records, assertions }) {
  try {
    const manifest = buildEvaluationManifest({
      metadata: sample.manifest ?? {},
      tasks: sampleTasks.map((task) => ({ id: task.id, split: task.split })),
      startingPoints,
      groups,
    });
    return { manifest, report: buildEvaluationReport({ records, groups, manifest }) };
  } catch (error) {
    assertions.check(false, `report building failed: ${error.message}`);
    return { manifest: null, report: null };
  }
}

export function verifyOfflineSample({ sample = loadOfflineSample(), tasks = TASKS, workRoot } = {}) {
  const assertions = createAssertions();
  validatePolicy(sample, assertions);
  const { fixtureById, sampleTasks } = validateTasks(sample, tasks, assertions);
  const groups = validateGroups(sample, assertions);

  const tempRoot = workRoot
    ? path.resolve(workRoot)
    : fs.mkdtempSync(path.join(os.tmpdir(), "pi-modulator-eval-offline-"));
  if (workRoot) fs.mkdirSync(tempRoot, { recursive: true });

  try {
    const { records, startingPoints } = collectRecords({
      sample,
      fixtureById,
      sampleTasks,
      groups,
      tempRoot,
      assertions,
    });
    const { manifest, report } = buildReportOrFailure({
      sample,
      sampleTasks,
      groups,
      startingPoints,
      records,
      assertions,
    });
    if (!report) {
      return {
        ok: false,
        assertions: assertions.count,
        errors: assertions.errors,
        report: null,
      };
    }

    verifyKnownAnswers({
      sample,
      report,
      records,
      sampleTasks,
      groups,
      manifest,
      assertions,
    });

    return {
      ok: assertions.errors.length === 0,
      assertions: assertions.count,
      errors: assertions.errors,
      report,
    };
  } finally {
    if (!workRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}
