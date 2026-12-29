import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { SOURCE_LABEL } from "../src/budget.ts";
import { ELIXIR_LOCK_MISMATCH_HINT } from "../src/rules/elixir-lock-mismatch.ts";
import {
  assertDeliveredHint,
  assertHintFromRequestIndex,
  assertSilentParity,
  QUESTION,
  SENTINEL,
  toolResultTurnEnds,
  writeCommandStub,
} from "./t06-helpers.mjs";

const MISMATCH_OUTPUT =
  "Unchecked dependencies for environment test:\n* jason (Hex package)\n" +
  '  lock mismatch: the dependency is out of date. To fetch locked version run "mix deps.get"\n';
const NOT_DOWNLOADED_OUTPUT =
  "Unchecked dependencies for environment test:\n* jason (Hex package)\n  the dependency is not available\n";
const NO_HEADER_OUTPUT = "* jason (Hex package)\n  lock mismatch: the dependency is out of date.\n";
const OUTDATED_OPTION_OUTPUT =
  "Unchecked dependencies for environment test:\n* jason (Hex package)\n  lock outdated: the dependency is out of date.\n";

function responsesFor(commands) {
  return [
    ...commands.map((command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] })),
    { kind: "text", text: QUESTION },
    { kind: "text", text: SENTINEL },
  ];
}

test("F11 elixir-lock-mismatch: hit, adjacent silent cases and duplicate suppression with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(
      project,
      "mix",
      {
        "deps.update jason": { output: MISMATCH_OUTPUT, exit: 1 },
        "test --only slow": { output: NOT_DOWNLOADED_OUTPUT, exit: 1 },
        "test --warnings-as-errors": { output: NO_HEADER_OUTPUT, exit: 1 },
        "compile": { output: OUTDATED_OPTION_OUTPUT, exit: 1 },
        "test": { output: MISMATCH_OUTPUT, exit: 1 },
        "compile --warnings-as-errors": { output: MISMATCH_OUTPUT, exit: 1 },
      },
      { output: MISMATCH_OUTPUT, exit: 1 },
    );
    const commands = [
      "mix deps.update jason",
      "mix test --only slow",
      "mix test --warnings-as-errors",
      "mix compile",
      "mix test --help",
      "set -o pipefail; mix test | cat",
      "mix test",
      "mix test",
      "MIX_ENV=test mix compile --warnings-as-errors",
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses: responsesFor(commands) });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 10);
    assert.equal(loaded.providerRequests.length, 10);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    assert.equal(Buffer.byteLength(ELIXIR_LOCK_MISMATCH_HINT, "utf8") <= 256, true);
    assert.ok(ELIXIR_LOCK_MISMATCH_HINT.startsWith(SOURCE_LABEL));
    assert.equal(contextEditEntries(baseline).length, 0);
    const edit = assertDeliveredHint(loaded, ELIXIR_LOCK_MISMATCH_HINT, 6);
    assert.match(edit.replacement.content[0].text, /lock mismatch/);
    assert.equal(edit.replacement.content.length, 2);
    assertHintFromRequestIndex(loaded, ELIXIR_LOCK_MISMATCH_HINT, 6);

    const turnEnds = toolResultTurnEnds(loaded);
    assert.equal(turnEnds.length, commands.length);
    for (const turnEnd of turnEnds) assert.equal(turnEnd.toolResults[0].isError, true);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F11 elixir-lock-mismatch: mix compile with an environment prefix also triggers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "mix", {}, { output: MISMATCH_OUTPUT, exit: 1 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor(["MIX_ENV=test mix compile --warnings-as-errors"]),
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    assertDeliveredHint(loaded, ELIXIR_LOCK_MISMATCH_HINT, 0);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});

test("F11 elixir-lock-mismatch: rewritten command fails verification", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "mix", {}, { output: MISMATCH_OUTPUT, exit: 1 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor(["mix test"]),
      interfere: { rewriteCommand: "mix deps.update jason" },
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F11 elixir-lock-mismatch: timed-out mix command is not evidence", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "mix", {}, { output: MISMATCH_OUTPUT, exit: 1 });
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "mix test", timeout: 1 } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: { T06_STUB_SLEEP: "5" } });
    assertSilentParity(baseline, loaded);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.isError, true);
    assert.equal(probeResult.structuredContent, undefined);
    assert.match(probeResult.content?.[0]?.text ?? "", /Command timed out after 1 seconds/);
  } finally {
    project.cleanup();
  }
});

test("F11 elixir-lock-mismatch: untrusted project never delivers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "mix", {}, { output: MISMATCH_OUTPUT, exit: 1 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor(["mix test"]),
      untrusted: true,
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});
