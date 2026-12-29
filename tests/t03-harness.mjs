import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fixturesDir, repoRoot } from "./harness.mjs";

export function runT03(project, options = {}) {
  const id = project.nextId();
  const scriptFile = join(project.logsDir, `provider-script-${id}.json`);
  const providerLog = join(project.logsDir, `provider-${id}.jsonl`);
  const probeLog = join(project.logsDir, `probe-${id}.jsonl`);
  writeFileSync(scriptFile, JSON.stringify(options.responses ?? []));
  const extensionPaths = [join(fixturesDir, "provider.ts")];
  if (options.product !== false) extensionPaths.push(repoRoot);
  if (options.interfere) extensionPaths.push(join(fixturesDir, "t03-interfere.ts"));
  if (options.probe !== false) extensionPaths.push(join(fixturesDir, "probe.ts"));

  const cliArgs = [
    "--offline",
    "--no-session",
    "-ne",
    "-ns",
    "-nc",
    "-np",
    "--no-themes",
    "--no-mcp",
    options.untrusted ? "--no-approve" : "--approve",
    "--agent-dir",
    project.agentDir,
    "--tools",
    options.tools ?? "read,edit,write,bash",
    "--model",
    "audit/stub",
  ];
  for (const extensionPath of extensionPaths) cliArgs.push("-e", extensionPath);
  cliArgs.push("-p", "--mode", "json", options.prompt ?? "audit");

  const env = {
    ...process.env,
    HOME: project.home,
    PI_CODING_AGENT_DIR: project.agentDir,
    PI_OFFLINE: "1",
    PATH: `${project.binDir}:${process.env.PATH ?? ""}`,
    PI_MOD_PROVIDER_SCRIPT_FILE: scriptFile,
    PI_MOD_PROVIDER_LOG: providerLog,
    PI_MOD_PROBE_LOG: probeLog,
    ...(options.interfere ? { PI_MOD_T03_INTERFERE: JSON.stringify(options.interfere) } : {}),
    ...(options.env ?? {}),
  };

  const result = spawnSync("pi", cliArgs, {
    cwd: project.projectDir,
    env,
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 64 * 1024 * 1024,
  });

  const parseLines = (text) => {
    const records = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      records.push(JSON.parse(line));
    }
    return records;
  };
  const jsonEvents = result.stdout ? parseLines(result.stdout) : [];
  const providerRequests = existsSync(providerLog)
    ? parseLines(readFileSync(providerLog, "utf8")).filter((record) => record.kind === "request")
    : [];
  const probeRecords = existsSync(probeLog) ? parseLines(readFileSync(probeLog, "utf8")) : [];
  return {
    status: result.status,
    signal: result.signal,
    stderr: result.stderr ?? "",
    stdout: result.stdout ?? "",
    jsonEvents,
    providerRequests,
    probeRecords,
    extensionPaths,
    cliArgs,
    env,
  };
}

export function runT03BaselineAndLoaded(project, options = {}) {
  const baseline = runT03(project, { ...options, product: false });
  const loaded = runT03(project, { ...options, product: true });
  return { baseline, loaded };
}

export function createT03ProjectFiles(project) {
  const srcDir = join(project.projectDir, "src");
  mkdirSync(srcDir, { recursive: true });
  return srcDir;
}
