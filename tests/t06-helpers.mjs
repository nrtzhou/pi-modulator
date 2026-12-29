import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  contextEditEntries,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
} from "./harness.mjs";

export const QUESTION = "WAIT_CONFIRMATION?";
export const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

export function writeCommandStub(project, tool, specs, fallback = { output: "unexpected command\n", exit: 1 }) {
  const writeOutput = (label, text) => {
    const file = join(project.logsDir, `${tool}-${label}-${project.nextId()}.txt`);
    writeFileSync(file, text);
    return file;
  };
  const quotePattern = (text) =>
    text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("$", "\\$").replaceAll("`", "\\`");
  let script = '#!/bin/sh\nif [ -n "$T06_STUB_SLEEP" ]; then sleep "$T06_STUB_SLEEP"; fi\ncase "$*" in\n';
  for (const [command, spec] of Object.entries(specs)) {
    const file = writeOutput("case", spec.output);
    script += `  "${quotePattern(command)}")\n    cat '${file}'\n    exit ${spec.exit ?? 1}\n    ;;\n`;
  }
  const fallbackFile = writeOutput("fallback", fallback.output);
  script += `  *)\n    cat '${fallbackFile}'\n    exit ${fallback.exit ?? 1}\n    ;;\nesac\n`;
  const target = join(project.binDir, tool);
  writeFileSync(target, script);
  chmodSync(target, 0o755);
}

export function toolResultTurnEnds(run) {
  return run.probeRecords.filter(
    (record) => record.kind === "turn_end" && Array.isArray(record.toolResults) && record.toolResults.length === 1,
  );
}

export function assertSilentParity(baseline, loaded) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(contextEditEntries(loaded).length, 0);
  assert.equal(finalAssistantText(baseline), QUESTION);
  assert.equal(finalAssistantText(loaded), QUESTION);
  assert.ok(!loaded.stderr.includes("SENTINEL"));
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
}

export function assertDeliveredHint(loaded, hint, turnIndex) {
  const edits = contextEditEntries(loaded);
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: hint });
  const turnEnds = toolResultTurnEnds(loaded);
  assert.ok(turnEnds[turnIndex], `missing turn_end at index ${turnIndex}`);
  assert.equal(edits[0].targetId, turnEnds[turnIndex].toolResultEntryIds[0]);
  return edits[0];
}

export function assertHintFromRequestIndex(loaded, hint, hitTurnIndex) {
  for (let requestIndex = 0; requestIndex <= hitTurnIndex; requestIndex += 1) {
    assert.equal(findHintBlocksInRequest(loaded, requestIndex).length, 0, `request ${requestIndex} should have no hint`);
  }
  for (let requestIndex = hitTurnIndex + 1; requestIndex < loaded.providerRequests.length; requestIndex += 1) {
    const found = findHintBlocksInRequest(loaded, requestIndex);
    assert.equal(found.length, 1, `request ${requestIndex} should carry the delivered hint`);
    assert.deepEqual(found[0].hints, [{ type: "text", text: hint }]);
  }
}
