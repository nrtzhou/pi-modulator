import assert from "node:assert/strict";
import test from "node:test";
import { F13_HINT } from "../src/rules/prisma-shadow-database.ts";
import { F14_HINT } from "../src/rules/prisma-failed-migration.ts";
import { F15_HINT } from "../src/rules/django-migration-conflict.ts";
import { F16_HINT } from "../src/rules/rails-pending-migration.ts";
import { F17_HINT } from "../src/rules/rails-irreversible.ts";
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
import { installMigrationStubs } from "./migration-fixtures.mjs";

const QUESTION = "Which migration should we inspect next?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

function toolCalls(command) {
  return { kind: "toolCalls", calls: [{ name: "bash", args: { command } }] };
}

function toolTurnEnds(run) {
  return run.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
}

function assertBaselineParity(baseline, loaded) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(finalAssistantText(baseline), QUESTION);
  assert.equal(finalAssistantText(loaded), QUESTION);
  assert.ok(!loaded.stderr.includes("SENTINEL"));
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, false));
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
}

test("F13/F14 prisma fixed replay: P3006 wins over nested P3018, duplicates stay silent, deploy/status hit F14 in real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const responses = [
      toolCalls("prisma migrate dev"),
      toolCalls("prisma migrate dev"),
      toolCalls("prisma migrate deploy"),
      toolCalls("prisma migrate status"),
      toolCalls("prisma migrate dev plain"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assertBaselineParity(baseline, loaded);
    assert.equal(loaded.providerRequests.length, 6);

    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 3);
    const turns = toolTurnEnds(loaded);
    assert.equal(turns.length, 5);
    assert.equal(edits[0].targetId, turns[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turns[2].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, turns[3].toolResultEntryIds[0]);
    assert.notEqual(edits[0].targetId, turns[1].toolResultEntryIds[0]);
    assert.notEqual(edits[2].targetId, turns[4].toolResultEntryIds[0]);

    assert.equal(edits[0].replacement.content.length, 2);
    assert.match(edits[0].replacement.content[0].text, /P3006/);
    assert.match(edits[0].replacement.content[0].text, /P3018/);
    assert.deepEqual(edits[0].replacement.content[1], { type: "text", text: F13_HINT });
    assert.deepEqual(edits[1].replacement.content[1], { type: "text", text: F14_HINT });
    assert.deepEqual(edits[2].replacement.content[1], { type: "text", text: F14_HINT });
    assert.ok(!edits.some((edit) => edit.replacement.content[1].text === F14_HINT && edit.targetId === turns[0].toolResultEntryIds[0]));
    for (const edit of edits) {
      const hintBlock = edit.replacement.content[1];
      assert.ok(Buffer.byteLength(hintBlock.text, "utf8") <= 256);
    }

    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.deepEqual(findHintBlocksInRequest(loaded, 1).map((entry) => entry.hints), [[{ type: "text", text: F13_HINT }]]);
    assert.deepEqual(findHintBlocksInRequest(loaded, 2).map((entry) => entry.hints), [[{ type: "text", text: F13_HINT }]]);
    assert.deepEqual(findHintBlocksInRequest(loaded, 3).map((entry) => entry.hints), [
      [{ type: "text", text: F13_HINT }],
      [{ type: "text", text: F14_HINT }],
    ]);
    assert.equal(findHintBlocksInRequest(loaded, 5).length, 3);
  } finally {
    project.cleanup();
  }
});

test("F15 django fixed replay: leaf-node conflict hits migrate/makemigrations and adjacent invalid evidence stays silent in real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const responses = [
      toolCalls("./manage.py makemigrations"),
      toolCalls("./manage.py runserver"),
      toolCalls("./manage.py migrate plain"),
      toolCalls("./manage.py makemigrations --help"),
      toolCalls("./manage.py makemigrations; false"),
      toolCalls("./manage.py $ACTION"),
      toolCalls("./manage.py migrate"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: { ACTION: "makemigrations" } });
    assertBaselineParity(baseline, loaded);

    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 2);
    const turns = toolTurnEnds(loaded);
    assert.equal(turns.length, 7);
    assert.equal(edits[0].targetId, turns[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turns[6].toolResultEntryIds[0]);
    for (const edit of edits) {
      assert.deepEqual(edit.replacement.content.at(-1), { type: "text", text: F15_HINT });
      assert.match(edit.replacement.content[0].text, /multiple leaf nodes in the migration graph/);
    }
    for (const index of [1, 2, 3, 4, 5]) {
      assert.ok(!edits.some((edit) => edit.targetId === turns[index].toolResultEntryIds[0]), `turn ${index} must stay silent`);
    }
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 7).length, 2);
  } finally {
    project.cleanup();
  }
});

test("F16/F17 rails fixed replay: pending test and irreversible rollback/down hit, ordinary failures and invalid commands stay silent in real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installMigrationStubs(project);
    const responses = [
      toolCalls("rails test"),
      toolCalls("rails test fail"),
      toolCalls("rails test --help"),
      toolCalls("rails db:rollback"),
      toolCalls("rails db:rollback plain"),
      toolCalls("rails db:migrate"),
      toolCalls("rails db:migrate:down VERSION=20240101000000"),
      toolCalls("rails db:rollback --help"),
      toolCalls("set -o pipefail; rails db:rollback | cat"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assertBaselineParity(baseline, loaded);

    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 3);
    const turns = toolTurnEnds(loaded);
    assert.equal(turns.length, 9);
    assert.equal(edits[0].targetId, turns[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turns[3].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, turns[6].toolResultEntryIds[0]);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F16_HINT });
    assert.deepEqual(edits[1].replacement.content.at(-1), { type: "text", text: F17_HINT });
    assert.deepEqual(edits[2].replacement.content.at(-1), { type: "text", text: F17_HINT });
    for (const index of [1, 2, 4, 5, 7, 8]) {
      assert.ok(!edits.some((edit) => edit.targetId === turns[index].toolResultEntryIds[0]), `turn ${index} must stay silent`);
    }
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 2);
    assert.equal(findHintBlocksInRequest(loaded, 7).length, 3);
  } finally {
    project.cleanup();
  }
});
