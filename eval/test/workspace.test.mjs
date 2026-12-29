import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computeFixtureDigest,
  createIsolatedWorkspaces,
  materializeWorkspace,
} from "../lib/workspace.mjs";

function tempDir(t, prefix = "pi-modulator-workspace-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeFixtureTask(root) {
  const baseDir = path.join(root, "fixture", "base");
  const variantsDir = path.join(root, "fixture", "variants");
  fs.mkdirSync(path.join(baseDir, "src"), { recursive: true });
  fs.writeFileSync(path.join(baseDir, "src", "app.mjs"), "export const value = 1;\n");
  fs.writeFileSync(path.join(baseDir, "README.md"), "# fixture\n");
  fs.mkdirSync(path.join(variantsDir, "fixed", "src"), { recursive: true });
  fs.writeFileSync(path.join(variantsDir, "fixed", "src", "app.mjs"), "export const value = 2;\n");
  return { id: "stub-task", baseDir, variantsDir };
}

test("materializeWorkspace creates an isolated git repo with a reproducible starting point", (t) => {
  const root = tempDir(t);
  const task = makeFixtureTask(tempDir(t));

  const first = materializeWorkspace({ task, rootDir: path.join(root, "first"), label: "run" });
  const second = materializeWorkspace({ task, rootDir: path.join(root, "second"), label: "run" });

  assert.equal(fs.readFileSync(path.join(first.workspaceDir, "src", "app.mjs"), "utf8"), "export const value = 1;\n");
  assert.ok(fs.statSync(first.gitDir).isDirectory());
  assert.ok(fs.statSync(first.homeDir).isDirectory());
  assert.ok(fs.statSync(first.sessionDir).isDirectory());
  assert.notEqual(path.resolve(first.homeDir), path.resolve(first.workspaceDir));
  assert.match(first.startingCommit, /^[0-9a-f]{40}$/);
  assert.match(first.fixtureDigest, /^[0-9a-f]{64}$/);

  assert.equal(first.startingCommit, second.startingCommit);
  assert.equal(first.fixtureDigest, second.fixtureDigest);
  assert.notEqual(first.workspaceDir, second.workspaceDir);
  assert.notEqual(first.homeDir, second.homeDir);

  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: first.workspaceDir, encoding: "utf8" }).trim();
  const status = execFileSync("git", ["status", "--short"], { cwd: first.workspaceDir, encoding: "utf8" });
  assert.equal(head, first.startingCommit);
  assert.equal(status, "");
});

test("materializeWorkspace applies a variant overlay after the base commit", (t) => {
  const root = tempDir(t);
  const task = makeFixtureTask(tempDir(t));

  const control = materializeWorkspace({ task, rootDir: path.join(root, "control"), label: "control" });
  const taskRun = materializeWorkspace({
    task,
    rootDir: path.join(root, "task"),
    label: "task",
    variant: "fixed",
  });

  assert.equal(control.startingCommit, taskRun.startingCommit);
  assert.equal(control.fixtureDigest, taskRun.fixtureDigest);
  assert.equal(fs.readFileSync(path.join(control.workspaceDir, "src", "app.mjs"), "utf8"), "export const value = 1;\n");
  assert.equal(fs.readFileSync(path.join(taskRun.workspaceDir, "src", "app.mjs"), "utf8"), "export const value = 2;\n");
  assert.equal(fs.readFileSync(path.join(taskRun.workspaceDir, "README.md"), "utf8"), "# fixture\n");

  const status = execFileSync("git", ["status", "--short"], { cwd: taskRun.workspaceDir, encoding: "utf8" });
  assert.match(status, /M src\/app\.mjs/);
});

test("materializeWorkspace rejects unknown variants, unsafe labels and existing workspace paths", (t) => {
  const root = tempDir(t);
  const task = makeFixtureTask(tempDir(t));

  assert.throws(
    () => materializeWorkspace({ task, rootDir: path.join(root, "unknown"), label: "run", variant: "missing" }),
    /variant/i,
  );
  assert.throws(
    () => materializeWorkspace({ task, rootDir: path.join(root, "unsafe"), label: "../escape" }),
    /label/i,
  );

  const existingRoot = path.join(root, "existing");
  materializeWorkspace({ task, rootDir: existingRoot, label: "run" });
  assert.throws(
    () => materializeWorkspace({ task, rootDir: existingRoot, label: "run" }),
    /exist/i,
  );
});

test("computeFixtureDigest tracks base files only", (t) => {
  const root = tempDir(t);
  const task = makeFixtureTask(root);
  const initial = computeFixtureDigest(task);
  assert.equal(initial, computeFixtureDigest(task));
  assert.match(initial, /^[0-9a-f]{64}$/);

  fs.writeFileSync(path.join(task.variantsDir, "fixed", "README.md"), "ignored variant file\n");
  assert.equal(computeFixtureDigest(task), initial);

  fs.writeFileSync(path.join(task.baseDir, "README.md"), "# changed\n");
  assert.notEqual(computeFixtureDigest(task), initial);
});

test("createIsolatedWorkspaces makes independent task and control workspaces from one start", (t) => {
  const root = tempDir(t);
  const task = makeFixtureTask(tempDir(t));

  const paired = createIsolatedWorkspaces({
    task,
    rootDir: path.join(root, "pair"),
    labels: ["control", "task"],
    variants: { control: "base", task: "fixed" },
  });

  const control = paired.control;
  const taskRun = paired.task;

  assert.equal(control.startingCommit, taskRun.startingCommit);
  assert.equal(control.fixtureDigest, taskRun.fixtureDigest);
  assert.notEqual(control.workspaceDir, taskRun.workspaceDir);
  assert.notEqual(control.gitDir, taskRun.gitDir);
  assert.notEqual(control.homeDir, taskRun.homeDir);
  assert.notEqual(control.sessionDir, taskRun.sessionDir);

  fs.writeFileSync(path.join(control.workspaceDir, "src", "app.mjs"), "export const value = 99;\n");
  const controlStatus = execFileSync("git", ["status", "--short"], { cwd: control.workspaceDir, encoding: "utf8" });
  const taskStatus = execFileSync("git", ["status", "--short"], { cwd: taskRun.workspaceDir, encoding: "utf8" });
  assert.match(controlStatus, /M src\/app\.mjs/);
  assert.match(taskStatus, /M src\/app\.mjs/);
  assert.equal(fs.readFileSync(path.join(taskRun.workspaceDir, "src", "app.mjs"), "utf8"), "export const value = 2;\n");

  execFileSync("git", ["add", "-A"], { cwd: taskRun.workspaceDir });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=eval-fixture",
      "-c",
      "user.email=eval@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-q",
      "-m",
      "task change",
    ],
    { cwd: taskRun.workspaceDir },
  );
  const controlHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: control.workspaceDir, encoding: "utf8" }).trim();
  assert.equal(controlHead, control.startingCommit);
});
