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
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { installWebMobileStubs } from "./web-mobile-fixture.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const tool = (command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] });

function assertSilentParity(baseline, loaded) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(contextEditEntries(loaded).length, 0);
  assert.equal(finalAssistantText(baseline), QUESTION);
  assert.equal(finalAssistantText(loaded), QUESTION);
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
}

test("F18/F19/F20: untrusted project does not deliver any of the three diagnostics", () => {
  assertPiBaseline();
  const project = createProject();
  installWebMobileStubs(project);
  try {
    const responses = [
      tool("next build"),
      tool("expo install --check"),
      tool("flutter analyze"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, untrusted: true });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

for (const [ruleId, requestedCommand, rewrittenCommand, hint] of [
  ["F18", "next build", "next build --turbo", F18_HINT],
  ["F19", "expo install --check", "expo install --check --fix", F19_HINT],
  ["F20", "flutter analyze", "flutter analyze --no-fatal-infos", F20_HINT],
]) {
  test(`${ruleId}: rewritten execution arguments fail verification and do not poison a later valid run`, () => {
    assertPiBaseline();
    const project = createProject();
    installWebMobileStubs(project);
    try {
      const responses = [
        tool(requestedCommand),
        tool(requestedCommand),
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ];
      const { baseline, loaded } = runBaselineAndLoaded(project, {
        responses,
        interfere: { rewriteCommand: rewrittenCommand, rewriteOnce: true },
      });
      assert.equal(baseline.status, 0, baseline.stderr);
      assert.equal(loaded.status, 0, loaded.stderr);
      assert.equal(baseline.providerRequests.length, 3);
      assert.equal(loaded.providerRequests.length, 3);
      assert.equal(finalAssistantText(baseline), QUESTION);
      assert.equal(finalAssistantText(loaded), QUESTION);
      assert.equal(contextEditEntries(baseline).length, 0);
      const edits = contextEditEntries(loaded);
      assert.equal(edits.length, 1);
      assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: hint });
      const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
      assert.equal(probeResults.length, 2);
      assert.equal(probeResults[0].input.command, rewrittenCommand);
      assert.equal(probeResults[1].input.command, requestedCommand);
      const loadedTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
      assert.equal(edits[0].targetId, loadedTurnEnds[1].toolResultEntryIds[0]);
      assert.notEqual(edits[0].targetId, loadedTurnEnds[0].toolResultEntryIds[0]);
      assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
      assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
    } finally {
      project.cleanup();
    }
  });
}

test("F18/F19/F20: redacted result details are rejected for all three diagnostics", () => {
  assertPiBaseline();
  const project = createProject();
  installWebMobileStubs(project);
  try {
    const responses = [
      tool("next build"),
      tool("expo install --check"),
      tool("flutter analyze"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      order: ["interfere", "product"],
      interfere: { redactDetails: true },
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F18/F19/F20: sensitive content in original results suppresses the whole draft for all three diagnostics", () => {
  assertPiBaseline();
  const project = createProject();
  installWebMobileStubs(project);
  try {
    const responses = [
      tool("next build --sensitive"),
      tool("expo install --check --sensitive"),
      tool("flutter analyze --sensitive"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F18 next-client-hook: host-timed-out command execution is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  installWebMobileStubs(project);
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "next build", timeout: 1 } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: { NEXT_STUB_SLEEP: "5" } });
    assertSilentParity(baseline, loaded);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.isError, true);
    assert.equal(probeResult.structuredContent, undefined);
    assert.match(probeResult.content?.[0]?.text ?? "", /Command timed out after 1 seconds/);
  } finally {
    project.cleanup();
  }
});
