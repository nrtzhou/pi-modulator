import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cliPath = fileURLToPath(new URL("../cli.mjs", import.meta.url));
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-modulator-cli-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function runCli(args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
  });
}

test("cli workspaces creates isolated starts and cli score grades each workspace independently", (t) => {
  const root = tempDir(t);
  const outDir = path.join(root, "workspaces");
  const created = runCli([
    "workspaces",
    "--task",
    "cart-contract",
    "--out",
    outDir,
    "--labels",
    "control,task",
    "--variants",
    "control=base,task=fixed",
  ]);
  assert.equal(created.status, 0, created.stderr);
  const workspaces = JSON.parse(created.stdout);
  assert.equal(workspaces.control.startingCommit, workspaces.task.startingCommit);
  assert.equal(workspaces.control.fixtureDigest, workspaces.task.fixtureDigest);
  assert.equal(workspaces.control.variant, "base");
  assert.equal(workspaces.task.variant, "fixed");
  assert.notEqual(workspaces.control.workspaceDir, workspaces.task.workspaceDir);

  const controlScore = runCli(["score", "--task", "cart-contract", "--workspace", workspaces.control.workspaceDir]);
  assert.equal(controlScore.status, 0, controlScore.stderr);
  const control = JSON.parse(controlScore.stdout);
  assert.equal(control.status, "valid");
  assert.equal(control.passed, false);
  assert.deepEqual(
    control.checks.map((check) => [check.id, check.passed]),
    [
      ["target", false],
      ["consumer", true],
      ["regression", true],
    ],
  );

  const taskScore = runCli(["score", "--task", "cart-contract", "--workspace", workspaces.task.workspaceDir]);
  assert.equal(taskScore.status, 0, taskScore.stderr);
  const taskResult = JSON.parse(taskScore.stdout);
  assert.equal(taskResult.status, "valid");
  assert.equal(taskResult.passed, true);

  const missing = runCli(["score", "--task", "cart-contract", "--workspace", path.join(root, "missing")]);
  assert.equal(missing.status, 1);
  const missingResult = JSON.parse(missing.stdout);
  assert.equal(missingResult.status, "invalid");
  assert.equal(missingResult.reason, "workspace-missing");
  assert.equal(missingResult.passed, null);
});

test("cli rejects bad arguments with a non-zero exit code", () => {
  assert.equal(runCli(["score"]).status, 2);
  assert.equal(runCli(["workspaces", "--task", "unknown-task", "--out", "/tmp", "--labels", "a,b"]).status, 2);
  assert.equal(runCli(["not-a-command"]).status, 2);
});
