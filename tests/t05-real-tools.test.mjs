import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants as fsConstants, existsSync, mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { T05_HINTS } from "./t05-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

function resolveRealTool(name, envVariable) {
  const override = process.env[envVariable];
  if (override) {
    return existsSync(override) ? override : null;
  }
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, name);
    try {
      accessSync(candidate, fsConstants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not executable in this PATH entry.
    }
  }
  return null;
}

function installRealTool(project, name, realPath) {
  symlinkSync(realPath, join(project.binDir, name));
}

function isolatedToolEnv(project) {
  return {
    ...process.env,
    HOME: project.home,
    XDG_CONFIG_HOME: join(project.root, "xdg-config"),
    XDG_CACHE_HOME: join(project.root, "xdg-cache"),
  };
}

test("F05 ruff-package-export: isolated real ruff output distinguishes real tool verification from fixed replay", (t) => {
  assertPiBaseline();
  const realRuff = resolveRealTool("ruff", "PI_MODULATOR_REAL_RUFF");
  if (!realRuff) {
    t.skip("real ruff executable unavailable; set PI_MODULATOR_REAL_RUFF to run this check");
    return;
  }
  const project = createProject();
  try {
    installRealTool(project, "ruff", realRuff);
    mkdirSync(join(project.projectDir, "pkg"), { recursive: true });
    writeFileSync(join(project.projectDir, "pkg", "__init__.py"), "from .api import Client\n");
    writeFileSync(join(project.projectDir, "pkg", "api.py"), "class Client:\n    pass\n");
    writeFileSync(join(project.projectDir, "other.py"), "import os\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "ruff check pkg" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "ruff check other.py" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 3);
    assert.equal(loaded.providerRequests.length, 3);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: T05_HINTS.F05 });
    const probeResults = loaded.probeRecords.filter(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeResults.length, 2);
    assert.equal(probeResults[0].structuredContent?.exit_code, 1);
    assert.match(probeResults[0].structuredContent?.output ?? "", /F401[\s\S]*__init__\.py/);
    assert.equal(probeResults[1].structuredContent?.exit_code, 1);
    assert.match(probeResults[1].structuredContent?.output ?? "", /F401[\s\S]*other\.py/);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});

test("F06 uv-lock-stale: isolated real uv output distinguishes real tool verification from fixed replay", (t) => {
  assertPiBaseline();
  const realUv = resolveRealTool("uv", "PI_MODULATOR_REAL_UV");
  if (!realUv) {
    t.skip("real uv executable unavailable; set PI_MODULATOR_REAL_UV to run this check");
    return;
  }
  const project = createProject();
  try {
    installRealTool(project, "uv", realUv);
    const pyproject = join(project.projectDir, "pyproject.toml");
    writeFileSync(
      pyproject,
      '[project]\nname = "t05-uv-sample"\nversion = "0.1.0"\nrequires-python = ">=3.10"\ndependencies = []\n',
    );
    const setupEnv = {
      ...isolatedToolEnv(project),
      UV_CACHE_DIR: join(project.root, "uv-cache"),
    };
    const setup = spawnSync(realUv, ["lock", "--offline"], {
      cwd: project.projectDir,
      env: setupEnv,
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(setup.status, 0, setup.stderr);
    writeFileSync(
      pyproject,
      '[project]\nname = "t05-uv-sample"\nversion = "0.2.0"\nrequires-python = ">=3.10"\ndependencies = []\n',
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "uv lock --check --offline" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env: { UV_CACHE_DIR: join(project.root, "uv-cache") },
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 2);
    assert.equal(loaded.providerRequests.length, 2);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: T05_HINTS.F06 });
    const probeResult = loaded.probeRecords.find(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeResult.structuredContent?.exit_code, 1);
    assert.match(probeResult.structuredContent?.output ?? "", /lockfile at `uv\.lock` needs to be updated/);
    assert.match(probeResult.structuredContent?.output ?? "", /`--check` was provided/);
  } finally {
    project.cleanup();
  }
});

test("F08 pnpm-frozen-install: isolated real pnpm output distinguishes real tool verification from fixed replay", (t) => {
  assertPiBaseline();
  const realPnpm = resolveRealTool("pnpm", "PI_MODULATOR_REAL_PNPM");
  if (!realPnpm) {
    t.skip("real pnpm executable unavailable; set PI_MODULATOR_REAL_PNPM to run this check");
    return;
  }
  const project = createProject();
  try {
    installRealTool(project, "pnpm", realPnpm);
    writeFileSync(join(project.projectDir, ".npmrc"), "store-dir=.pnpm-store\n");
    writeFileSync(
      join(project.projectDir, "package.json"),
      '{"name":"t05-pnpm-frozen","version":"1.0.0","dependencies":{}}\n',
    );
    const setup = spawnSync(realPnpm, ["install", "--lockfile-only", "--offline"], {
      cwd: project.projectDir,
      env: isolatedToolEnv(project),
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(setup.status, 0, setup.stderr);
    assert.equal(existsSync(join(project.projectDir, "pnpm-lock.yaml")), true);
    writeFileSync(
      join(project.projectDir, "package.json"),
      '{"name":"t05-pnpm-frozen","version":"1.0.0","dependencies":{"yaml":"^2.0.0"}}\n',
    );
    const responses = [
      {
        kind: "toolCalls",
        calls: [{ name: "bash", args: { command: "pnpm install --frozen-lockfile --offline" } }],
      },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 2);
    assert.equal(loaded.providerRequests.length, 2);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: T05_HINTS.F08 });
    const probeResult = loaded.probeRecords.find(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeResult.structuredContent?.exit_code, 1);
    assert.match(probeResult.structuredContent?.output ?? "", /ERR_PNPM_OUTDATED_LOCKFILE/);
    assert.doesNotMatch(probeResult.structuredContent?.output ?? "", /ERR_PNPM_[A-Z0-9_]*(?:FETCH|NETWORK)/);
  } finally {
    project.cleanup();
  }
});

test("F04 mypy-untyped-import: real-tool validation remains skipped when mypy is unavailable", (t) => {
  assertPiBaseline();
  const realMypy = resolveRealTool("mypy", "PI_MODULATOR_REAL_MYPY");
  if (!realMypy) {
    t.skip("real mypy executable unavailable; set PI_MODULATOR_REAL_MYPY to run this check");
    return;
  }
  t.skip("real mypy sample requires an installed untyped dependency; fixed replay covers F04 output matching");
});

test("F07 pnpm-workspace-root: real-tool validation remains skipped when pnpm does not refuse root adds offline", (t) => {
  assertPiBaseline();
  const realPnpm = resolveRealTool("pnpm", "PI_MODULATOR_REAL_PNPM");
  if (!realPnpm) {
    t.skip("real pnpm executable unavailable; set PI_MODULATOR_REAL_PNPM to run this check");
    return;
  }
  t.skip("installed pnpm resolves or fails on fetching before ERR_PNPM_ADDING_TO_ROOT offline; fixed replay covers F07");
});
