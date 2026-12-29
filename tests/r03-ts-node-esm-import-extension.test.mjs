import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./harness.mjs";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  SOURCE_LABEL,
} from "./harness.mjs";
import { createT03ProjectFiles, runT03, runT03BaselineAndLoaded } from "./t03-harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

test("R03 ts-node-esm-import-extension: real Node ESM extensionless relative import reports the seen target extension", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(project.projectDir, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(join(srcDir, "a.mjs"), "import { b } from './b';\nconsole.log(b);\n");
    writeFileSync(join(srcDir, "b.mjs"), "export const b = 1;\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/b.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node src/a.mjs" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 4);
    assert.equal(loaded.providerRequests.length, 4);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /ERR_MODULE_NOT_FOUND/);
    const hint = blocks[1].text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(hint.includes("./b"));
    assert.ok(hint.includes("src/b.mjs"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    for (let index = 0; index < 3; index += 1) {
      assert.equal(findHintBlocksInRequest(loaded, index).length, 0);
    }
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

function installRealTsc(project) {
  const tscPath = join(repoRoot, "node_modules", "typescript", "bin", "tsc");
  const wrapper = join(project.binDir, "tsc");
  writeFileSync(wrapper, `#!/bin/sh\nexec node '${tscPath}' "$@"\n`);
  chmodSync(wrapper, 0o755);
}

test("R03 ts-node-esm-import-extension: real tsc NodeNext TS2835 extensionless relative import reports the seen TS target", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installRealTsc(project);
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(project.projectDir, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(
      join(project.projectDir, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true } }),
    );
    writeFileSync(join(srcDir, "a.ts"), "import { b } from './b';\nconsole.log(b);\n");
    writeFileSync(join(srcDir, "b.ts"), "export const b = 1;\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "tsconfig.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/b.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "tsc -p tsconfig.json" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 5);
    assert.equal(loaded.providerRequests.length, 5);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /error TS2835/);
    const hint = blocks[1].text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(hint.includes("./b"));
    assert.ok(hint.includes("src/b.ts"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 1);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

function installFakeNode(project) {
  const fakeDir = join(project.projectDir, "fakebin");
  const casesDir = join(project.projectDir, "cases");
  mkdirSync(fakeDir, { recursive: true });
  mkdirSync(casesDir, { recursive: true });
  const script = join(fakeDir, "node");
  writeFileSync(script, `#!/bin/sh\ncat "$(dirname "$0")/../cases/$1"\nexit 1\n`);
  chmodSync(script, 0o755);
}

function addFakeNodeCase(project, name, text) {
  writeFileSync(join(project.projectDir, "cases", name), text);
  return `fakebin/node ${name}`;
}

function writeRaw(project, relativePath, text) {
  const full = join(project.projectDir, relativePath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, text);
}

function assertNoHint(baseline, loaded) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(contextEditEntries(loaded).length, 0);
  assert.equal(finalAssistantText(baseline), QUESTION);
  assert.equal(finalAssistantText(loaded), QUESTION);
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
}

test("R03 ts-node-esm-import-extension: bare packages, bundler resolution, legal resolution, missing or ambiguous targets stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installFakeNode(project);
    const root = project.projectDir;
    writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
    writeRaw(project, "left-pad.ts", "export const x = 1;\n");
    writeRaw(project, "src/b.ts", "export const b = 1;\n");
    writeRaw(project, "src/valid.mjs", "export const valid = 1;\n");
    writeRaw(project, "src/dual/b.ts", "export const b = 1;\n");
    writeRaw(project, "src/dual/b.js", "export const b = 1;\n");
    writeRaw(project, "bundler/package.json", JSON.stringify({ type: "module" }));
    writeRaw(
      project,
      "bundler/tsconfig.json",
      JSON.stringify({ compilerOptions: { module: "ESNext", moduleResolution: "bundler" } }),
    );
    writeRaw(project, "bundler/src/b.ts", "export const b = 1;\n");
    const bare = addFakeNodeCase(project, "bare", `Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'left-pad' imported from ${root}/src/a.mjs\n`);
    const bundler = addFakeNodeCase(
      project,
      "bundler",
      `bundler/src/a.ts(1,19): error TS2835: Relative import paths need explicit file extensions in ECMAScript imports when '--moduleResolution' is 'node16' or 'nodenext'. Did you mean './b.js'?\n` +
        `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${root}/bundler/src/b' imported from ${root}/bundler/src/a.mjs\n`,
    );
    const legal = addFakeNodeCase(
      project,
      "legal",
      `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${root}/src/b.ts' imported from ${root}/src/a.mjs\n`,
    );
    const missing = addFakeNodeCase(
      project,
      "missing",
      `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${root}/src/absent' imported from ${root}/src/a.mjs\n`,
    );
    const ambiguous = addFakeNodeCase(
      project,
      "ambiguous",
      `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${root}/src/dual/b' imported from ${root}/src/dual/a.mjs\n`,
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "left-pad.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/b.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/dual/b.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/dual/b.js" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "bundler/package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "bundler/tsconfig.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "bundler/src/b.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: bare } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: bundler } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: legal } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: missing } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: ambiguous } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node src/valid.mjs" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assertNoHint(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("R03 ts-node-esm-import-extension: missing Node ESM config evidence keeps the relative import error silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installFakeNode(project);
    const root = project.projectDir;
    writeRaw(project, "src/b.ts", "export const b = 1;\n");
    const hit = addFakeNodeCase(
      project,
      "noconfig",
      `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${root}/src/b' imported from ${root}/src/a.mjs\n`,
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/b.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: hit } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assertNoHint(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

function setupFakeEsmHit(project, caseName = "hit") {
  installFakeNode(project);
  const root = project.projectDir;
  writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
  writeRaw(project, "src/b.mjs", "export const b = 1;\n");
  writeRaw(project, "cases/other", "ordinary failure\n");
  return addFakeNodeCase(
    project,
    caseName,
    `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${root}/src/b' imported from ${root}/src/a.mjs\n`,
  );
}

function esmHitResponses(command) {
  return [
    { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
    { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/b.mjs" } }] },
    { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
    { kind: "text", text: QUESTION },
    { kind: "text", text: SENTINEL },
  ];
}

test("R03 ts-node-esm-import-extension: untrusted, blocked, rewritten, replaced, redacted, flipped and cancelled evidence stay silent", () => {
  assertPiBaseline();
  const scenarios = [
    { name: "untrusted", options: { untrusted: true } },
    { name: "blocked", options: { interfere: { blockToolCall: true } } },
    { name: "rewritten", options: { interfere: { rewriteBashCommand: "fakebin/node other" } } },
    { name: "replaced blocks", options: { interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED" }] } } },
    { name: "redacted details", options: { interfere: { redactDetails: true } } },
    { name: "flipped error", options: { interfere: { flipIsError: true } } },
    { name: "cancelled", options: { interfere: { abortInToolResult: true } } },
  ];
  for (const scenario of scenarios) {
    const project = createProject();
    try {
      const command = setupFakeEsmHit(project);
      const { baseline, loaded } = runT03BaselineAndLoaded(project, {
        responses: esmHitResponses(command),
        ...scenario.options,
      });
      assert.equal(baseline.status, 0, `${scenario.name}: ${baseline.stderr}`);
      assert.equal(loaded.status, 0, `${scenario.name}: ${loaded.stderr}`);
      assert.equal(contextEditEntries(baseline).length, 0, scenario.name);
      assert.equal(contextEditEntries(loaded).length, 0, scenario.name);
      const expectedFinal = scenario.name === "cancelled" ? finalAssistantText(baseline) : QUESTION;
      assert.equal(finalAssistantText(loaded), expectedFinal, scenario.name);
      assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true), scenario.name);
    } finally {
      project.cleanup();
    }
  }
});

test("R03 ts-node-esm-import-extension: invalid evidence does not poison a later verified failure", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const command = setupFakeEsmHit(project);
    writeRaw(project, "cases/other", "ordinary failure\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/b.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const loaded = runT03(project, {
      responses,
      interfere: { rewriteBashCommand: "fakebin/node other", rewriteOnce: true },
    });
    assert.equal(loaded.status, 0, loaded.stderr);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
    assert.equal(turnEnds.length, 4);
    assert.equal(edits[0].targetId, turnEnds[3].toolResultEntryIds[0]);
    assert.ok(edits[0].replacement.content.at(-1).text.startsWith(SOURCE_LABEL));
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});

test("R03 ts-node-esm-import-extension: duplicate failure is suppressed, zero duration remains valid, and sensitive target evidence stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const command = setupFakeEsmHit(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/b.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const loaded = runT03(project, { responses, interfere: { forceZeroDuration: true } });
    assert.equal(loaded.status, 0, loaded.stderr);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1, "same failure fact delivered only once even with zero duration");
    assert.ok(edits[0].replacement.content.at(-1).text.startsWith(SOURCE_LABEL));
    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result" && record.toolName === "bash");
    assert.equal(probeResults.length, 2);
    assert.equal(probeResults[0].isError, true);
  } finally {
    project.cleanup();
  }

  const sensitiveProject = createProject();
  try {
    const command = setupFakeEsmHit(sensitiveProject);
    writeRaw(sensitiveProject, "src/b.mjs", `export const token = "ghp_${"a".repeat(24)}";\n`);
    const { baseline, loaded } = runT03BaselineAndLoaded(sensitiveProject, { responses: esmHitResponses(command) });
    assertNoHint(baseline, loaded);
  } finally {
    sensitiveProject.cleanup();
  }
});

test("R03 ts-node-esm-import-extension: wrong explicit extension uses the seen importer source and reports the seen target mismatch", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installFakeNode(project);
    const root = project.projectDir;
    writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
    writeRaw(
      project,
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true } }),
    );
    writeRaw(project, "src/a.ts", "import { b } from './b.ts';\nconsole.log(b);\n");
    writeRaw(project, "src/b.js", "export const b = 1;\n");
    const command = addFakeNodeCase(
      project,
      "wrongext",
      "src/a.ts(1,19): error TS2835: Relative import paths need explicit file extensions in ECMAScript imports when '--moduleResolution' is 'node16' or 'nodenext'. Did you mean './b.js'?\n",
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "tsconfig.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/a.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/b.js" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const hint = edits[0].replacement.content.at(-1).text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(hint.includes("./b.ts"));
    assert.ok(hint.includes("src/b.js"));
    assert.ok(hint.includes("不一致"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
  } finally {
    project.cleanup();
  }
});

test("R03 ts-node-esm-import-extension: TS2834 without a suggested path uses the seen importer line and seen directory index target", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installFakeNode(project);
    writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
    writeRaw(
      project,
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true } }),
    );
    writeRaw(project, "src/a.ts", "import { y } from './sub';\nconsole.log(y);\n");
    writeRaw(project, "src/sub/index.ts", "export const y = 1;\n");
    const command = addFakeNodeCase(
      project,
      "ts2834",
      "src/a.ts(1,19): error TS2834: Relative import paths need explicit file extensions in ECMAScript imports when '--moduleResolution' is 'node16' or 'nodenext'. Consider adding an extension to the import path.\n",
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "tsconfig.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/a.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/sub/index.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const hint = edits[0].replacement.content.at(-1).text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(hint.includes("./sub"));
    assert.ok(hint.includes("src/sub/index.ts"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
  } finally {
    project.cleanup();
  }
});
