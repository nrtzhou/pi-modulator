import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  createProject,
  findHintBlocksInRequest,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { assertHintDeliveries, F22_HINT, writeCommandStub } from "./t09-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const STALE_PLAN_OUTPUT =
  "\n╷\n│ Error: Saved plan is stale\n│ \n│ The given plan file can no longer be applied.\n╵\n";
const STALE_PLAN_BOX_OUTPUT = "╷\n│ Error: Saved plan is stale\n╵\n";
const STALE_PLAN_ANSI_OUTPUT = "\u001b[31mError: Saved plan is stale\u001b[0m\n";

test("F22 terraform-stale-plan: hit, adjacent silent cases and duplicate suppression with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "terraform", [
      { match: "plan -out=preview", output: STALE_PLAN_OUTPUT, exit: 1 },
      { match: "-chdir=infra validate", output: STALE_PLAN_OUTPUT, exit: 1 },
      { match: "apply -input=false corrupt.tfplan", output: "Error: Saved plan file is corrupt\n", exit: 1 },
      { match: "apply -auto-approve other.tfplan", output: "Error: Failed to load saved plan\n", exit: 1 },
      { match: "apply approved.tfplan --help", output: STALE_PLAN_OUTPUT, exit: 1 },
      { match: "apply approved.tfplan", output: STALE_PLAN_OUTPUT, exit: 1 },
      { match: "-chdir=shop apply release.tfplan", output: STALE_PLAN_BOX_OUTPUT, exit: 1 },
      { match: "apply ansi.tfplan", output: STALE_PLAN_ANSI_OUTPUT, exit: 1 },
    ]);

    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform plan -out=preview" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform -chdir=infra validate" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply -input=false corrupt.tfplan" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply -auto-approve other.tfplan" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply approved.tfplan --help" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply approved.tfplan && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "set -o pipefail; terraform apply approved.tfplan | cat" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply $PLAN" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply approved.tfplan" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply approved.tfplan" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform -chdir=shop apply release.tfplan" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "terraform apply ansi.tfplan" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env: { PLAN: "approved.tfplan" },
    });

    assert.equal(baseline.providerRequests.length, responses.length - 1);
    assert.equal(loaded.providerRequests.length, responses.length - 1);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);

    const expectedHints = [F22_HINT, F22_HINT, F22_HINT];
    const edits = assertHintDeliveries(baseline, loaded, expectedHints);
    assert.equal(edits.length, 3);
    assert.match(edits[0].replacement.content[0].text, /Error: Saved plan is stale/);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.match(edits[1].replacement.content[0].text, /│ Error: Saved plan is stale/);
    assert.match(edits[2].replacement.content[0].text, /Error: Saved plan is stale/);

    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[8].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[10].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, turnEnds[11].toolResultEntryIds[0]);

    const finalRequestHints = findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1);
    assert.equal(finalRequestHints.length, 3);
    for (const item of finalRequestHints) assert.deepEqual(item.hints, [{ type: "text", text: F22_HINT }]);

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
