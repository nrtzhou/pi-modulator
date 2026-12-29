import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { repoRoot } from "./harness.mjs";

test("package manifest exposes only the single Pi TypeScript extension entry and wildcard host peer dependency", () => {
  const manifest = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  assert.deepEqual(manifest.pi, { extensions: ["./extensions/pi-modulator.ts"] });
  assert.equal(existsSync(join(repoRoot, "extensions", "pi-modulator.ts")), true);
  assert.deepEqual(manifest.peerDependencies, { "@earendil-works/pi-coding-agent": "*" });
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.optionalDependencies, undefined);
  assert.equal(manifest.bundleDependencies, undefined);
  assert.equal(manifest.pi.skills, undefined);
  assert.equal(manifest.pi.tools, undefined);
  assert.equal(manifest.pi.commands, undefined);
  assert.equal(manifest.pi.prompts, undefined);
});

function runtimeSourceFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...runtimeSourceFiles(full));
    else if (name.endsWith(".ts")) files.push(full);
  }
  return files;
}

test("runtime extension source uses no filesystem, process, network, upstream runtime, commands, or continuation APIs", () => {
  const files = [join(repoRoot, "extensions", "pi-modulator.ts"), ...runtimeSourceFiles(join(repoRoot, "src"))];
  const forbidden = [
    /from\s+["']node:(?:fs|child_process|net|http|https|dns|os|worker_threads|cluster)["']/,
    /\/data\/modulator|@pathguided/,
    /\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(/,
    /\bregisterTool\s*\(|\bregisterCommand\s*\(|\bsendMessage\s*\(|\bsendUserMessage\s*\(|\bsetActiveTools\s*\(|\bappendSystemPrompt\b/,
    /\bcontinue\s*:\s*true\b/,
  ];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const pattern of forbidden) assert.doesNotMatch(source, pattern, `${file} matched ${pattern}`);
  }
});
