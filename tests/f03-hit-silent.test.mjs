import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  F03_HINT,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";

test("F03 pytest-empty-selection: hit, adjacent silent cases, duplicate suppression and workflow parity with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject({ recipe: true });
  try {
    writeFileSync(join(project.projectDir, "sample.txt"), "hello\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "sample.txt" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest fail" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest usage" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest --help" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "set -o pipefail; pytest | cat" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest $SELECTOR" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest wrong-exit" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest no-marker" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest self-report" } }] },
      { kind: "text", text: "Which selector should we use?" },
      { kind: "text", text: "SENTINEL_SHOULD_NOT_BE_REQUESTED" },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: { SELECTOR: "" } });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);

    assert.equal(baseline.providerRequests.length, 13);
    assert.equal(loaded.providerRequests.length, 13);
    assert.equal(finalAssistantText(baseline), "Which selector should we use?");
    assert.equal(finalAssistantText(loaded), "Which selector should we use?");
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    assert.equal(Buffer.byteLength(F03_HINT, "utf8") <= 256, true);
    const edits = contextEditEntries(loaded);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.match(edits[0].replacement.content[0].text, /no tests ran/);
    assert.deepEqual(edits[0].replacement.content[1], { type: "text", text: F03_HINT });

    const loadedProbeTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    const hitTurnEnd = loadedProbeTurnEnds[1];
    assert.equal(edits[0].targetId, hitTurnEnd.toolResultEntryIds[0]);
    assert.equal(hitTurnEnd.toolResults[0].toolName, "bash");
    assert.equal(hitTurnEnd.toolResults[0].isError, true);

    const baselineRequests = normalizedProviderRequests(baseline, false);
    const loadedRequestsStripped = normalizedProviderRequests(loaded, true);
    assert.deepEqual(loadedRequestsStripped, baselineRequests);
    assert.deepEqual(loadedRequestsStripped[0][0].sections, baselineRequests[0][0].sections);
    assert.deepEqual(loadedRequestsStripped[0][0].toolsAdded, baselineRequests[0][0].toolsAdded);
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));

    for (let requestIndex = 0; requestIndex < loaded.providerRequests.length; requestIndex += 1) {
      const hints = findHintBlocksInRequest(loaded, requestIndex);
      if (requestIndex < 2) assert.equal(hints.length, 0, `request ${requestIndex} should have no hint before the hit result`);
      else {
        assert.equal(hints.length, 1, `request ${requestIndex} should carry exactly the first hit hint`);
        assert.deepEqual(hints[0].hints, [{ type: "text", text: F03_HINT }]);
      }
    }
    assert.equal(findHintBlocksInRequest(baseline, 2).length, 0);
  } finally {
    project.cleanup();
  }
});
