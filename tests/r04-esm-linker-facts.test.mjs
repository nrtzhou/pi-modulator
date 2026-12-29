import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
import { runT03, runT03BaselineAndLoaded } from "./t03-harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

function writeRaw(project, relativePath, text) {
  const full = join(project.projectDir, relativePath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, text);
}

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

function assertNoHint(baseline, loaded, label = "") {
  assert.equal(baseline.status, 0, `${label}: ${baseline.stderr}`);
  assert.equal(loaded.status, 0, `${label}: ${loaded.stderr}`);
  assert.equal(contextEditEntries(baseline).length, 0, label);
  assert.equal(contextEditEntries(loaded).length, 0, label);
  assert.equal(finalAssistantText(baseline), QUESTION, label);
  assert.equal(finalAssistantText(loaded), QUESTION, label);
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true), label);
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline), label);
}

test("R04 esm-linker-facts: real Node missing ESM named export reports the seen target and exported names", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
    writeRaw(project, "src/util.mjs", "export const util = 1;\nexport function helper() {\n  return util;\n}\n");
    writeRaw(project, "src/esm.mjs", "import { nope } from './util.mjs';\nconsole.log(nope);\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/util.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node src/esm.mjs" } }] },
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
    assert.match(blocks[0].text, /does not provide an export named 'nope'/);
    const hint = blocks[1].text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(hint.includes("src/util.mjs"));
    assert.ok(hint.includes("nope"));
    assert.ok(hint.includes("util"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    for (let index = 0; index < 3; index += 1) assert.equal(findHintBlocksInRequest(loaded, index).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("R04 esm-linker-facts: real Node named export failure against a seen CommonJS module reports its seen static exports", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
    writeRaw(project, "pkg/c.cjs", "module.exports = { a: 1, b: 2 };\n");
    writeRaw(project, "src/cjs.mjs", "import { missing } from '../pkg/c.cjs';\nconsole.log(missing);\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "pkg/c.cjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node src/cjs.mjs" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /Named export 'missing' not found/);
    const hint = blocks[1].text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(hint.includes("pkg/c.cjs"));
    assert.ok(hint.includes("CommonJS"));
    assert.ok(hint.includes("missing"));
    assert.ok(hint.includes("a"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("R04 esm-linker-facts: real Node unexported package subpath reports the seen package.json exports map", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeRaw(
      project,
      "package.json",
      JSON.stringify({ name: "app", type: "module", exports: { ".": "./src/ok.mjs", "./util": "./src/util.mjs" } }),
    );
    writeRaw(project, "src/ok.mjs", "export const ok = 1;\n");
    writeRaw(project, "src/util.mjs", "export const util = 1;\n");
    writeRaw(project, "src/use.mjs", "import { x } from 'app/secret';\nconsole.log(x);\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node src/use.mjs" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /ERR_PACKAGE_PATH_NOT_EXPORTED/);
    const hint = blocks[1].text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(hint.includes("package.json"));
    assert.ok(hint.includes("./secret"));
    assert.ok(hint.includes("./util"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("R04 esm-linker-facts: real Node bare self-reference named export failure resolves through the seen ancestor exports map", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeRaw(
      project,
      "package.json",
      JSON.stringify({ name: "app", type: "module", exports: { ".": "./src/util.mjs" } }),
    );
    writeRaw(project, "src/util.mjs", "export const util = 1;\n");
    writeRaw(project, "src/a.mjs", "import { nope } from 'app';\nconsole.log(nope);\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/util.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node src/a.mjs" } }] },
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
    assert.ok(hint.includes("src/util.mjs"));
    assert.ok(hint.includes("nope"));
    assert.ok(hint.includes("util"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
  } finally {
    project.cleanup();
  }
});

function namedExportCase(project, importerUrlPath, specifier, exportName, commonJs = false) {
  if (commonJs) {
    return `file://${importerUrlPath}:1\nimport { ${exportName} } from '${specifier}';\nSyntaxError: Named export '${exportName}' not found. The requested module '${specifier}' is a CommonJS module.\n`;
  }
  return `file://${importerUrlPath}:1\nimport { ${exportName} } from '${specifier}';\nSyntaxError: The requested module '${specifier}' does not provide an export named '${exportName}'\n`;
}

function assertSilent(baseline, loaded, label) {
  assert.equal(baseline.status, 0, `${label}: ${baseline.stderr}`);
  assert.equal(loaded.status, 0, `${label}: ${loaded.stderr}`);
  assert.equal(contextEditEntries(baseline).length, 0, label);
  assert.equal(contextEditEntries(loaded).length, 0, label);
  assert.equal(finalAssistantText(baseline), QUESTION, label);
  assert.equal(finalAssistantText(loaded), QUESTION, label);
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true), label);
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline), label);
}

test("R04 esm-linker-facts: bundler config, missing target, already exported name, dynamic mapping and present mapping stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installFakeNode(project);
    const root = project.projectDir;
    writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
    writeRaw(project, "src/util.mjs", "export const util = 1;\nexport const nope = 2;\n");
    writeRaw(project, "bundler/package.json", JSON.stringify({ type: "module" }));
    writeRaw(project, "bundler/tsconfig.json", JSON.stringify({ compilerOptions: { module: "ESNext", moduleResolution: "bundler" } }));
    writeRaw(project, "bundler/src/util.mjs", "export const util = 1;\n");
    writeRaw(project, "dyn/package.json", JSON.stringify({ name: "dyn", type: "module", exports: { "./*": "./src/*.mjs" } }));
    writeRaw(project, "dyn2/package.json", JSON.stringify({ name: "dyn2", type: "module", exports: { "./x": "./src/*.mjs" } }));
    writeRaw(project, "stale/package.json", JSON.stringify({ name: "stale", type: "module", exports: { "./secret": "./src/secret.mjs" } }));
    const bundlerCase = addFakeNodeCase(
      project,
      "bundler-named",
      namedExportCase(project, `${root}/bundler/src/a.mjs`, "./util.mjs", "nope"),
    );
    const missingTargetCase = addFakeNodeCase(
      project,
      "missing-target",
      namedExportCase(project, `${root}/src/a.mjs`, "./unseen.mjs", "nope"),
    );
    const presentCase = addFakeNodeCase(
      project,
      "present",
      namedExportCase(project, `${root}/src/a.mjs`, "./util.mjs", "nope"),
    );
    const dynamicCase = addFakeNodeCase(
      project,
      "dynamic",
      `Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './secret' is not defined by "exports" in ${root}/dyn/package.json imported from ${root}/dyn/src/use.mjs\n`,
    );
    const dynamicValueCase = addFakeNodeCase(
      project,
      "dynamic-value",
      `Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './secret' is not defined by "exports" in ${root}/dyn2/package.json imported from ${root}/dyn2/src/use.mjs\n`,
    );
    const staleCase = addFakeNodeCase(
      project,
      "stale",
      `Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './secret' is not defined by "exports" in ${root}/stale/package.json imported from ${root}/stale/src/use.mjs\n`,
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/util.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "bundler/package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "bundler/tsconfig.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "bundler/src/util.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "dyn/package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "dyn2/package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "stale/package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: bundlerCase } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: missingTargetCase } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: presentCase } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: dynamicCase } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: dynamicValueCase } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: staleCase } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assertSilent(baseline, loaded, "ordinary silence group");
  } finally {
    project.cleanup();
  }
});

test("R04 esm-linker-facts: non-reachable same-name package manifests and non-Node commands are not associated", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installFakeNode(project);
    const root = project.projectDir;
    writeRaw(project, "packages/other/package.json", JSON.stringify({ name: "app", type: "module", exports: { "./util": "./src/util.mjs" } }));
    writeRaw(project, "packages/other/src/util.mjs", "export const util = 1;\n");
    const subpathCase = addFakeNodeCase(
      project,
      "other-manifest",
      `Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './secret' is not defined by "exports" in ${root}/package.json imported from ${root}/src/a.mjs\n`,
    );
    const bareCase = addFakeNodeCase(
      project,
      "other-bare",
      namedExportCase(project, `${root}/src/a.mjs`, "app", "nope"),
    );
    const nonNodeCase = addFakeNodeCase(project, "non-node-output", namedExportCase(project, `${root}/src/a.mjs`, "./util.mjs", "nope"));
    writeRaw(project, "fakebin/cat", "#!/bin/sh\ncat \"$(dirname \"$0\")/../cases/$1\"\nexit 1\n");
    chmodSync(join(root, "fakebin", "cat"), 0o755);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "packages/other/package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "packages/other/src/util.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: subpathCase } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: bareCase } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: `fakebin/cat non-node-output` } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assertSilent(baseline, loaded, "cross-package group");
  } finally {
    project.cleanup();
  }
});

test("R04 esm-linker-facts: real Node directory import reports the seen directory index entry", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
    writeRaw(project, "src/sub/index.mjs", "export const y = 1;\n");
    writeRaw(project, "src/dir.mjs", "import { y } from './sub';\nconsole.log(y);\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/sub/index.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node src/dir.mjs" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /ERR_UNSUPPORTED_DIR_IMPORT/);
    const hint = blocks[1].text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(hint.includes("src/sub"));
    assert.ok(hint.includes("src/sub/index.mjs"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});

function setupFakeNamedHit(project, caseName = "named") {
  installFakeNode(project);
  const root = project.projectDir;
  writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
  writeRaw(project, "src/util.mjs", "export const util = 1;\n");
  writeRaw(project, "cases/other", "ordinary failure\n");
  return addFakeNodeCase(project, caseName, namedExportCase(project, `${root}/src/a.mjs`, "./util.mjs", "nope"));
}

function namedHitResponses(command) {
  return [
    { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
    { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/util.mjs" } }] },
    { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
    { kind: "text", text: QUESTION },
    { kind: "text", text: SENTINEL },
  ];
}

test("R04 esm-linker-facts: untrusted, blocked, rewritten, replaced, redacted, flipped and cancelled evidence stay silent", () => {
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
      const command = setupFakeNamedHit(project);
      const { baseline, loaded } = runT03BaselineAndLoaded(project, {
        responses: namedHitResponses(command),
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

test("R04 esm-linker-facts: invalid evidence does not poison a later verified failure", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const command = setupFakeNamedHit(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/util.mjs" } }] },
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

test("R04 esm-linker-facts: duplicate failure is suppressed, zero duration is valid, and sensitive or invalidated targets stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const command = setupFakeNamedHit(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/util.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const loaded = runT03(project, { responses, interfere: { forceZeroDuration: true } });
    assert.equal(loaded.status, 0, loaded.stderr);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1, "same linker fact delivered only once even with zero duration");
    assert.ok(edits[0].replacement.content.at(-1).text.startsWith(SOURCE_LABEL));
  } finally {
    project.cleanup();
  }

  const sensitiveProject = createProject();
  try {
    const command = setupFakeNamedHit(sensitiveProject);
    writeRaw(sensitiveProject, "src/util.mjs", `export const token = "ghp_${"a".repeat(24)}";\n`);
    const { baseline, loaded } = runT03BaselineAndLoaded(sensitiveProject, { responses: namedHitResponses(command) });
    assertSilent(baseline, loaded, "sensitive target");
  } finally {
    sensitiveProject.cleanup();
  }

  const invalidatedProject = createProject();
  try {
    const command = setupFakeNamedHit(invalidatedProject);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/util.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "write", args: { path: "src/util.mjs", content: "export const util = 1;\n" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(invalidatedProject, { responses });
    assertSilent(baseline, loaded, "invalidated target");
  } finally {
    invalidatedProject.cleanup();
  }
});

test("R04 esm-linker-facts: relative extension mismatch (R03) takes precedence and does not re-report as generic linker facts", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installFakeNode(project);
    const root = project.projectDir;
    writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
    writeRaw(project, "src/b.mjs", "export const b = 1;\n");
    writeRaw(project, "src/util.mjs", "export const util = 1;\n");
    const mixed = addFakeNodeCase(
      project,
      "mixed",
      `file://${root}/src/a.mjs:1\n` +
        `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${root}/src/b' imported from ${root}/src/a.mjs\n` +
        `SyntaxError: The requested module './util.mjs' does not provide an export named 'nope'\n`,
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/b.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/util.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: mixed } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: mixed } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const loaded = runT03(project, { responses });
    assert.equal(loaded.status, 0, loaded.stderr);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1, "only R03 is delivered; the later repeat does not surface R04");
    const hint = edits[0].replacement.content.at(-1).text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(hint.includes("./b"));
    assert.ok(hint.includes("src/b.mjs"));
    assert.ok(!hint.includes("链接失败"));
    assert.ok(!hint.includes("nope"));
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
    assert.equal(turnEnds.length, 5);
    assert.equal(edits[0].targetId, turnEnds[3].toolResultEntryIds[0]);
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});

test("R04 esm-linker-facts: real Node named export failure against a dynamic seen CommonJS module reports the CommonJS shape", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeRaw(project, "package.json", JSON.stringify({ type: "module" }));
    writeRaw(project, "pkg/dynamic.cjs", "const values = { a: 1 };\nmodule.exports = values;\n");
    writeRaw(project, "src/cjs.mjs", "import { missing } from '../pkg/dynamic.cjs';\nconsole.log(missing);\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "pkg/dynamic.cjs" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node src/cjs.mjs" } }] },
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
    assert.ok(hint.includes("pkg/dynamic.cjs"));
    assert.ok(hint.includes("CommonJS"));
    assert.ok(hint.includes("missing"));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
  } finally {
    project.cleanup();
  }
});
