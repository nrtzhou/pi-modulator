import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
} from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import { runPairedWithReset } from "./t11-helpers.mjs";
import {
  QUESTION,
  SENTINEL,
  editCall,
  expoPackageJson,
  readCall,
  writeCall,
  writeFixtureFiles,
} from "./e18-e20-helpers.mjs";
import { buildExpoNativeDependencyHint, E18_RULE_ID, E18_UPSTREAM_ID } from "../src/rules/expo-native-dependency.ts";

const MODIFIED_PATH = "apps/mobile/package.json";
const MODIFIED_BEFORE = expoPackageJson({
  name: "mobile",
  dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.0" },
});
const MODIFIED_OLD = '    "expo-camera": "~17.0.0"';
const MODIFIED_NEW = '    "expo-camera": "~17.0.1"';

const ADDED_PATH = "apps/added/package.json";
const ADDED_BEFORE = expoPackageJson({
  name: "added",
  dependencies: { expo: "~55.0.0", "react-native": "0.83.1" },
});
const ADDED_OLD = '    "react-native": "0.83.1"';
const ADDED_NEW = '    "react-native": "0.83.1",\n    "expo-location": "~18.0.0"';

function setupHitFiles(project) {
  writeFixtureFiles(project, {
    [MODIFIED_PATH]: MODIFIED_BEFORE,
    [ADDED_PATH]: ADDED_BEFORE,
  });
}

test("E18 expo-native-dependency: confirmed Expo app dependency change and addition deliver bounded hints", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      readCall(MODIFIED_PATH),
      editCall(MODIFIED_PATH, MODIFIED_OLD, MODIFIED_NEW),
      readCall(ADDED_PATH),
      editCall(ADDED_PATH, ADDED_OLD, ADDED_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, setupHitFiles, { responses });
    const modifiedHint = buildExpoNativeDependencyHint(MODIFIED_PATH, ["expo-camera"]);
    const addedHint = buildExpoNativeDependencyHint(ADDED_PATH, ["expo-location"]);
    assert.notEqual(modifiedHint, addedHint);
    const edits = assertHintDeliveries(baseline, loaded, [modifiedHint, addedHint]);
    assert.equal(E18_RULE_ID, "E18");
    assert.equal(E18_UPSTREAM_ID, "expo-native-dependency");
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(Buffer.byteLength(modifiedHint, "utf8") <= 256, true);
    assert.equal(Buffer.byteLength(addedHint, "utf8") <= 256, true);
    assert.match(modifiedHint, /^\[pi-modulator · 观察，非工具原文\]/);
    assert.match(modifiedHint, /expo-camera/);
    assert.match(modifiedHint, /apps\/mobile\/package\.json/);
    assert.equal(modifiedHint.includes("17.0.0"), false);
    assert.equal(modifiedHint.includes("17.0.1"), false);
    assert.equal(modifiedHint.includes("不兼容"), false);
    assert.equal(edits.length, 2);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.equal(edits[0].replacement.content[0].text, `Successfully replaced 1 block(s) in ${MODIFIED_PATH}.`);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: modifiedHint });
    assert.deepEqual(edits[1].replacement.content.at(-1), { type: "text", text: addedHint });
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[1].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[3].toolResultEntryIds[0]);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults[1].isError, false);
    assert.equal(toolResults[3].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 2);
    assert.equal(findHintBlocksInRequest(baseline, 4).length, 0);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
    assert.match(readFileSync(join(project.projectDir, MODIFIED_PATH), "utf8"), /"expo-camera": "~17\.0\.1"/);
  } finally {
    project.cleanup();
  }
});

const SILENT_CASES = [
  {
    path: "apps/dev/package.json",
    before: expoPackageJson({
      name: "dev",
      dependencies: { expo: "~55.0.0", "react-native": "0.83.1" },
      devDependencies: { typescript: "5.9.3" },
    }),
    oldText: '    "typescript": "5.9.3"',
    newText: '    "typescript": "5.9.3",\n    "expo-camera": "~17.0.1"',
  },
  {
    path: "apps/excluded/package.json",
    before: expoPackageJson({
      name: "excluded",
      dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.0" },
      expo: { install: { exclude: ["expo-camera"] } },
    }),
    oldText: '    "expo-camera": "~17.0.0"',
    newText: '    "expo-camera": "~17.0.1"',
  },
  {
    path: "apps/custom/package.json",
    before: expoPackageJson({
      name: "custom",
      dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-custom": "~1.0.0" },
    }),
    oldText: '    "expo-custom": "~1.0.0"',
    newText: '    "expo-custom": "~1.0.1"',
  },
  {
    path: "apps/not-expo/package.json",
    before: expoPackageJson({
      name: "not-expo",
      dependencies: { "react-native": "0.83.1", "expo-camera": "~17.0.0" },
    }),
    oldText: '    "expo-camera": "~17.0.0"',
    newText: '    "expo-camera": "~17.0.1"',
  },
  {
    path: "apps/workspace/package.json",
    before: expoPackageJson({
      name: "workspace",
      dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.0" },
    }),
    oldText: '    "expo-camera": "~17.0.0"',
    newText: '    "expo-camera": "workspace:~17.0.1"',
  },
  {
    path: "apps/unrelated/package.json",
    before: expoPackageJson({
      name: "unrelated",
      dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.0" },
    }),
    oldText: '  "name": "unrelated"',
    newText: '  "name": "renamed"',
  },
];

test("E18 expo-native-dependency: dev dependencies, exclusions, unsupported modules, non-Expo apps and non-semver versions stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const files = Object.fromEntries(SILENT_CASES.map((item) => [item.path, item.before]));
    const responses = [
      ...SILENT_CASES.flatMap((item) => [readCall(item.path), editCall(item.path, item.oldText, item.newText)]),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, (proj) => writeFixtureFiles(proj, files), { responses });
    assertSilentRun(baseline, loaded);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults.length, SILENT_CASES.length * 2);
    for (let index = 0; index < toolResults.length; index += 1) {
      assert.equal(toolResults[index].isError, false, `expected successful ${toolResults[index].toolName} at ${index}`);
    }
    for (const item of SILENT_CASES) {
      assert.match(readFileSync(join(project.projectDir, item.path), "utf8"), /"/);
    }
  } finally {
    project.cleanup();
  }
});

test("E18 expo-native-dependency: untrusted project, redacted details, whole-file writes, existing diagnostics and unknown intermediate writes stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const hitResponses = [
      readCall(MODIFIED_PATH),
      editCall(MODIFIED_PATH, MODIFIED_OLD, MODIFIED_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const untrusted = runPairedWithReset(project, setupHitFiles, { responses: hitResponses, untrusted: true });
    assertSilentRun(untrusted.baseline, untrusted.loaded);

    const redacted = runPairedWithReset(project, setupHitFiles, {
      responses: hitResponses,
      order: ["interfere", "product"],
      interfere: { redactDetails: true },
    });
    assertSilentRun(redacted.baseline, redacted.loaded);

    const existingDiagnostic = runPairedWithReset(project, setupHitFiles, {
      responses: hitResponses,
      order: ["interfere", "product"],
      interfere: { appendResultBlock: "expo-native-dependency: native runtime dependency changed" },
    });
    assertSilentRun(existingDiagnostic.baseline, existingDiagnostic.loaded);

    const after = MODIFIED_BEFORE.replace(MODIFIED_OLD, MODIFIED_NEW);
    const writeResponses = [
      readCall(MODIFIED_PATH),
      writeCall(MODIFIED_PATH, after),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const wholeWrite = runPairedWithReset(project, setupHitFiles, { responses: writeResponses });
    assertSilentRun(wholeWrite.baseline, wholeWrite.loaded);
    assert.equal(wholeWrite.loaded.probeRecords.filter((record) => record.kind === "tool_result")[1].isError, false);

    const unknownWriteResponses = [
      readCall(MODIFIED_PATH),
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'note\\n' > other.txt" } }] },
      editCall(MODIFIED_PATH, MODIFIED_OLD, MODIFIED_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const unknownWrite = runPairedWithReset(project, setupHitFiles, { responses: unknownWriteResponses });
    assertSilentRun(unknownWrite.baseline, unknownWrite.loaded);
    assert.equal(unknownWrite.loaded.probeRecords.filter((record) => record.kind === "tool_result")[2].isError, false);
  } finally {
    project.cleanup();
  }
});
