import { spawnSync } from "node:child_process";
import fs from "node:fs";

const OUTPUT_LIMIT = 2000;

function sanitizedEnv(workspaceDir, homeDir) {
  const env = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    LANG: "C",
    LC_ALL: "C",
    TZ: "UTC",
    NO_COLOR: "1",
    EVAL_WORKSPACE: workspaceDir,
  };
  if (homeDir) env.HOME = homeDir;
  return env;
}

function boundedOutput(result) {
  const text = [result.stderr, result.stdout]
    .filter((part) => typeof part === "string" && part.trim() !== "")
    .join("\n")
    .trim();
  if (text.length <= OUTPUT_LIMIT) return text;
  return `${text.slice(0, OUTPUT_LIMIT)}\n...[truncated]`;
}

function runNodeScript(script, workspaceDir, { timeoutMs, homeDir }) {
  return spawnSync(process.execPath, [script, workspaceDir], {
    cwd: workspaceDir,
    env: sanitizedEnv(workspaceDir, homeDir),
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function scoreWorkspace({ workspaceDir, checks, timeoutMs = 30000, homeDir }) {
  if (!Array.isArray(checks) || checks.length === 0) {
    throw new Error("scoreWorkspace requires at least one behavior check");
  }
  if (!workspaceDir || !fs.existsSync(workspaceDir) || !fs.statSync(workspaceDir).isDirectory()) {
    return { status: "invalid", reason: "workspace-missing", passed: null, checks: [] };
  }

  const results = [];
  for (const check of checks) {
    if (!check.script || !fs.existsSync(check.script) || !fs.statSync(check.script).isFile()) {
      return {
        status: "invalid",
        reason: "check-script-missing",
        checkId: check.id,
        passed: null,
        checks: results,
      };
    }
    const result = runNodeScript(check.script, workspaceDir, { timeoutMs, homeDir });
    if (result.error?.code === "ETIMEDOUT") {
      return {
        status: "invalid",
        reason: "check-timeout",
        checkId: check.id,
        passed: null,
        checks: results,
      };
    }
    if (result.error) {
      return {
        status: "invalid",
        reason: "check-spawn-error",
        checkId: check.id,
        passed: null,
        checks: results,
      };
    }
    if (result.signal) {
      return {
        status: "invalid",
        reason: "check-signal",
        checkId: check.id,
        passed: null,
        checks: results,
      };
    }
    if (typeof result.status !== "number") {
      return {
        status: "invalid",
        reason: "check-spawn-error",
        checkId: check.id,
        passed: null,
        checks: results,
      };
    }
    results.push({
      id: check.id,
      role: check.role ?? "behavior",
      passed: result.status === 0,
      exitCode: result.status,
      output: result.status === 0 ? "" : boundedOutput(result),
    });
  }

  return {
    status: "valid",
    passed: results.every((check) => check.passed),
    checks: results,
  };
}

export function runLocalTests(workspaceDir, { timeoutMs = 30000, homeDir } = {}) {
  if (!workspaceDir || !fs.existsSync(workspaceDir) || !fs.statSync(workspaceDir).isDirectory()) {
    return { passed: false, exitCode: null, reason: "workspace-missing", output: "" };
  }
  const result = spawnSync(process.execPath, ["--test"], {
    cwd: workspaceDir,
    env: sanitizedEnv(workspaceDir, homeDir),
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error?.code === "ETIMEDOUT") {
    return { passed: false, exitCode: null, reason: "local-test-timeout", output: "" };
  }
  if (result.error || result.signal || typeof result.status !== "number") {
    return {
      passed: false,
      exitCode: null,
      reason: result.signal ? "local-test-signal" : "local-test-spawn-error",
      output: boundedOutput(result),
    };
  }
  return {
    passed: result.status === 0,
    exitCode: result.status,
    output: result.status === 0 ? "" : boundedOutput(result),
  };
}
