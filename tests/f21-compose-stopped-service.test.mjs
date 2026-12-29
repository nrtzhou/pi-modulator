import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  createProject,
  findHintBlocksInRequest,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { assertHintDeliveries, f21Hint, writeCommandStub } from "./t09-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const STOPPED_WORKER = 'service "worker" is not running\n';
const STOPPED_API = 'service "api" is not running\n';
const STOPPED_WEB = 'service "web" is not running\n';

test("F21 compose-stopped-service: hit, adjacent silent cases and duplicate suppression with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "docker", [
      { match: "compose -f compose.yml -p shop exec -T worker ls /tmp", output: STOPPED_WORKER, exit: 1 },
      { match: "compose exec api ls", output: STOPPED_API, exit: 1 },
      { match: "compose exec api --help", output: STOPPED_API, exit: 1 },
      { match: "compose exec web api ls", output: STOPPED_API, exit: 1 },
      { match: "compose -p shop exec web ls", output: STOPPED_WORKER, exit: 1 },
      { match: "compose run api ls", output: STOPPED_API, exit: 1 },
      { match: "compose exec api", output: STOPPED_API, exit: 1 },
      { match: "compose --profile exec run api ls", output: STOPPED_API, exit: 1 },
      { match: "compose exec --user api web ls", output: STOPPED_API, exit: 1 },
      {
        match: "compose -p multi exec api ls",
        output: `${STOPPED_API}${STOPPED_WEB}`,
        exit: 1,
      },
    ]);
    writeCommandStub(project, "docker-compose", [
      { match: "--project-name=demo exec -u admin api ls", output: STOPPED_API, exit: 1 },
    ]);

    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose -f compose.yml -p shop exec -T worker ls /tmp" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose -f compose.yml -p shop exec -T worker ls /tmp" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker-compose --project-name=demo exec -u admin api ls" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose exec web api ls" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose -p shop exec web ls" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose run api ls" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose exec api" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose --profile exec run api ls" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose exec --user api web ls" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose exec api ls && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "set -o pipefail; docker compose exec api ls | cat" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose exec $SERVICE ls" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose exec api --help" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "docker compose -p multi exec api ls" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: { SERVICE: "api" } });

    assert.equal(baseline.providerRequests.length, responses.length - 1);
    assert.equal(loaded.providerRequests.length, responses.length - 1);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);

    const expectedHints = [f21Hint("worker"), f21Hint("api")];
    const edits = assertHintDeliveries(baseline, loaded, expectedHints);
    assert.equal(edits.length, 2);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.match(edits[0].replacement.content[0].text, /service "worker" is not running/);
    assert.equal(edits[1].replacement.content.length, 2);
    assert.match(edits[1].replacement.content[0].text, /service "api" is not running/);

    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[2].toolResultEntryIds[0]);
    assert.equal(turnEnds[0].toolResults[0].isError, true);
    assert.equal(turnEnds[2].toolResults[0].isError, true);

    const finalRequestHints = findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1);
    assert.equal(finalRequestHints.length, 2);
    assert.deepEqual(finalRequestHints.map((item) => item.hints), [
      [{ type: "text", text: expectedHints[0] }],
      [{ type: "text", text: expectedHints[1] }],
    ]);

    const silentProbeResults = loaded.probeRecords
      .filter((record) => record.kind === "tool_result")
      .slice(3)
      .map((record) => record.structuredContent?.exit_code);
    assert.deepEqual(silentProbeResults, Array(11).fill(1));
  } finally {
    project.cleanup();
  }
});
