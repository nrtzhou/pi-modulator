import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  normalizedProviderRequests,
  runBaselineAndLoaded,
  runPi,
} from "./harness.mjs";
import {
  assertHintDeliveries,
  assertSilentRun,
  f21Hint,
  writeCommandStub,
} from "./t09-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

test("F21 compose-stopped-service: rewritten execution arguments are rejected and do not poison the next valid call", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "docker", [
      { match: "compose exec api ls", output: 'service "api" is not running\n', exit: 1 },
      {
        match: "compose -f compose.yml -p shop exec -T worker ls /tmp",
        output: 'service "worker" is not running\n',
        exit: 1,
      },
    ]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose -f compose.yml -p shop exec -T worker ls /tmp" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose -f compose.yml -p shop exec -T worker ls /tmp" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const options = {
      responses,
      interfere: { rewriteCommand: "docker compose exec api ls", rewriteOnce: true },
    };
    const baseline = runPi(project, { ...options, product: false });
    const loaded = runPi(project, { ...options, product: true });
    const edits = assertHintDeliveries(baseline, loaded, [f21Hint("worker")]);
    assert.equal(edits.length, 1);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[1].toolResultEntryIds[0]);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults[0].input.command, "docker compose exec api ls");
    assert.equal(toolResults[1].input.command, "docker compose -f compose.yml -p shop exec -T worker ls /tmp");
    assert.equal(contextEditEntries(baseline).length, 0);
  } finally {
    project.cleanup();
  }
});

test("F21 compose-stopped-service: cancelled run does not deliver even when turn outcome is still completed", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "docker", [
      { match: "compose exec api ls", output: 'service "api" is not running\n', exit: 1 },
    ]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose exec api ls" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      interfere: { abortInToolResult: true },
    });
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  } finally {
    project.cleanup();
  }
});

test("F22 terraform-stale-plan: timed-out execution without host exit code is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(
      project,
      "terraform",
      [{ match: "apply slow.tfplan", output: "Error: Saved plan is stale\n", exit: 1 }],
      { sleepEnv: "T09_STUB_SLEEP" },
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply slow.tfplan", timeout: 1 } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env: { T09_STUB_SLEEP: "5" },
    });
    assertSilentRun(baseline, loaded);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.isError, true);
    assert.equal(probeResult.structuredContent, undefined);
    assert.match(probeResult.content?.[0]?.text ?? "", /Command timed out after 1 seconds/);
  } finally {
    project.cleanup();
  }
});

test("F23 terraform-state-lock: final state conflict after observation is rejected", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "terraform", [
      { match: "plan -out=preview", output: "Error: Error acquiring the state lock\n", exit: 1 },
    ]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform plan -out=preview" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      order: ["product", "interfere"],
      interfere: { flipIsError: true },
    });
    assertSilentRun(baseline, loaded);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.isError, false);
    assert.equal(probeResult.structuredContent?.exit_code, 1);
  } finally {
    project.cleanup();
  }
});

test("F24 git-push-rejected: untrusted project does not deliver", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "git", [
      {
        match: "push -u origin topic",
        output: "To example\n ! [rejected]        topic -> topic (fetch first)\nerror: failed to push some refs\n",
        exit: 1,
      },
    ]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push -u origin topic" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, untrusted: true });
    assertSilentRun(baseline, loaded);
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.trusted, false);
  } finally {
    project.cleanup();
  }
});
