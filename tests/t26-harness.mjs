import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { repoRoot, fixturesDir, SOURCE_LABEL, F03_HINT } from "./harness.mjs";

export const T26_GLOBAL_PACKAGES_DIR =
  process.env.T26_GLOBAL_PACKAGES_DIR ?? join(homedir(), ".pi", "agent", "npm", "node_modules");
export const T26_GLOBAL_AGENT_DIR = process.env.T26_GLOBAL_AGENT_DIR ?? join(homedir(), ".pi", "agent");
export const T26_PACKAGE_NAMES = [
  "pi-lens",
  "pi-cache-optimizer",
  "billion-context",
  "pi-subagents",
  "@dietrichgebert/ponytail",
  "pi-browser-use-lite",
];
export { repoRoot, fixturesDir, SOURCE_LABEL, F03_HINT };

const SCRUBBED_ENV_PREFIXES = ["PI_SUBAGENT_", "HERDR_"];

export function packagePath(name) {
  return join(T26_GLOBAL_PACKAGES_DIR, name);
}

export function missingPackages(names = T26_PACKAGE_NAMES) {
  return names.filter((name) => !existsSync(join(packagePath(name), "package.json")));
}

export function packageVersions(names = T26_PACKAGE_NAMES) {
  const versions = {};
  for (const name of names) {
    const manifest = join(packagePath(name), "package.json");
    if (!existsSync(manifest)) continue;
    versions[name] = JSON.parse(readFileSync(manifest, "utf8")).version;
  }
  return versions;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

export function readJsonLines(path) {
  if (!existsSync(path)) return [];
  const records = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    records.push(JSON.parse(line));
  }
  return records;
}

export function baseEnv(project, extraEnv = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (SCRUBBED_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    env[key] = value;
  }
  Object.assign(env, {
    HOME: project.home,
    PI_CODING_AGENT_DIR: project.agentDir,
    PI_OFFLINE: "1",
    TERM: "xterm-256color",
    COLUMNS: "120",
    LINES: "40",
    PATH: `${project.binDir}:${process.env.PATH ?? ""}`,
    TMPDIR: project.tmpDir,
    PI_LENS_HOME: join(project.home, ".pi-lens"),
    PI_LENS_DISABLE_LSP_INSTALL: "1",
    PI_LENS_DISABLE_TOOL_INSTALL: "1",
    npm_config_offline: "true",
    PI_SUBAGENTS_TEMP_ROOT: join(project.root, "subagent-tmp"),
  });
  for (const [key, value] of Object.entries(extraEnv)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

export function createT26Project(options = {}) {
  const root = mkdtempSync(join(tmpdir(), "pi-modulator-t26-"));
  const home = join(root, "home");
  const agentDir = join(root, "agent");
  const projectDir = join(root, "project");
  const logsDir = join(root, "logs");
  const binDir = join(projectDir, "bin");
  const sessionsDir = join(root, "sessions");
  const tmpDir = join(root, "tmp");
  for (const dir of [home, agentDir, projectDir, logsDir, binDir, sessionsDir, tmpDir]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(binDir, "pytest"), '#!/bin/sh\necho "collected 0 items"\necho\necho "no tests ran in 0.01s"\nexit 5\n');
  chmodSync(join(binDir, "pytest"), 0o755);
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify(options.settings ?? { packages: [] }, null, 2));
  let counter = 0;
  const project = {
    root,
    home,
    agentDir,
    projectDir,
    logsDir,
    binDir,
    sessionsDir,
    tmpDir,
    nextId() {
      counter += 1;
      return counter;
    },
    writeSettings(settings) {
      writeFileSync(join(agentDir, "settings.json"), JSON.stringify(settings, null, 2));
    },
    readSettings() {
      return JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
    },
    writeScript(responses, name) {
      const file = join(logsDir, name ?? `provider-script-${counter + 1}.json`);
      writeFileSync(file, JSON.stringify(responses));
      return file;
    },
    writeProjectFile(relativePath, content) {
      const full = join(projectDir, relativePath);
      mkdirSync(join(full, ".."), { recursive: true });
      writeFileSync(full, content);
    },
    initGitRepo(files = {}) {
      project.writeProjectFile("src/pay.ts", files["src/pay.ts"] ?? "export const price = (n: number) => n * 2;\n");
      writeFileSync(join(projectDir, "package.json"), files["package.json"] ?? '{"name":"demo","private":true}\n');
      for (const [relativePath, content] of Object.entries(files)) {
        if (relativePath === "src/pay.ts" || relativePath === "package.json") continue;
        project.writeProjectFile(relativePath, content);
      }
      const result = spawnSync("git", ["init", "-q"], { cwd: projectDir, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      spawnSync("git", ["config", "user.email", "t26@example.com"], { cwd: projectDir });
      spawnSync("git", ["config", "user.name", "T26"], { cwd: projectDir });
      spawnSync("git", ["add", "."], { cwd: projectDir });
      const commit = spawnSync("git", ["commit", "-qm", "init"], { cwd: projectDir, encoding: "utf8" });
      assert.equal(commit.status, 0, commit.stderr);
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
  return project;
}

function extensionArgs(options) {
  if (Array.isArray(options.extensionPaths)) {
    return options.extensionPaths.flatMap((path) => ["-e", path]);
  }
  const paths = [];
  if (options.providerPath !== false) paths.push(options.providerPath ?? join(fixturesDir, "provider.ts"));
  if (options.product === "temp" || options.product === true || options.product === undefined) paths.push(repoRoot);
  if (options.probePath !== false) paths.push(options.probePath ?? join(fixturesDir, "probe.ts"));
  paths.push(...(options.extraExtensions ?? []));
  return paths.flatMap((path) => ["-e", path]);
}

export function buildPiArgs(project, options = {}) {
  const args = ["--offline"];
  if (options.noSession === false) {
    args.push("--session-dir", options.sessionDir ?? project.sessionsDir);
    if (options.sessionId) args.push("--session-id", options.sessionId);
  } else {
    args.push("--no-session");
  }
  if (options.discovery !== true) args.push("-ne");
  if (options.skills !== true) args.push("-ns");
  if (options.prompts !== true) args.push("-np");
  if (options.context !== true) args.push("-nc");
  if (options.themes !== true) args.push("--no-themes");
  if (options.mcp !== true) args.push("--no-mcp");
  args.push(options.untrusted ? "--no-approve" : "--approve");
  args.push("--agent-dir", project.agentDir);
  args.push("--tools", options.tools ?? "read,edit,write,bash");
  args.push("--model", options.model ?? "audit/stub");
  args.push(...(options.extraArgs ?? []));
  args.push(...extensionArgs(options));
  return args;
}

export function runLogPaths(project, options) {
  const id = project.nextId();
  return {
    id,
    providerLog: options.providerLog ?? join(project.logsDir, `provider-${id}.jsonl`),
    probeLog: options.probeLog ?? join(project.logsDir, `probe-${id}.jsonl`),
  };
}

export function runT26Pi(project, options = {}) {
  const { id, providerLog, probeLog } = runLogPaths(project, options);
  const scriptFile = options.scriptFile ?? project.writeScript(options.responses ?? [], `provider-script-${id}.json`);
  const mode = options.mode ?? "json";
  const args = buildPiArgs(project, options);
  if (mode === "json") args.push("-p", "--mode", "json", options.prompt ?? "audit");
  else if (mode === "print") args.push("-p", options.prompt ?? "audit");
  else throw new Error(`unsupported sync mode: ${mode}`);
  const env = baseEnv(project, {
    PI_MOD_PROVIDER_SCRIPT_FILE: scriptFile,
    PI_MOD_PROVIDER_LOG: providerLog,
    PI_MOD_PROBE_LOG: probeLog,
    ...(options.env ?? {}),
  });
  const result = spawnSync("pi", args, {
    cwd: options.cwd ?? project.projectDir,
    env,
    encoding: "utf8",
    timeout: options.timeoutMs ?? 45000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const jsonEvents = mode === "json" && result.stdout ? readJsonLinesFromText(result.stdout) : [];
  const providerRequests = readJsonLines(providerLog).filter((record) => record.kind === "request");
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    jsonEvents,
    providerRequests,
    probeRecords: readJsonLines(probeLog),
    scriptFile,
    providerLog,
    probeLog,
    cliArgs: args,
    env,
  };
}

function readJsonLinesFromText(text) {
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

export function runT26BaselineAndLoaded(project, options = {}) {
  const baseline = runT26Pi(project, { ...options, product: false });
  const loaded = runT26Pi(project, { ...options, product: options.product ?? "temp" });
  return { baseline, loaded };
}

export async function runUnderScript(project, options, steps = []) {
  const env = baseEnv(project, options.env ?? {});
  const child = spawn("script", ["-qfec", options.command, "/dev/null"], {
    cwd: options.cwd ?? project.projectDir,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  const exitPromise = new Promise((resolve) => {
    child.on("exit", (code, signal) => resolve({ code, signal }));
  });
  async function waitOutput(pattern, timeoutMs = 10000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (typeof pattern === "string" ? output.includes(pattern) : pattern.test(output)) return true;
      await sleep(100);
    }
    return false;
  }
  try {
    for (const step of steps) {
      if (step.waitMs !== undefined) await sleep(step.waitMs);
      if (step.expect !== undefined) {
        const found = await waitOutput(step.expect, step.timeoutMs ?? 10000);
        if (!found) throw new Error(`TUI/script output did not match ${String(step.expect)}`);
      }
      if (step.action) await step.action();
      if (step.send !== undefined) {
        child.stdin.write(step.send);
        await sleep(step.afterSendMs ?? 100);
      }
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.stdin.write("\x03");
        await sleep(350);
        child.stdin.write("\x04");
        await sleep(450);
      } catch {
        // Process may already have closed stdin; the exit wait below handles termination.
      }
      const exited = await Promise.race([exitPromise.then(() => true), sleep(2500).then(() => false)]);
      if (!exited) {
        child.kill("SIGTERM");
        const terminated = await Promise.race([exitPromise.then(() => true), sleep(1000).then(() => false)]);
        if (!terminated) child.kill("SIGKILL");
        await Promise.race([exitPromise, sleep(1000)]);
      }
    }
  }
  const exit = await Promise.race([exitPromise, sleep(1000).then(() => ({ code: child.exitCode, signal: child.signalCode }))]);
  return { status: exit.code, signal: exit.signal, output, stderr };
}

export async function runT26Tui(project, options = {}, steps = []) {
  const { id, providerLog, probeLog } = runLogPaths(project, options);
  const scriptFile = options.scriptFile ?? project.writeScript(options.responses ?? [], `provider-script-${id}.json`);
  const args = buildPiArgs(project, options);
  args.push("--tui-mode", "regular");
  const env = {
    PI_MOD_PROVIDER_SCRIPT_FILE: scriptFile,
    PI_MOD_PROVIDER_LOG: providerLog,
    PI_MOD_PROBE_LOG: probeLog,
    ...(options.env ?? {}),
  };
  const result = await runUnderScript(project, { command: ["pi", ...args].map(shellQuote).join(" "), env }, steps);
  return {
    ...result,
    scriptFile,
    providerRequests: readJsonLines(providerLog).filter((record) => record.kind === "request"),
    probeRecords: readJsonLines(probeLog),
  };
}

export async function runT26PiConfig(project, options = {}) {
  const env = { ...(options.env ?? {}) };
  const steps = options.steps ?? [
    { expect: "pi-modulator.ts", timeoutMs: 10000 },
    { send: " " },
    { waitMs: 700 },
    { send: "\x1b" },
    { waitMs: 500 },
    { send: "\x03" },
  ];
  return runUnderScript(project, { command: "pi config", env, cwd: project.projectDir }, steps);
}

export function runT26Install(project, source = repoRoot) {
  return spawnSync("pi", ["install", source], {
    cwd: project.projectDir,
    env: baseEnv(project),
    encoding: "utf8",
    timeout: 30000,
  });
}

export function runT26Remove(project, source = repoRoot) {
  return spawnSync("pi", ["remove", source], {
    cwd: project.projectDir,
    env: baseEnv(project),
    encoding: "utf8",
    timeout: 30000,
  });
}

export function sessionFiles(project, sessionId) {
  if (!existsSync(project.sessionsDir)) return [];
  const names = [];
  for (const name of readdirSync(project.sessionsDir).sort()) {
    if (!name.endsWith(".jsonl")) continue;
    if (sessionId && !name.includes(sessionId)) continue;
    names.push(join(project.sessionsDir, name));
  }
  return names;
}

export function readSessionEntries(file) {
  return readJsonLines(file);
}

export function contextEditEntriesInSession(entries) {
  return entries.filter((entry) => entry.type === "context_edit");
}

export function fullComboSettings(options = {}) {
  const packages = T26_PACKAGE_NAMES.map((name) => packagePath(name));
  if (options.includeProduct === false) return { packages };
  const all = [...(options.productFirst === false ? packages : [repoRoot]), ...(options.productFirst === false ? [repoRoot] : packages)];
  return { packages: all };
}

export function installAmbientGlobalExtensions(project) {
  const sourceDir = join(T26_GLOBAL_AGENT_DIR, "extensions");
  if (!existsSync(sourceDir)) return;
  const targetDir = join(project.agentDir, "extensions");
  mkdirSync(targetDir, { recursive: true });
  for (const name of readdirSync(sourceDir)) {
    if (name.startsWith(".")) continue;
    const source = join(sourceDir, name);
    const target = join(targetDir, name);
    try {
      cpSync(source, target, { recursive: true, dereference: true });
    } catch {
      // System integration extensions are optional in the isolated environment.
    }
  }
}

export function setupSubagentProject(project, options = {}) {
  const agentDir = project.agentDir;
  const extensionsDir = join(agentDir, "extensions");
  const agentsDir = join(agentDir, "agents");
  mkdirSync(extensionsDir, { recursive: true });
  mkdirSync(agentsDir, { recursive: true });
  const providerFile = join(extensionsDir, "t26-subagent-provider.ts");
  cpSync(join(fixturesDir, "t26-subagent-provider.ts"), providerFile);
  cpSync(join(fixturesDir, "probe.ts"), join(extensionsDir, "t26-probe.ts"));
  const productEntry = join(repoRoot, "extensions", "pi-modulator.ts");
  writeFileSync(
    join(agentsDir, "t26-foreground-excluded.md"),
    ["---", "name: t26-foreground-excluded", "description: foreground child excluding ambient product", "tools: bash", "extensions: []", "---", "You are a test child. Complete the task."].join("\n"),
  );
  writeFileSync(
    join(agentsDir, "t26-foreground-included.md"),
    [
      "---",
      "name: t26-foreground-included",
      "description: foreground child loading product explicitly",
      "tools: bash",
      "extensions: []",
      `subagentOnlyExtensions: ${productEntry}`,
      "---",
      "You are a test child. Complete the task.",
    ].join("\n"),
  );
  writeFileSync(
    join(agentsDir, "t26-background-excluded.md"),
    [
      "---",
      "name: t26-background-excluded",
      "description: background child excluding ambient product",
      "tools: bash",
      `extensions: ${providerFile}`,
      "---",
      "You are a test child. Complete the task.",
    ].join("\n"),
  );
  writeFileSync(
    join(agentsDir, "t26-background-included.md"),
    [
      "---",
      "name: t26-background-included",
      "description: background child including product explicitly",
      "tools: bash",
      `extensions: ${providerFile},${productEntry}`,
      "---",
      "You are a test child. Complete the task.",
    ].join("\n"),
  );
  const packages = [packagePath("pi-subagents")];
  if (options.includeProduct !== false) packages.push(repoRoot);
  project.writeSettings({ packages });
}

export function t26SubagentRunOptions(project, extra = {}) {
  const id = project.nextId();
  const providerLog = join(project.logsDir, `subagent-provider-${id}.jsonl`);
  const probeLog = join(project.logsDir, `subagent-probe-${id}.jsonl`);
  return {
    product: false,
    providerPath: false,
    probePath: false,
    discovery: true,
    skills: false,
    prompts: false,
    context: false,
    themes: false,
    mcp: false,
    tools: "read,edit,write,bash,subagent",
    providerLog,
    probeLog,
    env: {
      PI_MOD_PROVIDER_LOG: providerLog,
      PI_MOD_PROBE_LOG: probeLog,
    },
    ...extra,
  };
}
