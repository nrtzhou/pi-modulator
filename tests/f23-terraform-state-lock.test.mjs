import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  createProject,
  findHintBlocksInRequest,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { assertHintDeliveries, F23_HINT, writeCommandStub } from "./t09-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const LOCK_OUTPUT =
  "\n╷\n│ Error: Error acquiring the state lock\n│ \n│ Error message: resource temporarily unavailable\n│ Lock Info:\n│   ID: a204\n╵\n";
const LOCK_PLAIN_OUTPUT = "Error: Error acquiring the state lock\n";

test("F23 terraform-state-lock: plan, apply, destroy hits and adjacent silent cases with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "terraform", [
      { match: "validate", output: LOCK_OUTPUT, exit: 1 },
      { match: "show -json", output: LOCK_OUTPUT, exit: 1 },
      { match: "plan --help", output: LOCK_OUTPUT, exit: 1 },
      { match: "plan -var-file=prod.tfvars", output: LOCK_OUTPUT, exit: 1 },
      { match: "plan -out=pipe", output: LOCK_OUTPUT, exit: 1 },
      { match: "plan -out=comp", output: LOCK_OUTPUT, exit: 1 },
      { match: "plan", output: "Error: Failed to read state\n", exit: 1 },
      { match: "-chdir=infra/eu plan -out=preview", output: LOCK_OUTPUT, exit: 1 },
      { match: "apply saved.tfplan", output: LOCK_PLAIN_OUTPUT, exit: 1 },
      { match: "destroy -auto-approve", output: LOCK_OUTPUT, exit: 1 },
    ]);
    writeCommandStub(project, "tofu", [
      { match: "plan -out=preview", output: LOCK_OUTPUT, exit: 1 },
    ]);

    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform validate" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform show -json" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "tofu plan -out=preview" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform plan --help" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform plan -var-file=$TFVARS" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "set -o pipefail; terraform plan -out=pipe | cat" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform plan -out=comp && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform plan" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform -chdir=infra/eu plan -out=preview" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform -chdir=infra/eu plan -out=preview" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply saved.tfplan" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform destroy -auto-approve" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env: { TFVARS: "prod.tfvars" },
    });

    assert.equal(baseline.providerRequests.length, responses.length - 1);
    assert.equal(loaded.providerRequests.length, responses.length - 1);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);

    const edits = assertHintDeliveries(baseline, loaded, [F23_HINT, F23_HINT, F23_HINT]);
    assert.equal(edits.length, 3);
    assert.match(edits[0].replacement.content[0].text, /Error acquiring the state lock/);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.match(edits[1].replacement.content[0].text, /Error acquiring the state lock/);
    assert.match(edits[2].replacement.content[0].text, /Error acquiring the state lock/);

    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[8].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[10].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, turnEnds[11].toolResultEntryIds[0]);

    const finalRequestHints = findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1);
    assert.equal(finalRequestHints.length, 3);
    for (const item of finalRequestHints) assert.deepEqual(item.hints, [{ type: "text", text: F23_HINT }]);

    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 12);
    for (const item of probeResults) {
      assert.equal(item.isError, true);
      assert.equal(item.structuredContent?.exit_code, 1);
    }
  } finally {
    project.cleanup();
  }
});

test("F23 terraform-state-lock: import and refresh are supported operations with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "terraform", [
      { match: "-chdir=infra import aws_instance.web i-123", output: LOCK_OUTPUT, exit: 1 },
      { match: "refresh", output: LOCK_PLAIN_OUTPUT, exit: 1 },
    ]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform -chdir=infra import aws_instance.web i-123" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform refresh" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    const edits = assertHintDeliveries(baseline, loaded, [F23_HINT, F23_HINT]);
    assert.equal(edits.length, 2);
    assert.equal(findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1).length, 2);
  } finally {
    project.cleanup();
  }
});
