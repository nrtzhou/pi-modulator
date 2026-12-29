#!/usr/bin/env node
const path = require("node:path");

const map = JSON.parse(process.env.T05_STUB_MAP || "{}");
const key = [path.basename(process.argv[1] || ""), ...process.argv.slice(2)].join(" ");
const entry = map[key];
const sleepMs = Number(process.env.T05_STUB_SLEEP_MS || 0);
if (sleepMs > 0) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, sleepMs);
}
if (!entry) {
  process.stderr.write(`t05 stub: no entry for ${key}\n`);
  process.exit(97);
}
if (entry.stderr) process.stderr.write(entry.stderr);
process.stdout.write(entry.output || "");
process.exit(typeof entry.exitCode === "number" ? entry.exitCode : 0);
