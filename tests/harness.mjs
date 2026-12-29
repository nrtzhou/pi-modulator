import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const fixturesDir = join(repoRoot, "tests", "fixtures");
export const SOURCE_LABEL = "[pi-modulator · 观察，非工具原文]";
export const F03_HINT =
  `${SOURCE_LABEL} pytest 退出码 5，本次零选中用例（不同于断言失败或用法错误）；当前改动未被这次运行验证，请核对 pytest 根目录、配置和选择器后重新运行预期用例。`;

const piVersionResult = spawnSync("pi", ["--version"], { encoding: "utf8" });
export const piVersion = (piVersionResult.stdout ?? "").trim();

export function assertPiBaseline() {
  assert.equal(piVersionResult.status, 0, "pi CLI must be available");
  assert.equal(piVersion, "1.12.0", "验收基线为 Pi 1.12.0");
}

export function createProject(options = {}) {
  const root = mkdtempSync(join(tmpdir(), "pi-modulator-test-"));
  const home = join(root, "home");
  const agentDir = join(root, "agent");
  const projectDir = join(root, "project");
  const logsDir = join(root, "logs");
  const binDir = join(projectDir, "bin");
  for (const dir of [home, agentDir, projectDir, logsDir, binDir]) mkdirSync(dir, { recursive: true });
  if (options.realPytest) {
    symlinkSync(options.realPytest, join(binDir, "pytest"));
    mkdirSync(join(projectDir, "tests"), { recursive: true });
    mkdirSync(join(projectDir, "empty"), { recursive: true });
    writeFileSync(join(projectDir, "tests", "test_sample.py"), "def test_one():\n    assert 1 == 2\n");
  } else {
    if (options.recipe) {
      copyFileSync(join(fixturesDir, "pytest-recipe.sh"), join(binDir, "pytest"));
    } else {
      writeFileSync(
        join(binDir, "pytest"),
        '#!/bin/sh\nif [ -n "$PYTEST_STUB_SLEEP" ]; then sleep "$PYTEST_STUB_SLEEP"; fi\nif [ -n "$PYTEST_STUB_OUTPUT_FILE" ]; then cat "$PYTEST_STUB_OUTPUT_FILE"; fi\nexit "${PYTEST_STUB_EXIT:-1}"\n',
      );
    }
    chmodSync(join(binDir, "pytest"), 0o755);
  }
  let counter = 0;
  const project = {
    root,
    home,
    agentDir,
    projectDir,
    logsDir,
    binDir,
    realPytest: Boolean(options.realPytest),
    nextId() {
      counter += 1;
      return counter;
    },
    writeStubOutput(output, exitCode) {
      const file = join(logsDir, `stub-output-${counter + 1}.txt`);
      writeFileSync(file, output);
      return { PYTEST_STUB_OUTPUT_FILE: file, PYTEST_STUB_EXIT: String(exitCode) };
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
  return project;
}

function writeFaultWrapper(project, id, mode) {
  const entryPath = join(repoRoot, "extensions", "pi-modulator.ts");
  const wrapperPath = join(project.logsDir, `fault-wrapper-${id}.ts`);
  const getAllToolsBody =
    mode === "turn_end"
      ? `return () => {
          calls += 1;
          if (calls > 1) throw new Error("INJECTED_FAULT_SECRET_MARKER");
          return target.getAllTools();
        };`
      : `return () => { throw new Error("INJECTED_FAULT_SECRET_MARKER"); };`;
  writeFileSync(
    wrapperPath,
    `import factory from ${JSON.stringify(entryPath)};
export default function (pi: any) {
  let calls = 0;
  const proxy = new Proxy(pi, {
    get(target, prop) {
      if (prop === "getAllTools") {
        ${getAllToolsBody}
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  factory(proxy);
}
`,
  );
  return wrapperPath;
}

export function runPi(project, options = {}) {
  const id = project.nextId();
  const scriptFile = join(project.logsDir, `provider-script-${id}.json`);
  const providerLog = join(project.logsDir, `provider-${id}.jsonl`);
  const probeLog = join(project.logsDir, `probe-${id}.jsonl`);
  writeFileSync(scriptFile, JSON.stringify(options.responses ?? []));
  const extensionPaths = [join(fixturesDir, "provider.ts")];
  const order = options.order ?? ["product", "interfere"];
  const productEnabled = options.product !== false;
  for (const slot of order) {
    if (slot === "product" && productEnabled) {
      extensionPaths.push(options.faultInject ? writeFaultWrapper(project, id, options.faultInject === true ? "tool_result" : options.faultInject) : repoRoot);
    }
    if (slot === "interfere" && options.interfere) {
      extensionPaths.push(join(fixturesDir, options.interfereFixture ?? "interfere.ts"));
    }
  }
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
    ...(options.interfere ? { [options.interfereEnvKey ?? "PI_MOD_INTERFERE_CONFIG"]: JSON.stringify(options.interfere) } : {}),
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

export function runBaselineAndLoaded(project, options = {}) {
  const baseline = runPi(project, { ...options, product: false });
  const loaded = runPi(project, { ...options, product: true });
  return { baseline, loaded };
}

export function contextEditEntries(run) {
  return run.jsonEvents
    .filter((event) => event.type === "entry_appended")
    .map((event) => event.entry)
    .filter((entry) => entry.type === "context_edit");
}

export function finalAssistantText(run) {
  let text = "";
  for (const event of run.jsonEvents) {
    if (event.type !== "message_end" || event.message?.role !== "assistant") continue;
    const blocks = Array.isArray(event.message.content) ? event.message.content : [];
    if (blocks.some((block) => block.type === "toolCall")) continue;
    const parts = blocks.filter((block) => block.type === "text" && typeof block.text === "string").map((block) => block.text);
    text = parts.join("");
  }
  return text;
}

export function hintBlocks(content) {
  if (!Array.isArray(content)) return [];
  return content.filter((block) => block?.type === "text" && typeof block.text === "string" && block.text.startsWith(SOURCE_LABEL));
}

function normalizeBlock(block, stripHints) {
  if (!block || typeof block !== "object") return block;
  if (block.type === "text" && stripHints && typeof block.text === "string" && block.text.startsWith(SOURCE_LABEL)) {
    return null;
  }
  return block;
}

export function createRunNormalizer() {
  const callIds = new Map();
  const placeholder = (id) => {
    if (typeof id !== "string") return id;
    if (!callIds.has(id)) callIds.set(id, `call-${callIds.size + 1}`);
    return callIds.get(id);
  };
  const normalizeMessage = (message, stripHints) => {
    if (!message || typeof message !== "object") return message;
    const base = { role: message.role };
    if (message.role === "system") {
      base.content = message.content;
      base.sections = message.sections;
      base.toolsAdded = message.toolsAdded;
      base.toolsRemoved = message.toolsRemoved;
      return base;
    }
    if (message.role === "assistant") {
      base.stopReason = message.stopReason;
      base.model = message.model;
      base.provider = message.provider;
      base.content = Array.isArray(message.content)
        ? message.content.map((block) => {
            if (block?.type === "toolCall") return { type: "toolCall", id: placeholder(block.id), name: block.name, arguments: block.arguments };
            return block;
          })
        : message.content;
      return base;
    }
    if (message.role === "toolResult") {
      base.toolCallId = placeholder(message.toolCallId);
      base.toolName = message.toolName;
      base.isError = message.isError;
      base.content = Array.isArray(message.content)
        ? message.content.map((block) => normalizeBlock(block, stripHints)).filter(Boolean)
        : message.content;
      return base;
    }
    base.content = Array.isArray(message.content)
      ? message.content.map((block) => normalizeBlock(block, stripHints)).filter(Boolean)
      : message.content;
    return base;
  };
  const normalizeMessages = (messages, stripHints = false) =>
    Array.isArray(messages) ? messages.map((message) => normalizeMessage(message, stripHints)) : messages;
  return {
    normalizeMessage,
    normalizeMessages,
    normalizeRequestMessages(request, stripHints = false) {
      return normalizeMessages(request.messages, stripHints);
    },
    callId(id) {
      return placeholder(id);
    },
  };
}

export function normalizedProviderRequests(run, stripHints = false) {
  const normalizer = createRunNormalizer();
  return run.providerRequests.map((request) => normalizer.normalizeRequestMessages(request, stripHints));
}

export function normalizedOriginalEvents(run, stripHints = false) {
  const normalizer = createRunNormalizer();
  const events = [];
  for (const event of run.jsonEvents) {
    if (event.type === "tool_execution_start") {
      events.push({ type: event.type, toolName: event.toolName, args: event.args });
    } else if (event.type === "tool_execution_end") {
      events.push({
        type: event.type,
        toolName: event.toolName,
        isError: event.isError,
        result: {
          content: Array.isArray(event.result?.content)
            ? event.result.content.map((block) => normalizeBlock(block, stripHints)).filter(Boolean)
            : event.result?.content,
        },
      });
    } else if (event.type === "message_end") {
      events.push({ type: event.type, message: normalizer.normalizeMessage(event.message, stripHints) });
    } else if (event.type === "turn_end") {
      events.push({
        type: event.type,
        message: normalizer.normalizeMessage(event.message, stripHints),
        toolResults: Array.isArray(event.toolResults) ? event.toolResults.map((message) => normalizer.normalizeMessage(message, stripHints)) : event.toolResults,
      });
    } else if (event.type === "agent_end") {
      events.push({
        type: event.type,
        willRetry: event.willRetry,
        messages: Array.isArray(event.messages) ? event.messages.map((message) => normalizer.normalizeMessage(message, stripHints)) : event.messages,
      });
    }
  }
  return events;
}

export function stripHintBlocksFromRequests(run) {
  return normalizedProviderRequests(run, true);
}

export function findHintBlocksInRequest(run, requestIndex) {
  const request = run.providerRequests[requestIndex];
  if (!request || !Array.isArray(request.messages)) return [];
  const found = [];
  for (const message of request.messages) {
    if (message?.role !== "toolResult") continue;
    const hints = hintBlocks(message.content);
    if (hints.length > 0) found.push({ toolName: message.toolName, isError: message.isError, hints });
  }
  return found;
}

export function realPytestPath() {
  const candidates = [
    process.env.PI_MODULATOR_REAL_PYTEST,
    "/tmp/pi-mod-pytest-venv/bin/pytest",
    "/usr/bin/pytest",
    "/usr/local/bin/pytest",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}
