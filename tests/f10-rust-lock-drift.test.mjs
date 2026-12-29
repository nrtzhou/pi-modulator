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
import { RUST_LOCK_DRIFT_HINT } from "../src/rules/rust-lock-drift.ts";
import {
  assertDeliveredHint,
  assertHintFromRequestIndex,
  assertSilentParity,
  QUESTION,
  SENTINEL,
  toolResultTurnEnds,
  writeCommandStub,
} from "./t06-helpers.mjs";

const DRIFT_OUTPUT = "error: cannot update the lock file /work/Cargo.lock because --locked was passed to prevent this\n";
const MISSING_LOCK_OUTPUT = "error: cannot create the lock file /work/Cargo.lock because --locked was passed to prevent this\n";
const PARSE_ERROR_OUTPUT = "error: failed to parse lock file at: /work/Cargo.lock\n";

function responsesFor(commands) {
  return [
    ...commands.map((command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] })),
    { kind: "text", text: QUESTION },
    { kind: "text", text: SENTINEL },
  ];
}

test("F10 rust-lock-drift: hit, passthrough option, missing lock, parse failure and duplicate suppression with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(
      project,
      "cargo",
      {
        "test --workspace --locked": { output: DRIFT_OUTPUT, exit: 101 },
        "test -- --locked": { output: DRIFT_OUTPUT, exit: 101 },
        "test --frozen": { output: DRIFT_OUTPUT, exit: 101 },
        "build --locked": { output: MISSING_LOCK_OUTPUT, exit: 101 },
        "check --locked": { output: PARSE_ERROR_OUTPUT, exit: 101 },
        "run --locked": { output: DRIFT_OUTPUT, exit: 101 },
      },
      { output: DRIFT_OUTPUT, exit: 101 },
    );
    const commands = [
      "cargo test --workspace --locked",
      "cargo test --workspace --locked",
      "cargo test -- --locked",
      "cargo test --frozen",
      "cargo build --locked",
      "cargo check --locked",
      "cargo run --locked",
      "set -o pipefail; cargo test --locked | cat",
      "cargo test --locked && echo done",
      "cargo test --locked --help",
      "cargo test $LOCKED",
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses: responsesFor(commands) });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 12);
    assert.equal(loaded.providerRequests.length, 12);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    assert.equal(Buffer.byteLength(RUST_LOCK_DRIFT_HINT, "utf8") <= 256, true);
    assert.ok(RUST_LOCK_DRIFT_HINT.startsWith(SOURCE_LABEL));
    assert.equal(contextEditEntries(baseline).length, 0);
    const edit = assertDeliveredHint(loaded, RUST_LOCK_DRIFT_HINT, 0);
    assert.match(edit.replacement.content[0].text, /Cargo\.lock because --locked was passed/);
    assert.equal(edit.replacement.content.length, 2);
    assertHintFromRequestIndex(loaded, RUST_LOCK_DRIFT_HINT, 0);

    const turnEnds = toolResultTurnEnds(loaded);
    assert.equal(turnEnds.length, commands.length);
    assert.equal(turnEnds[4].toolResults[0].isError, true);
    assert.equal(turnEnds[5].toolResults[0].isError, true);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F10 rust-lock-drift: rewritten passthrough command fails verification", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "cargo", {}, { output: DRIFT_OUTPUT, exit: 101 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor(["cargo test --workspace --locked"]),
      interfere: { rewriteCommand: "cargo test -- --locked" },
    });
    assertSilentParity(baseline, loaded);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.input.command, "cargo test -- --locked");
    assert.equal(probeResult.structuredContent?.exit_code, 101);
  } finally {
    project.cleanup();
  }
});

test("F10 rust-lock-drift: final state conflict after observation is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "cargo", {}, { output: DRIFT_OUTPUT, exit: 101 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor(["cargo test --workspace --locked"]),
      interfere: { flipIsError: true },
    });
    assertSilentParity(baseline, loaded);
    assert.equal(toolResultTurnEnds(loaded)[0].toolResults[0].isError, false);
  } finally {
    project.cleanup();
  }
});

test("F10 rust-lock-drift: cancelled run does not deliver", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "cargo", {}, { output: DRIFT_OUTPUT, exit: 101 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor(["cargo test --workspace --locked"]),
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

test("F10 rust-lock-drift: untrusted project never delivers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "cargo", {}, { output: DRIFT_OUTPUT, exit: 101 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor(["cargo test --workspace --locked"]),
      untrusted: true,
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});
