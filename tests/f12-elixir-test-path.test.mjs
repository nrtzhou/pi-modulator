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
import { ELIXIR_TEST_PATH_HINT } from "../src/rules/elixir-test-path.ts";
import {
  assertDeliveredHint,
  assertHintFromRequestIndex,
  assertSilentParity,
  QUESTION,
  SENTINEL,
  toolResultTurnEnds,
  writeCommandStub,
} from "./t06-helpers.mjs";

const PATH = "apps/shop/test/export_test.exs";
const MISSING_PATH_OUTPUT = `Paths given to "mix test" did not match any directory/file: ${PATH}\n`;
const MIX_PREFIXED_OUTPUT = `** (Mix) Paths given to "mix test" did not match any directory/file: ${PATH}\n`;
const NO_TESTS_OUTPUT = "There are no tests to run\n";
const LINE_PATH = "./test/export_test.exs:38";
const LINE_MISSING_OUTPUT = `Paths given to "mix test" did not match any directory/file: ${LINE_PATH}\n`;

function responsesFor(commands) {
  return [
    ...commands.map((command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] })),
    { kind: "text", text: QUESTION },
    { kind: "text", text: SENTINEL },
  ];
}

test("F12 elixir-test-path: hit, tag filter, multiple paths, mismatched path and duplicate suppression with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(
      project,
      "mix",
      {
        "test --only slow": { output: MISSING_PATH_OUTPUT, exit: 1 },
        [`test ${PATH} test/other_test.exs`]: { output: MISSING_PATH_OUTPUT, exit: 1 },
        "test test/export_test.exs": {
          output: 'Paths given to "mix test" did not match any directory/file: apps/shop/test/export_test.exs\n',
          exit: 1,
        },
        "test test/no_tests_test.exs": { output: NO_TESTS_OUTPUT, exit: 1 },
        "test ../test/export_test.exs": {
          output: 'Paths given to "mix test" did not match any directory/file: ../test/export_test.exs\n',
          exit: 1,
        },
        [`test ${PATH}`]: { output: MIX_PREFIXED_OUTPUT, exit: 1 },
      },
      { output: MISSING_PATH_OUTPUT, exit: 1 },
    );
    const commands = [
      "mix test --only slow",
      `mix test ${PATH} test/other_test.exs`,
      "mix test test/export_test.exs",
      "mix test test/no_tests_test.exs",
      "mix test ../test/export_test.exs",
      "mix test --help",
      "set -o pipefail; mix test " + PATH + " | cat",
      `mix test ${PATH}`,
      `mix test ${PATH}`,
      `mix test ${PATH} && echo done`,
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses: responsesFor(commands) });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 11);
    assert.equal(loaded.providerRequests.length, 11);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    assert.equal(Buffer.byteLength(ELIXIR_TEST_PATH_HINT, "utf8") <= 256, true);
    assert.ok(ELIXIR_TEST_PATH_HINT.startsWith(SOURCE_LABEL));
    assert.equal(contextEditEntries(baseline).length, 0);
    const edit = assertDeliveredHint(loaded, ELIXIR_TEST_PATH_HINT, 7);
    assert.match(edit.replacement.content[0].text, /did not match any directory\/file/);
    assert.equal(edit.replacement.content.length, 2);
    assertHintFromRequestIndex(loaded, ELIXIR_TEST_PATH_HINT, 7);

    const turnEnds = toolResultTurnEnds(loaded);
    assert.equal(turnEnds.length, commands.length);
    for (const turnEnd of turnEnds) assert.equal(turnEnd.toolResults[0].isError, true);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F12 elixir-test-path: relative path with a line suffix must match the reported location exactly", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "mix", {}, { output: LINE_MISSING_OUTPUT, exit: 1 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor([`mix test ${LINE_PATH}`]),
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    assertDeliveredHint(loaded, ELIXIR_TEST_PATH_HINT, 0);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});

test("F12 elixir-test-path: final state conflict after observation is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "mix", {}, { output: MISSING_PATH_OUTPUT, exit: 1 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor([`mix test ${PATH}`]),
      interfere: { flipIsError: true },
    });
    assertSilentParity(baseline, loaded);
    assert.equal(toolResultTurnEnds(loaded)[0].toolResults[0].isError, false);
  } finally {
    project.cleanup();
  }
});

test("F12 elixir-test-path: rewritten path command fails verification", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "mix", {}, { output: MISSING_PATH_OUTPUT, exit: 1 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor([`mix test ${PATH}`]),
      interfere: { rewriteCommand: "mix test test/other_test.exs" },
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F12 elixir-test-path: untrusted project never delivers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "mix", {}, { output: MISSING_PATH_OUTPUT, exit: 1 });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor([`mix test ${PATH}`]),
      untrusted: true,
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});
