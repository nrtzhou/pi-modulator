import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  F03_HINT,
  finalAssistantText,
  normalizedProviderRequests,
  realPytestPath,
  runBaselineAndLoaded,
} from "./harness.mjs";

// Real pytest prints wall-clock durations that differ between the baseline and
// loaded runs; compare everything else in the provider requests exactly.
function normalizePytestTimings(value) {
  return JSON.parse(JSON.stringify(value).replace(/\bin \d+\.\d+s\b/g, "in <time>s"));
}

test("F03 pytest-empty-selection: isolated real pytest validation distinguishes real tool output from fixed replay", (t) => {
  assertPiBaseline();
  const realPytest = realPytestPath();
  if (!realPytest) {
    t.skip("real pytest executable unavailable; set PI_MODULATOR_REAL_PYTEST to run this check");
    return;
  }
  const project = createProject({ realPytest });
  try {
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest tests -k nothing" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest tests" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest --no-such-flag" } }] },
      { kind: "text", text: "WAIT_CONFIRMATION?" },
      { kind: "text", text: "SENTINEL_SHOULD_NOT_BE_REQUESTED" },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 4);
    assert.equal(loaded.providerRequests.length, 4);
    assert.equal(finalAssistantText(baseline), "WAIT_CONFIRMATION?");
    assert.equal(finalAssistantText(loaded), "WAIT_CONFIRMATION?");
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F03_HINT });
    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 3);
    assert.equal(probeResults[0].isError, true);
    assert.equal(probeResults[0].structuredContent?.exit_code, 5);
    assert.match(probeResults[0].structuredContent?.output ?? "", /0 selected|no tests ran/i);
    assert.equal(probeResults[1].structuredContent?.exit_code, 1);
    assert.match(probeResults[1].structuredContent?.output ?? "", /failed/i);
    assert.equal(probeResults[2].structuredContent?.exit_code, 4);
    assert.match(probeResults[2].structuredContent?.output ?? "", /usage: pytest/i);
    assert.deepEqual(
      normalizePytestTimings(normalizedProviderRequests(loaded, true)),
      normalizePytestTimings(normalizedProviderRequests(baseline, true)),
    );
  } finally {
    project.cleanup();
  }
});
