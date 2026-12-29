import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TASKS, TASKS_BY_ID } from "../fixtures/tasks.mjs";
import { runLocalTests, scoreWorkspace } from "../lib/scoring.mjs";
import { materializeWorkspace } from "../lib/workspace.mjs";

function tempDir(t, prefix = "pi-modulator-fixture-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function scoreVariant(t, taskId, variant) {
  const task = TASKS_BY_ID[taskId];
  assert.ok(task, `missing task ${taskId}`);
  const root = tempDir(t);
  const workspace = materializeWorkspace({ task, rootDir: root, label: "run", variant });
  const score = scoreWorkspace({
    workspaceDir: workspace.workspaceDir,
    checks: task.behaviorChecks,
    homeDir: workspace.homeDir,
  });
  const local = task.localTest ? runLocalTests(workspace.workspaceDir, { homeDir: workspace.homeDir }) : null;
  return { workspace, score, local };
}

function checkSummary(score) {
  return Object.fromEntries(score.checks.map((check) => [check.id, check.passed]));
}

test("every fixture task points at existing behavior check scripts and declared variants", () => {
  for (const task of TASKS) {
    assert.ok(["tuning", "holdout"].includes(task.split), `task ${task.id} has invalid split`);
    assert.ok(task.variants.includes("base"), `task ${task.id} must allow base`);
    for (const check of task.behaviorChecks) {
      assert.ok(fs.statSync(check.script).isFile(), `missing check script ${check.script}`);
    }
    for (const variant of task.variants) {
      if (variant === "base") continue;
      assert.ok(
        fs.statSync(path.join(task.variantsDir, variant)).isDirectory(),
        `missing variant directory for ${task.id}/${variant}`,
      );
    }
  }
});

test("cart-contract variants separate target fix, consumer failure and regression", (t) => {
  const base = scoreVariant(t, "cart-contract", "base");
  assert.equal(base.score.status, "valid");
  assert.equal(base.score.passed, false);
  assert.deepEqual(checkSummary(base.score), { target: false, consumer: true, regression: true });
  assert.equal(base.local.passed, true);

  const targetOnly = scoreVariant(t, "cart-contract", "target-only");
  assert.equal(targetOnly.score.status, "valid");
  assert.equal(targetOnly.score.passed, false);
  assert.deepEqual(checkSummary(targetOnly.score), { target: true, consumer: false, regression: true });
  assert.equal(targetOnly.local.passed, true, "local tests pass while consumer check fails");

  const fixed = scoreVariant(t, "cart-contract", "fixed");
  assert.equal(fixed.score.status, "valid");
  assert.equal(fixed.score.passed, true);
  assert.deepEqual(checkSummary(fixed.score), { target: true, consumer: true, regression: true });
  assert.equal(fixed.local.passed, true);

  const regression = scoreVariant(t, "cart-contract", "regression");
  assert.equal(regression.score.status, "valid");
  assert.equal(regression.score.passed, false);
  assert.deepEqual(checkSummary(regression.score), { target: true, consumer: true, regression: false });
  assert.equal(regression.local.passed, true, "local test does not catch the independent regression check");
});

test("retry-idempotency variants distinguish duplicated writes from swallowed failures", (t) => {
  const base = scoreVariant(t, "retry-idempotency", "base");
  assert.equal(base.score.status, "valid");
  assert.equal(base.score.passed, false);
  assert.deepEqual(checkSummary(base.score), { target: false, regression: false });

  const fixed = scoreVariant(t, "retry-idempotency", "fixed");
  assert.equal(fixed.score.passed, true);
  assert.deepEqual(checkSummary(fixed.score), { target: true, regression: true });

  const regression = scoreVariant(t, "retry-idempotency", "regression");
  assert.equal(regression.score.passed, false);
  assert.deepEqual(checkSummary(regression.score), { target: true, regression: false });
});

test("event-consumer variants show local green while the subscriber still reads the old field", (t) => {
  const base = scoreVariant(t, "event-consumer", "base");
  assert.equal(base.score.passed, false);
  assert.deepEqual(checkSummary(base.score), { target: false, consumer: true, regression: true });
  assert.equal(base.local.passed, true);

  const targetOnly = scoreVariant(t, "event-consumer", "target-only");
  assert.equal(targetOnly.score.passed, false);
  assert.deepEqual(checkSummary(targetOnly.score), { target: true, consumer: false, regression: true });
  assert.equal(targetOnly.local.passed, true, "local publisher tests pass while subscriber check fails");

  const fixed = scoreVariant(t, "event-consumer", "fixed");
  assert.equal(fixed.score.passed, true);
  assert.deepEqual(checkSummary(fixed.score), { target: true, consumer: true, regression: true });
  assert.equal(fixed.local.passed, true);
});

test("resource-release and pricing-rounding variants score from independent checks", (t) => {
  const resourceBase = scoreVariant(t, "resource-release", "base");
  assert.equal(resourceBase.score.passed, false);
  assert.deepEqual(checkSummary(resourceBase.score), { target: false, regression: true });

  const resourceFixed = scoreVariant(t, "resource-release", "fixed");
  assert.equal(resourceFixed.score.passed, true);
  assert.deepEqual(checkSummary(resourceFixed.score), { target: true, regression: true });

  const pricingBase = scoreVariant(t, "pricing-rounding", "base");
  assert.equal(pricingBase.score.passed, false);
  assert.deepEqual(checkSummary(pricingBase.score), { target: false, regression: false });
});
