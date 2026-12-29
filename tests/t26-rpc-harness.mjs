import { spawn } from "node:child_process";
import { baseEnv, buildPiArgs, readJsonLines, runLogPaths } from "./t26-harness.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findSince(list, from, predicate) {
  for (let index = from; index < list.length; index += 1) {
    if (predicate(list[index])) return list[index];
  }
  return undefined;
}

class RpcSession {
  constructor(project, options) {
    const { id, providerLog, probeLog } = runLogPaths(project, options);
    this.scriptFile = options.scriptFile ?? project.writeScript(options.responses ?? [], `provider-script-${id}.json`);
    this.providerLog = providerLog;
    this.probeLog = probeLog;
    this.events = [];
    this.responses = new Map();
    this.waiters = [];
    this.stderr = "";
    this.stdoutBuffer = "";
    this.protocolError = null;
    this.requestCounter = 0;
    this.cliArgs = buildPiArgs(project, options);
    this.cliArgs.push("--mode", "rpc");
    const env = baseEnv(project, {
      PI_MOD_PROVIDER_SCRIPT_FILE: this.scriptFile,
      PI_MOD_PROVIDER_LOG: providerLog,
      PI_MOD_PROBE_LOG: probeLog,
      ...(options.env ?? {}),
    });
    this.child = spawn("pi", this.cliArgs, { cwd: options.cwd ?? project.projectDir, env, stdio: ["pipe", "pipe", "pipe"] });
    this.exitPromise = new Promise((resolve) => {
      this.child.on("exit", (code, signal) => resolve({ code, signal }));
    });
    this.child.stdout.on("data", (chunk) => this.consumeStdout(chunk));
    this.child.stderr.on("data", (chunk) => {
      this.stderr += chunk.toString();
    });
  }

  consumeStdout(chunk) {
    this.stdoutBuffer += chunk.toString();
    let newline = this.stdoutBuffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.stdoutBuffer.slice(0, newline).replace(/\r$/, "");
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      newline = this.stdoutBuffer.indexOf("\n");
      if (!line.trim()) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch (error) {
        this.protocolError = error;
        continue;
      }
      this.record(record);
    }
  }

  record(record) {
    this.events.push(record);
    if (record.type === "response" && typeof record.id === "string") this.responses.set(record.id, record);
    for (const waiter of [...this.waiters]) {
      if (waiter.from > this.events.length - 1) continue;
      const found = findSince(this.events, waiter.from, waiter.predicate);
      if (found === undefined) continue;
      this.waiters.splice(this.waiters.indexOf(waiter), 1);
      clearTimeout(waiter.timer);
      waiter.resolve(found);
    }
  }

  waitForEvent(predicate, options = {}) {
    const from = options.from ?? 0;
    const found = findSince(this.events, from, predicate);
    if (found !== undefined) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const waiter = {
        from,
        predicate,
        resolve,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(new Error(`RPC wait timed out after ${options.timeoutMs ?? 15000}ms`));
        }, options.timeoutMs ?? 15000),
      };
      this.waiters.push(waiter);
    });
  }

  request(record, timeoutMs = 15000) {
    const idValue = record.id ?? `auto-${(this.requestCounter += 1)}`;
    this.child.stdin.write(`${JSON.stringify({ ...record, id: idValue })}\n`);
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const check = () => {
        if (this.responses.has(idValue)) {
          resolve(this.responses.get(idValue));
          return;
        }
        if (this.protocolError) {
          reject(this.protocolError);
          return;
        }
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`RPC response timed out for ${idValue}`));
          return;
        }
        setTimeout(check, 25);
      };
      check();
    });
  }

  async promptAndWait(message, idValue) {
    const start = this.events.length;
    const response = await this.request({ id: idValue, type: "prompt", message });
    await this.waitForEvent((event) => event.type === "agent_settled", { from: start });
    return { response, events: this.events.slice(start) };
  }

  async close() {
    if (this.child.exitCode === null && this.child.signalCode === null) {
      try {
        this.child.stdin.end();
      } catch {
        // Ignore a closed stdin; the exit wait below terminates the child if needed.
      }
      const exited = await Promise.race([this.exitPromise.then(() => true), sleep(5000).then(() => false)]);
      if (!exited) {
        this.child.kill("SIGTERM");
        const terminated = await Promise.race([this.exitPromise.then(() => true), sleep(1000).then(() => false)]);
        if (!terminated) this.child.kill("SIGKILL");
        await Promise.race([this.exitPromise, sleep(1000)]);
      }
    }
    const exit = await Promise.race([this.exitPromise, sleep(500).then(() => ({ code: this.child.exitCode, signal: this.child.signalCode }))]);
    this.closed = { exitCode: exit.code, signal: exit.signal, stderr: this.stderr };
    return this.closed;
  }
}

export async function runT26Rpc(project, options, scriptFn) {
  const session = new RpcSession(project, options);
  let result;
  try {
    result = await scriptFn({
      events: session.events,
      responses: session.responses,
      providerLog: session.providerLog,
      probeLog: session.probeLog,
      scriptFile: session.scriptFile,
      cliArgs: session.cliArgs,
      request: (record, timeoutMs) => session.request(record, timeoutMs),
      send: (record) => session.child.stdin.write(`${JSON.stringify(record)}\n`),
      waitForEvent: (predicate, waitOptions) => session.waitForEvent(predicate, waitOptions),
      promptAndWait: (message, idValue) => session.promptAndWait(message, idValue),
      eventsSince: (from) => session.events.slice(from),
    });
  } finally {
    await session.close();
  }
  return {
    ...(result ?? {}),
    exitCode: session.closed.exitCode,
    signal: session.closed.signal,
    stderr: session.closed.stderr,
    events: session.events,
    responses: [...session.responses.values()],
    providerRequests: readJsonLines(session.providerLog).filter((record) => record.kind === "request"),
    probeRecords: readJsonLines(session.probeLog),
  };
}
