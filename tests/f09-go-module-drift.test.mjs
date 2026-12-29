import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  createProject,
  contextEditEntries,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { SOURCE_LABEL } from "../src/budget.ts";
import { GO_MODULE_DRIFT_HINT } from "../src/rules/go-module-drift.ts";
import {
  assertDeliveredHint,
  assertHintFromRequestIndex,
  assertSilentParity,
  QUESTION,
  SENTINEL,
  toolResultTurnEnds,
  writeCommandStub,
} from "./t06-helpers.mjs";

const DRIFT_OUTPUT = "go: updates to go.mod needed; to update it:\n\tgo mod tidy\n";
const COMPILE_ERROR = "# example.com/app\n./main.go:3:1: syntax error: unexpected EOF\n";

function responsesFor(commands) {
  return [
    ...commands.map((command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] })),
    { kind: "text", text: QUESTION },
    { kind: "text", text: SENTINEL },
  ];
}

test("F09 go-module-drift: hit, duplicate suppression, adjacent silent cases and tool-result preservation with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(
      project,
      "go",
      {
        "test ./...": { output: DRIFT_OUTPUT, exit: 1 },
        "vet ./...": { output: DRIFT_OUTPUT, exit: 1 },
        "build ./...": { output: COMPILE_ERROR, exit: 1 },
      },
      { output: DRIFT_OUTPUT, exit: 1 },
    );
    const commands = [
      "go test ./...",
      "go test ./...",
      "go vet ./...",
      "go build ./...",
      "go version",
      "go test ./... --help",
      "set -o pipefail; go test ./... | cat",
      "go test ./$TARGET",
      "go run .",
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses: responsesFor(commands) });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 10);
    assert.equal(loaded.providerRequests.length, 10);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    assert.equal(Buffer.byteLength(GO_MODULE_DRIFT_HINT, "utf8") <= 256, true);
    assert.ok(GO_MODULE_DRIFT_HINT.startsWith(SOURCE_LABEL));
    assert.equal(contextEditEntries(baseline).length, 0);
    const edit = assertDeliveredHint(loaded, GO_MODULE_DRIFT_HINT, 0);
    assert.match(edit.replacement.content[0].text, /updates to go\.mod needed/);
    assert.equal(edit.replacement.content.length, 2);
    assertHintFromRequestIndex(loaded, GO_MODULE_DRIFT_HINT, 0);

    const turnEnds = toolResultTurnEnds(loaded);
    assert.equal(turnEnds.length, commands.length);
    for (const turnEnd of turnEnds) {
      assert.equal(turnEnd.toolResults[0].toolName, "bash");
      assert.equal(turnEnd.toolResults[0].isError, true);
    }
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F09 go-module-drift: go vet and go list also trigger when they are the first drift evidence", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "go", {}, { output: DRIFT_OUTPUT, exit: 1 });
    for (const command of ["go vet ./...", "go list ./..."]) {
      const { baseline, loaded } = runBaselineAndLoaded(project, { responses: responsesFor([command]) });
      assert.equal(baseline.status, 0, baseline.stderr);
      assert.equal(loaded.status, 0, loaded.stderr);
      assert.equal(contextEditEntries(baseline).length, 0);
      assertDeliveredHint(loaded, GO_MODULE_DRIFT_HINT, 0);
      assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    }
  } finally {
    project.cleanup();
  }
});

test("F09 go-module-drift: untrusted project never delivers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "go", { "test ./...": { output: DRIFT_OUTPUT, exit: 1 } });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor(["go test ./..."]),
      untrusted: true,
    });
    assertSilentParity(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("F09 go-module-drift: final state conflict after observation is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "go", { "test ./...": { output: DRIFT_OUTPUT, exit: 1 } });
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses: responsesFor(["go test ./..."]),
      interfere: { flipIsError: true },
    });
    assertSilentParity(baseline, loaded);
    assert.equal(toolResultTurnEnds(loaded)[0].toolResults[0].isError, false);
  } finally {
    project.cleanup();
  }
});

test("F09 go-module-drift: timed-out go command is not evidence", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "go", { "test ./...": { output: DRIFT_OUTPUT, exit: 1 } });
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "go test ./...", timeout: 1 } }] },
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
