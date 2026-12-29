import assert from "node:assert/strict";
import test from "node:test";
import { F13_HINT } from "../src/rules/prisma-shadow-database.ts";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
  runPi,
} from "./harness.mjs";
import { installMigrationStubs } from "./migration-fixtures.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

function singleTurnResponses(command, extraCallArgs = {}) {
  return [
    { kind: "toolCalls", calls: [{ name: "bash", args: { command, ...extraCallArgs } }] },
    { kind: "text", text: QUESTION },
    { kind: "text", text: SENTINEL },
  ];
}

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

test("F13 migration diagnostics: untrusted project never delivers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("prisma migrate dev"),
      untrusted: true,
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F15 migration diagnostics: blocked tool call never runs or delivers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("./manage.py makemigrations"),
      interfere: { blockToolCall: true },
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F17 migration diagnostics: cancelled run does not deliver", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("rails db:rollback"),
      interfere: { abortInToolResult: true },
    });
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});

test("F13 migration diagnostics: timed-out execution is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("prisma migrate dev sleep", { timeout: 1 }),
    });
    assertSilentParity(baseline, loaded);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.isError, true);
    assert.equal(probeResult.structuredContent, undefined);
    assert.match(probeResult.content?.[0]?.text ?? "", /Command timed out after 1 seconds/);
  } finally {
    project.cleanup();
  }
});

test("F14 migration diagnostics: final state conflict after observation is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("prisma migrate status"),
      order: ["product", "interfere"],
      interfere: { flipIsError: true },
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F16 migration diagnostics: rewritten execution arguments fail verification", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("rails test"),
      interfere: { rewriteCommand: "rails db:rollback" },
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F13/F14 migration diagnostics: invalid rewritten evidence does not poison a later valid run", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "prisma migrate dev" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "prisma migrate dev" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const baseline = runPi(project, {
      responses,
      product: false,
      interfere: { rewriteCommand: "prisma migrate deploy", rewriteOnce: true },
    });
    const loaded = runPi(project, {
      responses,
      product: true,
      interfere: { rewriteCommand: "prisma migrate deploy", rewriteOnce: true },
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F13_HINT });
    const turns = loaded.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
    assert.equal(edits[0].targetId, turns[1].toolResultEntryIds[0]);
    assert.notEqual(edits[0].targetId, turns[0].toolResultEntryIds[0]);
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});

test("F13 migration diagnostics: truncated output is not treated as full evidence", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("prisma migrate dev huge"),
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.details?.truncation?.truncated, true);
  } finally {
    project.cleanup();
  }
});

test("F13 migration diagnostics: sensitive content in the original result suppresses the whole draft", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: singleTurnResponses("prisma migrate dev secret"),
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});
