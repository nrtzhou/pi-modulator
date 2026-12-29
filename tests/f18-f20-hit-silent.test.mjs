import assert from "node:assert/strict";
import test from "node:test";
import { F19_HINT } from "../src/rules/expo-dependency-mismatch.ts";
import { F20_HINT } from "../src/rules/flutter-async-context.ts";
import { F18_HINT } from "../src/rules/next-client-hook.ts";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { installWebMobileStubs } from "./web-mobile-fixture.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const tool = (command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] });

test("F18 next-client-hook: direct build hit, duplicate suppression and workflow parity under real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  installWebMobileStubs(project);
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "next build" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "next build" } }] },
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
    assert.ok(!loaded.stderr.includes("SENTINEL"));
    assert.equal(Buffer.byteLength(F18_HINT, "utf8") <= 256, true);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F18_HINT });
    assert.match(edits[0].replacement.content[0].text, /You're importing a component that needs `useState`\./);
    const loadedTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedTurnEnds[0].toolResultEntryIds[0]);
    assert.equal(loadedTurnEnds[0].toolResults[0].toolName, "bash");
    assert.equal(loadedTurnEnds[0].toolResults[0].isError, true);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 1);
    assert.deepEqual(findHintBlocksInRequest(loaded, 1)[0].hints, [{ type: "text", text: F18_HINT }]);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    assert.equal(findHintBlocksInRequest(baseline, 2).length, 0);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F19 expo-dependency-mismatch: install check hit and duplicate suppression under real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  installWebMobileStubs(project);
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "expo install --check" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "expo install --check" } }] },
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
    assert.equal(Buffer.byteLength(F19_HINT, "utf8") <= 256, true);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F19_HINT });
    assert.match(edits[0].replacement.content[0].text, /react-native@0\.80\.0 - expected version: 0\.79\.5/);
    const loadedTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedTurnEnds[0].toolResultEntryIds[0]);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    assert.deepEqual(findHintBlocksInRequest(loaded, 2)[0].hints, [{ type: "text", text: F19_HINT }]);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F20 flutter-async-context: analyzer hit and duplicate suppression under real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  installWebMobileStubs(project);
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "flutter analyze" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "flutter analyze" } }] },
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
    assert.equal(Buffer.byteLength(F20_HINT, "utf8") <= 256, true);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F20_HINT });
    assert.match(edits[0].replacement.content[0].text, /lib\/picker\.dart:52:11 • use_build_context_synchronously/);
    const loadedTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedTurnEnds[0].toolResultEntryIds[0]);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    assert.deepEqual(findHintBlocksInRequest(loaded, 2)[0].hints, [{ type: "text", text: F20_HINT }]);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F18/F19/F20: explicit launchers, doctor and dev output deliver once each and stop at three per user request", () => {
  assertPiBaseline();
  const project = createProject();
  installWebMobileStubs(project);
  try {
    const responses = [
      tool("npx next dev"),
      tool("npx --no-install expo-doctor"),
      tool("fvm dart analyze lib"),
      tool("dart analyze lib"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 5);
    assert.equal(loaded.providerRequests.length, 5);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 3);
    const hints = [F18_HINT, F19_HINT, F20_HINT];
    edits.forEach((edit, index) => {
      assert.deepEqual(edit.replacement.content.at(-1), { type: "text", text: hints[index] });
    });
    const loadedTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedTurnEnds[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, loadedTurnEnds[1].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, loadedTurnEnds[2].toolResultEntryIds[0]);
    assert.equal(edits.some((edit) => edit.targetId === loadedTurnEnds[3].toolResultEntryIds[0]), false);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 3);
    assert.equal(findHintBlocksInRequest(baseline, 4).length, 0);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

const ADJACENT_SILENT_COMMANDS = [
  "next build plain-hook",
  "next build other-error",
  "next build success",
  "next build --help",
  "next lint",
  "npm run build",
  "npx next lint",
  "bun next build",
  "next build && echo done",
  "set -o pipefail; next build | cat",
  "next build $EXTRA",
  "timeout 10 next build",
  "expo install",
  "npx expo install",
  "npm install",
  "expo start",
  "expo-doctor --verbose",
  "expo-doctor --success",
  "expo-doctor --help",
  "expo install --help",
  "expo install --check && echo done",
  "expo-doctor --other-error",
  "flutter analyze --ordinary-mention",
  "flutter analyze --suffix",
  "flutter analyze --no-location",
  "flutter analyze --other-diag",
  "flutter analyze --success-info",
  "flutter test",
  "flutter analyze --help",
  "dart fix",
  "npx dart analyze",
  "flutter analyze && echo done",
  "flutter analyze $MODE",
];

test("F18/F19/F20: adjacent command, output, status and shell-syntax cases stay silent under real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  installWebMobileStubs(project);
  try {
    const responses = [
      ...ADJACENT_SILENT_COMMANDS.map(tool),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: { EXTRA: "", MODE: "" } });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, ADJACENT_SILENT_COMMANDS.length + 1);
    assert.equal(loaded.providerRequests.length, ADJACENT_SILENT_COMMANDS.length + 1);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, ADJACENT_SILENT_COMMANDS.length).length, 0);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, ADJACENT_SILENT_COMMANDS.length);
  } finally {
    project.cleanup();
  }
});
