import assert from "node:assert/strict";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  SOURCE_LABEL,
} from "./harness.mjs";
import { createT03ProjectFiles, runT03, runT03BaselineAndLoaded } from "./t03-harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

test("R05 zero-hit-search-fallback: direct literal rg zero-hit with a unique seen symbol match reports its location", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(
      join(srcDir, "pay.ts"),
      "const untouched = 1;\nexport function computePrice(n: number) {\n  return n * 2;\n}\n",
    );
    writeFileSync(join(srcDir, "other.ts"), "export const other = 0;\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' src" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 3);
    assert.equal(loaded.providerRequests.length, 3);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);

    const edits = contextEditEntries(loaded);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(edits.length, 1);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /Command exited with code 1/);
    const hint = blocks[1].text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.match(hint, /src\/pay\.ts:2/);
    assert.match(hint, /computePrice/);
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

function assertNoR05Hint(run) {
  assert.equal(run.status, 0, run.stderr);
  assert.equal(contextEditEntries(run).length, 0);
  assert.equal(finalAssistantText(run), QUESTION);
}

function assertR05Hit(run, path, line, symbol) {
  const edits = contextEditEntries(run);
  assert.equal(edits.length, 1);
  const hint = edits[0].replacement.content.at(-1).text;
  assert.ok(hint.startsWith(SOURCE_LABEL));
  assert.ok(hint.includes(`${path}:${line}`));
  assert.ok(hint.includes(symbol));
  assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
  return hint;
}

test("R05 zero-hit-search-fallback: direct literal grep zero-hit also reports a unique seen symbol", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "grep -rn 'computePrices' src" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    assertR05Hit(loaded, "src/pay.ts", 1, "computePrice");
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("R05 zero-hit-search-fallback: compound, dynamic, regex, non-literal, absolute and unrelated zero-hit searches stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    writeFileSync(join(srcDir, "other.ts"), "export const other = 0;\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'unrelatedQuery' src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' missing-dir" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "set -o pipefail; rg -n 'computePrices' src | cat" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' src && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n $QUERY src" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrice.*' src/other.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrice|absent' src/other.ts" } }] },
      {
        kind: "toolCalls",
        calls: [{ name: "bash", args: { command: `rg -n 'computePrices' ${join(project.projectDir, "src")}` } }],
      },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "grep -n 'computePrices'" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "egrep 'computePrices' src/other.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "true" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses, env: { QUERY: "computePrices" } });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("R05 zero-hit-search-fallback: multiple seen matches or no seen match stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    writeFileSync(join(srcDir, "more.ts"), "export function computePricez(n: number) {\n  return n * 3;\n}\n");
    writeFileSync(join(srcDir, "other.ts"), "export const other = 0;\n");
    const multiples = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/more.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' src/other.ts" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR05Hint(multiples);

    writeFileSync(join(srcDir, "plain.ts"), "export function parseInput() {\n  return 1;\n}\n");
    const noMatch = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/plain.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' src/other.ts" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR05Hint(noMatch);

    writeFileSync(join(srcDir, "price.ts"), "export function computePrice() {\n  return 1;\n}\n");
    const weakMatch = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/price.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'compute' src/other.ts" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR05Hint(weakMatch);
  } finally {
    project.cleanup();
  }
});

test("R05 zero-hit-search-fallback: built-in successful grep with no matches and missing grep tool stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "grep", args: { pattern: "computePrices", path: "src" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const builtin = runT03BaselineAndLoaded(project, { responses, tools: "read,edit,write,bash,grep" });
    assert.equal(builtin.baseline.status, 0, builtin.baseline.stderr);
    assert.equal(builtin.loaded.status, 0, builtin.loaded.stderr);
    assert.equal(contextEditEntries(builtin.baseline).length, 0);
    assert.equal(contextEditEntries(builtin.loaded).length, 0);
    const grepProbe = builtin.loaded.probeRecords.find((record) => record.kind === "tool_result" && record.toolName === "grep");
    assert.equal(grepProbe.isError, false);
    assert.equal(grepProbe.content[0].text, "No matches found");
    assert.deepEqual(normalizedProviderRequests(builtin.loaded, true), normalizedProviderRequests(builtin.baseline, true));

    const missingTool = runT03(project, { responses });
    assertNoR05Hint(missingTool);
    assert.equal(missingTool.probeRecords.filter((record) => record.kind === "tool_result" && record.toolName === "grep").length, 0);
  } finally {
    project.cleanup();
  }
});

test("R05 zero-hit-search-fallback: exit 1 with actual error text or missing search executable stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    const stubPath = join(project.binDir, "rg");
    writeFileSync(stubPath, '#!/bin/sh\necho "rg: some actual error text"\nexit 1\n');
    chmodSync(stubPath, 0o755);
    const errorText = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' src" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR05Hint(errorText);
    const errorProbe = errorText.probeRecords.filter((record) => record.kind === "tool_result").at(-1);
    assert.equal(errorProbe.structuredContent.exit_code, 1);
    assert.match(errorProbe.structuredContent.output, /actual error text/);
  } finally {
    project.cleanup();
  }

  const missingExec = createProject();
  try {
    const minimalBin = join(missingExec.root, "minimal-bin");
    mkdirSync(minimalBin, { recursive: true });
    symlinkSync("/usr/bin/pi", join(minimalBin, "pi"));
    symlinkSync("/bin/bash", join(minimalBin, "bash"));
    symlinkSync("/bin/sh", join(minimalBin, "sh"));
    const srcDir = createT03ProjectFiles(missingExec);
    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    const run = runT03(missingExec, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' src" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
      env: { PATH: `${missingExec.root}/minimal-bin:${missingExec.binDir}` },
    });
    assertNoR05Hint(run);
    const probe = run.probeRecords.filter((record) => record.kind === "tool_result").at(-1);
    assert.equal(probe.structuredContent.exit_code, 127);
  } finally {
    missingExec.cleanup();
  }
});

test("R05 zero-hit-search-fallback: write invalidation, duplicate suppression, window boundary and sensitive evidence", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    writeFileSync(join(srcDir, "other.ts"), "export const other = 0;\n");
    const search = { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' src" } }] };

    const sameWrite = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "write", args: { path: "src/pay.ts", content: "export const changed = 1;\n" } }] },
        search,
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR05Hint(sameWrite);

    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    const unknownWrite = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "write", args: { path: join(srcDir, "pay.ts"), content: "export const changed = 1;\n" } }] },
        search,
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR05Hint(unknownWrite);

    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    const otherWrite = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "write", args: { path: "src/third.ts", content: "export const third = 1;\n" } }] },
        search,
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertR05Hit(otherWrite, "src/pay.ts", 1, "computePrice");

    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    const repeated = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        search,
        search,
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertR05Hit(repeated, "src/pay.ts", 1, "computePrice");
    assert.equal(contextEditEntries(repeated).length, 1);

    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    for (let index = 0; index < 16; index += 1) writeFileSync(join(srcDir, `f${index}.ts`), `export const f${index} = ${index};\n`);
    const buildResponses = (fillerCount) => [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      ...Array.from({ length: fillerCount }, (_, index) => ({
        kind: "toolCalls",
        calls: [{ name: "read", args: { path: `src/f${index}.ts` } }],
      })),
      search,
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const within = runT03(project, { responses: buildResponses(15) });
    assertR05Hit(within, "src/pay.ts", 1, "computePrice");
    const dropped = runT03(project, { responses: buildResponses(16) });
    assertNoR05Hint(dropped);

    writeFileSync(join(srcDir, "pay.ts"), `export function computePrice() { return "${"ghp_" + "a".repeat(24)}"; }\n`);
    const sensitive = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        search,
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR05Hint(sensitive);
  } finally {
    project.cleanup();
  }
});

test("R05 zero-hit-search-fallback: untrusted, blocked, rewritten arguments, unknown rewrite and cancel stay silent; invalid does not poison", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export function computePrice(n: number) {\n  return n * 2;\n}\n");
    writeFileSync(join(srcDir, "other.ts"), "export const other = 0;\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' src" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const untrusted = runT03BaselineAndLoaded(project, { responses, untrusted: true });
    assert.equal(untrusted.baseline.status, 0, untrusted.baseline.stderr);
    assert.equal(untrusted.loaded.status, 0, untrusted.loaded.stderr);
    assert.equal(contextEditEntries(untrusted.baseline).length, 0);
    assert.equal(contextEditEntries(untrusted.loaded).length, 0);
    assert.deepEqual(normalizedProviderRequests(untrusted.loaded, true), normalizedProviderRequests(untrusted.baseline, true));

    const blocked = runT03(project, {
      responses,
      interfere: { blockToolCall: true, blockToolName: "bash" },
    });
    assertNoR05Hint(blocked);

    const rewritten = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "echo hi" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
      interfere: { rewriteBashCommand: "rg -n 'computePrices' src" },
    });
    assertNoR05Hint(rewritten);

    const notPoisoned = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "echo hi" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rg -n 'computePrices' src" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
      interfere: { rewriteBashCommand: "rg -n 'computePrices' src", rewriteOnce: true },
    });
    assertR05Hit(notPoisoned, "src/pay.ts", 1, "computePrice");
    const turnEnds = notPoisoned.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(contextEditEntries(notPoisoned)[0].targetId, turnEnds[2].toolResultEntryIds[0]);

    const replaced = runT03(project, {
      responses,
      interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED zero output" }] },
    });
    assertNoR05Hint(replaced);

    const cancelled = runT03(project, { responses, interfere: { abortInToolResult: true } });
    assert.equal(cancelled.status, 0, cancelled.stderr);
    assert.equal(contextEditEntries(cancelled).length, 0);
  } finally {
    project.cleanup();
  }
});
