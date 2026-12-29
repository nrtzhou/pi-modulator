import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
  runPi,
} from "./harness.mjs";
import { assertHintWithinLimit, installStubTools, stubEnv, T05_HINTS } from "./t05-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const OUTDATED =
  "ERR_PNPM_OUTDATED_LOCKFILE Cannot install with \"frozen-lockfile\" because pnpm-lock.yaml is not up to date with package.json\n";
const REAL_OUTDATED =
  "Error: ERR_PNPM_OUTDATED_LOCKFILE\n\n  × installing dependencies\n  ╰─▶ Cannot install with \"frozen-lockfile\" because pnpm-lock.yaml is not up to date with package.json.\n";
const F08_ENV = stubEnv({
  "pnpm install --frozen-lockfile": { output: OUTDATED, exitCode: 1 },
  "pnpm i --frozen-lockfile": { output: REAL_OUTDATED, exitCode: 1 },
  "pnpm --filter @w/a install --frozen-lockfile": { output: OUTDATED, exitCode: 1 },
  "pnpm install": { output: OUTDATED, exitCode: 1 },
  "pnpm install --frozen-lockfile --offline": {
    output: "Error: ERR_PNPM_META_FETCH_FAIL GET https://registry.example/yaml: no cached metadata\n",
    exitCode: 1,
  },
  "pnpm install network404": {
    output: "Error: ERR_PNPM_FETCH_404 GET https://registry.example/yaml: Not Found - 404\n",
    exitCode: 1,
  },
  "pnpm install networkfailed": {
    output: "Error: ERR_PNPM_NETWORK_REQUEST_FAILED request to https://registry.example failed\n",
    exitCode: 1,
  },
  "pnpm install tarball": {
    output: "Error: ERR_PNPM_TARBALL_SIBLING_FETCH_FAILED Failed to fetch tarball for yaml@2.9.1\n",
    exitCode: 1,
  },
  "pnpm install clean-exit": { output: OUTDATED, exitCode: 0 },
  "pnpm add yaml": { output: OUTDATED, exitCode: 1 },
  "pnpm install --help": { output: OUTDATED, exitCode: 1 },
  "pnpm install --no-frozen-lockfile": { output: OUTDATED, exitCode: 1 },
  "pnpm install --fix-lockfile": { output: OUTDATED, exitCode: 1 },
  "pnpm install doc": { output: "help: ERR_PNPM_OUTDATED_LOCKFILE in documentation\n", exitCode: 1 },
  "pnpm install mixed": {
    output: `${OUTDATED}Error: ERR_PNPM_FETCH_404 GET https://registry.example/yaml: Not Found - 404\n`,
    exitCode: 1,
  },
  "pnpm install rewritten": { output: OUTDATED, exitCode: 1 },
});

const COMMANDS = [
  "pnpm install --frozen-lockfile",
  "pnpm install --frozen-lockfile",
  "pnpm i --frozen-lockfile",
  "pnpm --filter @w/a install --frozen-lockfile",
  "pnpm install --frozen-lockfile --offline",
  "pnpm install network404",
  "pnpm install networkfailed",
  "pnpm install tarball",
  "pnpm install clean-exit",
  "pnpm add yaml",
  "pnpm install --help",
  "pnpm install --no-frozen-lockfile",
  "pnpm install --fix-lockfile",
  "pnpm install doc",
  "pnpm install mixed",
  "pnpm install --frozen-lockfile && echo done",
  "set -o pipefail; pnpm install --frozen-lockfile | cat",
  "pnpm install $ARGS",
];

test("F08 pnpm-frozen-install: outdated lockfile hit, network and option mismatches silence, workflow parity with real Pi 1.12.0", () => {
  assertPiBaseline();
  assertHintWithinLimit(T05_HINTS.F08);
  const project = createProject();
  try {
    installStubTools(project, ["pnpm"]);
    const responses = [
      ...COMMANDS.map((command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] })),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, {
      responses,
      env: { ...F08_ENV, ARGS: "" },
    });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, COMMANDS.length + 1);
    assert.equal(loaded.providerRequests.length, COMMANDS.length + 1);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 3);
    for (const edit of edits) {
      assert.equal(edit.replacement.content.length, 2);
      assert.deepEqual(edit.replacement.content.at(-1), { type: "text", text: T05_HINTS.F08 });
    }
    const loadedProbeTurnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedProbeTurnEnds[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, loadedProbeTurnEnds[2].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, loadedProbeTurnEnds[3].toolResultEntryIds[0]);
    assert.equal(loadedProbeTurnEnds[0].toolResults[0].toolName, "bash");
    assert.equal(loadedProbeTurnEnds[0].toolResults[0].isError, true);

    const probeBashResults = loaded.probeRecords.filter(
      (record) => record.kind === "tool_result" && record.toolName === "bash",
    );
    assert.equal(probeBashResults[0].structuredContent?.exit_code, 1);
    assert.match(probeBashResults[0].structuredContent?.output ?? "", /^ERR_PNPM_OUTDATED_LOCKFILE/);
    assert.match(probeBashResults[2].structuredContent?.output ?? "", /^Error: ERR_PNPM_OUTDATED_LOCKFILE/);
    assert.equal(probeBashResults[4].structuredContent?.exit_code, 1);
    assert.match(probeBashResults[4].structuredContent?.output ?? "", /ERR_PNPM_META_FETCH_FAIL/);

    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));

    for (let requestIndex = 0; requestIndex < loaded.providerRequests.length; requestIndex += 1) {
      const hints = findHintBlocksInRequest(loaded, requestIndex);
      if (requestIndex === 0) assert.equal(hints.length, 0);
      else if (requestIndex <= 2) assert.equal(hints.length, 1);
      else if (requestIndex === 3) assert.equal(hints.length, 2);
      else {
        assert.equal(hints.length, 3);
        assert.deepEqual(hints.map((entry) => entry.hints), [
          [{ type: "text", text: T05_HINTS.F08 }],
          [{ type: "text", text: T05_HINTS.F08 }],
          [{ type: "text", text: T05_HINTS.F08 }],
        ]);
      }
    }
  } finally {
    project.cleanup();
  }
});

test("F08 pnpm-frozen-install: rewritten arguments and untrusted projects stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    installStubTools(project, ["pnpm"]);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pnpm install --frozen-lockfile" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const rewritten = runPi(project, {
      responses,
      env: F08_ENV,
      product: true,
      interfere: { rewriteCommand: "pnpm install rewritten" },
    });
    assert.equal(rewritten.status, 0, rewritten.stderr);
    assert.equal(contextEditEntries(rewritten).length, 0);
    assert.equal(finalAssistantText(rewritten), QUESTION);
    const rewrittenProbeResult = rewritten.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(rewrittenProbeResult.input.command, "pnpm install rewritten");
    assert.equal(rewrittenProbeResult.isError, true);

    const untrusted = runPi(project, { responses, env: F08_ENV, product: true, untrusted: true });
    assert.equal(untrusted.status, 0, untrusted.stderr);
    assert.equal(contextEditEntries(untrusted).length, 0);
    assert.equal(finalAssistantText(untrusted), QUESTION);
  } finally {
    project.cleanup();
  }
});
