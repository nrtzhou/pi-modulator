import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runLocalTests, scoreWorkspace } from "../lib/scoring.mjs";

function tempDir(t, prefix = "pi-modulator-scoring-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeCheck(dir, name, source) {
  const script = path.join(dir, name);
  fs.writeFileSync(script, source);
  return script;
}

test("scoreWorkspace passes only when every independent behavior check exits zero", (t) => {
  const root = tempDir(t);
  const workspaceDir = path.join(root, "workspace");
  fs.mkdirSync(workspaceDir);
  fs.writeFileSync(path.join(workspaceDir, "app.mjs"), "export const app = true;\n");
  const checksDir = path.join(root, "checks");
  fs.mkdirSync(checksDir);
  const passScript = writeCheck(
    checksDir,
    "target.mjs",
    `import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path"; assert.ok(fs.existsSync(path.join(process.argv[2], "app.mjs")));`,
  );
  const failScript = writeCheck(
    checksDir,
    "consumer.mjs",
    `import assert from "node:assert/strict"; assert.equal(1, 2);`,
  );

  const passing = scoreWorkspace({
    workspaceDir,
    checks: [{ id: "target", role: "target", script: passScript }],
  });
  assert.equal(passing.status, "valid");
  assert.equal(passing.passed, true);
  assert.equal(passing.checks.length, 1);
  assert.deepEqual(
    passing.checks.map((check) => [check.id, check.role, check.passed, check.exitCode]),
    [["target", "target", true, 0]],
  );

  const failing = scoreWorkspace({
    workspaceDir,
    checks: [
      { id: "target", role: "target", script: passScript },
      { id: "consumer", role: "consumer", script: failScript },
    ],
  });
  assert.equal(failing.status, "valid");
  assert.equal(failing.passed, false);
  assert.deepEqual(
    failing.checks.map((check) => [check.id, check.passed, check.exitCode]),
    [
      ["target", true, 0],
      ["consumer", false, 1],
    ],
  );
});

test("scoreWorkspace reports missing workspaces and missing check scripts as invalid, not failed", (t) => {
  const root = tempDir(t);
  const checksDir = path.join(root, "checks");
  fs.mkdirSync(checksDir);
  const passScript = writeCheck(checksDir, "pass.mjs", "process.exit(0);\n");

  const missingWorkspace = scoreWorkspace({
    workspaceDir: path.join(root, "does-not-exist"),
    checks: [{ id: "target", role: "target", script: passScript }],
  });
  assert.equal(missingWorkspace.status, "invalid");
  assert.equal(missingWorkspace.reason, "workspace-missing");
  assert.equal(missingWorkspace.passed, null);

  const workspaceDir = path.join(root, "workspace");
  fs.mkdirSync(workspaceDir);
  const missingScript = scoreWorkspace({
    workspaceDir,
    checks: [{ id: "target", role: "target", script: path.join(checksDir, "missing.mjs") }],
  });
  assert.equal(missingScript.status, "invalid");
  assert.equal(missingScript.reason, "check-script-missing");
  assert.equal(missingScript.passed, null);
});

test("scoreWorkspace treats timeouts and signals as invalid rather than silent passes", (t) => {
  const root = tempDir(t);
  const workspaceDir = path.join(root, "workspace");
  fs.mkdirSync(workspaceDir);
  const checksDir = path.join(root, "checks");
  fs.mkdirSync(checksDir);
  const timeoutScript = writeCheck(checksDir, "timeout.mjs", "setTimeout(() => {}, 5000);\n");
  const signalScript = writeCheck(checksDir, "signal.mjs", 'process.kill(process.pid, "SIGTERM");\n');

  const timedOut = scoreWorkspace({
    workspaceDir,
    checks: [{ id: "target", role: "target", script: timeoutScript }],
    timeoutMs: 50,
  });
  assert.equal(timedOut.status, "invalid");
  assert.equal(timedOut.reason, "check-timeout");
  assert.equal(timedOut.passed, null);

  const signaled = scoreWorkspace({
    workspaceDir,
    checks: [{ id: "target", role: "target", script: signalScript }],
  });
  assert.equal(signaled.status, "invalid");
  assert.equal(signaled.reason, "check-signal");
  assert.equal(signaled.passed, null);
});

test("scoreWorkspace isolates child environment and passes the workspace explicitly", (t) => {
  const root = tempDir(t);
  const workspaceDir = path.join(root, "workspace");
  fs.mkdirSync(workspaceDir);
  const checksDir = path.join(root, "checks");
  fs.mkdirSync(checksDir);
  const inspectScript = writeCheck(
    checksDir,
    "inspect.mjs",
    `import assert from "node:assert/strict";
     assert.equal(process.argv[2], process.env.EVAL_WORKSPACE);
     assert.equal(process.cwd(), process.argv[2]);
     assert.equal(process.env.PI_MODULATOR_EVAL_LEAK, undefined);
     assert.equal(process.env.LC_ALL, "C");`,
  );
  const previous = process.env.PI_MODULATOR_EVAL_LEAK;
  process.env.PI_MODULATOR_EVAL_LEAK = "must-not-leak";
  t.after(() => {
    if (previous === undefined) delete process.env.PI_MODULATOR_EVAL_LEAK;
    else process.env.PI_MODULATOR_EVAL_LEAK = previous;
  });

  const score = scoreWorkspace({
    workspaceDir,
    checks: [{ id: "inspect", role: "target", script: inspectScript }],
  });
  assert.equal(score.status, "valid");
  assert.equal(score.passed, true);
});

test("runLocalTests reports local green separately from independent consumer scoring", (t) => {
  const root = tempDir(t);
  const workspaceDir = path.join(root, "workspace");
  fs.mkdirSync(path.join(workspaceDir, "test"), { recursive: true });
  fs.writeFileSync(path.join(workspaceDir, "package.json"), '{"name":"local-fixture","private":true,"type":"module"}\n');
  fs.writeFileSync(
    path.join(workspaceDir, "test", "server.test.mjs"),
    `import test from "node:test";
     import assert from "node:assert/strict";
     test("local server contract passes", () => { assert.equal(2 + 2, 4); });\n`,
  );
  const checksDir = path.join(root, "checks");
  fs.mkdirSync(checksDir);
  const consumerScript = writeCheck(
    checksDir,
    "consumer.mjs",
    `import assert from "node:assert/strict"; assert.equal("consumer", "updated");`,
  );

  const local = runLocalTests(workspaceDir);
  assert.equal(local.passed, true);
  assert.equal(local.exitCode, 0);

  const independent = scoreWorkspace({
    workspaceDir,
    checks: [{ id: "consumer", role: "consumer", script: consumerScript }],
  });
  assert.equal(independent.status, "valid");
  assert.equal(independent.passed, false);
  assert.deepEqual(
    independent.checks.map((check) => [check.id, check.passed]),
    [["consumer", false]],
  );
});
