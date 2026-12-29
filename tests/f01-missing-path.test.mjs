import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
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

test("F01 missing-path: nearby path seen in verified read history is suggested without claiming the file exists", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export const price = (n: number) => n * 2;\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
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
    assert.match(blocks[0].text, /ENOENT/);
    const hint = blocks[1].text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.match(hint, /src\/pay\.ts/);
    assert.match(hint, /未重新检查/);
    assert.match(hint, /不确认仍存在/);
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);

    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[1].toolResultEntryIds[0]);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    assert.equal(findHintBlocksInRequest(baseline, 2).length, 0);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

function assertQuietParity(baseline, loaded) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(contextEditEntries(loaded).length, 0);
  assert.equal(finalAssistantText(baseline), finalAssistantText(loaded));
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
}

test("F01 missing-path: unsafe, hidden, sensitive, absolute, traversal, unseen and non-matching adjacent paths stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    mkdirSync(join(srcDir, "secrets"), { recursive: true });
    mkdirSync(join(project.projectDir, "other"), { recursive: true });
    writeFileSync(join(srcDir, "pay.ts"), "export const price = 1;\n");
    writeFileSync(join(srcDir, ".pay.ts"), "hidden\n");
    writeFileSync(join(srcDir, "secrets", "pay.ts"), "secret value\n");
    writeFileSync(join(srcDir, "abs.ts"), "absolute\n");
    writeFileSync(join(srcDir, "gone.ts"), "gone\n");
    const absBase = join(project.projectDir, "src");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.mjs" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "other/payy.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payyy.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/unseen.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/bad name.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/.pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/.payy.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/secrets/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/secrets/payy.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: `${absBase}/payy.ts` } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/../src/payy.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: `${absBase}/abs.ts` } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/abss.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runT03BaselineAndLoaded(project, { responses });
    assertQuietParity(baseline, loaded);
    assert.equal(loaded.providerRequests.length, 15);
    assert.equal(loaded.probeRecords.filter((r) => r.kind === "tool_result").length, 14);
  } finally {
    project.cleanup();
  }
});

test("F01 missing-path: rereading the same deleted path (stem distance zero) stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "gone.ts"), "gone\n");
    const run = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/gone.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "rm src/gone.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/gone.ts" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(contextEditEntries(run).length, 0);
    assert.equal(finalAssistantText(run), QUESTION);
  } finally {
    project.cleanup();
  }
});

test("F01 missing-path: two similar read candidates are ambiguous and stay silent, while rereading one path is not", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export const a = 1;\n");
    writeFileSync(join(srcDir, "payy.ts"), "export const b = 1;\n");
    const ambiguousResponses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pays.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const ambiguous = runT03BaselineAndLoaded(project, { responses: ambiguousResponses });
    assertQuietParity(ambiguous.baseline, ambiguous.loaded);

    const duplicateReadResponses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payz.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const unique = runT03BaselineAndLoaded(project, { responses: duplicateReadResponses });
    assert.equal(unique.loaded.status, 0, unique.loaded.stderr);
    const edits = contextEditEntries(unique.loaded);
    assert.equal(edits.length, 1);
    assert.match(edits[0].replacement.content.at(-1).text, /src\/pay\.ts/);
  } finally {
    project.cleanup();
  }
});

test("F01 missing-path: verified write to candidate path or unknown path invalidates earlier read snapshots, other writes do not", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export const price = 2;\n");
    const sameWrite = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "write", args: { path: "src/pay.ts", content: "export const price = 3;\n" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const sameRun = runT03(project, { responses: sameWrite });
    assert.equal(sameRun.status, 0, sameRun.stderr);
    assert.equal(contextEditEntries(sameRun).length, 0);

    const unknownWrite = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      {
        kind: "toolCalls",
        calls: [
          {
            name: "write",
            args: { path: join(project.projectDir, "src", "pay.ts"), content: "export const price = 4;\n" },
          },
        ],
      },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const unknownRun = runT03(project, { responses: unknownWrite });
    assert.equal(unknownRun.status, 0, unknownRun.stderr);
    assert.equal(contextEditEntries(unknownRun).length, 0);

    writeFileSync(join(srcDir, "pay.ts"), "export const price = 2;\n");
    const otherWrite = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "write", args: { path: "src/other.ts", content: "export const other = 1;\n" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const otherRun = runT03(project, { responses: otherWrite });
    assert.equal(otherRun.status, 0, otherRun.stderr);
    const otherEdits = contextEditEntries(otherRun);
    assert.equal(otherEdits.length, 1);
    assert.match(otherEdits[0].replacement.content.at(-1).text, /src\/pay\.ts/);
  } finally {
    project.cleanup();
  }
});

test("F01 missing-path: same missing/candidate pair is reported only once in history", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export const price = 2;\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const run = runT03(project, { responses });
    assert.equal(run.status, 0, run.stderr);
    const edits = contextEditEntries(run);
    assert.equal(edits.length, 1);
    const turnEnds = run.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[1].toolResultEntryIds[0]);
    assert.notEqual(edits[0].targetId, turnEnds[2].toolResultEntryIds[0]);
    assert.equal(findHintBlocksInRequest(run, 3).length, 1);
  } finally {
    project.cleanup();
  }
});

test("F01 missing-path: history window boundary keeps a read from 15 intervening results and drops it at 16", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    for (let index = 0; index < 16; index += 1) writeFileSync(join(srcDir, `f${index}.ts`), `export const f${index} = ${index};\n`);
    writeFileSync(join(srcDir, "pay.ts"), "export const price = 2;\n");
    const buildResponses = (fillerCount) => [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      ...Array.from({ length: fillerCount }, (_, index) => ({
        kind: "toolCalls",
        calls: [{ name: "read", args: { path: `src/f${index}.ts` } }],
      })),
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const within = runT03(project, { responses: buildResponses(15) });
    assert.equal(within.status, 0, within.stderr);
    assert.equal(contextEditEntries(within).length, 1);
    const dropped = runT03(project, { responses: buildResponses(16) });
    assert.equal(dropped.status, 0, dropped.stderr);
    assert.equal(contextEditEntries(dropped).length, 0);
  } finally {
    project.cleanup();
  }
});

test("F01 missing-path: untrusted project, blocked read, rewritten arguments and unknown rewrites never deliver or poison later evidence", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export const price = 2;\n");

    const untrustedResponses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const untrusted = runT03BaselineAndLoaded(project, { responses: untrustedResponses, untrusted: true });
    assertQuietParity(untrusted.baseline, untrusted.loaded);

    const blocked = runT03(project, {
      responses: untrustedResponses,
      interfere: { blockToolCall: true, blockToolName: "read", blockAfter: 1 },
    });
    assert.equal(blocked.status, 0, blocked.stderr);
    assert.equal(contextEditEntries(blocked).length, 0);

    const rewritten = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
      interfere: { rewritePathTool: "read", rewritePath: "src/othermissing.ts", rewriteOnce: true },
    });
    assert.equal(rewritten.status, 0, rewritten.stderr);
    assert.equal(contextEditEntries(rewritten).length, 0);

    const notPoisoned = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
      interfere: { rewritePathTool: "read", rewritePath: "src/othermissing.ts", rewriteOnce: true },
    });
    assert.equal(notPoisoned.status, 0, notPoisoned.stderr);
    const edits = contextEditEntries(notPoisoned);
    assert.equal(edits.length, 1);
    const turnEnds = notPoisoned.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[2].toolResultEntryIds[0]);
    assert.match(edits[0].replacement.content.at(-1).text, /src\/pay\.ts/);

    const replaced = runT03(project, {
      responses: untrustedResponses,
      interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED no such file or directory" }] },
    });
    assert.equal(replaced.status, 0, replaced.stderr);
    assert.equal(contextEditEntries(replaced).length, 0);

    const cancelled = runT03(project, {
      responses: untrustedResponses,
      interfere: { abortInToolResult: true },
    });
    assert.equal(cancelled.status, 0, cancelled.stderr);
    assert.equal(contextEditEntries(cancelled).length, 0);
  } finally {
    project.cleanup();
  }
});

test("F01 missing-path: successful read and out-of-project skill read are quiet; over-limit hint is dropped", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "export const price = 2;\n");
    writeFileSync(join(project.root, "skill.md"), "# skill\nread me\n");
    const longName = "a".repeat(140);
    writeFileSync(join(srcDir, `${longName}.ts`), "export const long = 1;\n");
    const quietResponses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: join(project.root, "skill.md") } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const quiet = runT03BaselineAndLoaded(project, { responses: quietResponses });
    assertQuietParity(quiet.baseline, quiet.loaded);

    const longResponses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: `src/${longName}.ts` } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: `src/${longName}y.ts` } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const longRun = runT03(project, { responses: longResponses });
    assert.equal(longRun.status, 0, longRun.stderr);
    assert.equal(contextEditEntries(longRun).length, 0);
    assert.equal(finalAssistantText(longRun), QUESTION);
  } finally {
    project.cleanup();
  }
});
