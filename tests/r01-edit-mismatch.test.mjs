import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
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

test("R01 edit-mismatch: uniquely locatable edit target in previously read content reports only its line number", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(
      join(srcDir, "pay.ts"),
      "export const price = (n: number) => n * 2;\nexport const tax = 1;\n",
    );
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      {
        kind: "toolCalls",
        calls: [
          {
            name: "edit",
            args: { path: "src/pay.ts", edits: [{ oldText: "  export const tax = 1;", newText: "export const tax = 2;" }] },
          },
        ],
      },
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
    assert.match(blocks[0].text, /Could not find/);
    const hint = blocks[1].text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.match(hint, /src\/pay\.ts/);
    assert.match(hint, /第 2 行/);
    assert.ok(!hint.includes("export const tax"));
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

function assertNoR01Hint(run) {
  assert.equal(run.status, 0, run.stderr);
  assert.equal(contextEditEntries(run).length, 0);
  assert.equal(finalAssistantText(run), QUESTION);
}

function assertR01Hit(run, line) {
  const edits = contextEditEntries(run);
  assert.equal(edits.length, 1);
  const hint = edits[0].replacement.content.at(-1).text;
  assert.ok(hint.startsWith(SOURCE_LABEL));
  assert.match(hint, /src\/pay\.ts/);
  assert.match(hint, new RegExp(`第 ${line} 行`));
  assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
  return hint;
}

test("R01 edit-mismatch: multiple occurrences and native multi-match failures stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "const dup = 1;\nconst dup = 1;\n");
    const seenMulti = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            {
              name: "edit",
              args: { path: "src/pay.ts", edits: [{ oldText: "  const dup = 1;", newText: "const dup = 2;" }] },
            },
          ],
        },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR01Hint(seenMulti);

    const nativeMulti = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            {
              name: "edit",
              args: { path: "src/pay.ts", edits: [{ oldText: "const dup = 1;", newText: "const dup = 2;" }] },
            },
          ],
        },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR01Hint(nativeMulti);
    const probe = nativeMulti.probeRecords.filter((record) => record.kind === "tool_result").at(-1);
    assert.match(probe.content?.[0]?.text ?? "", /Found 2 occurrences/);
  } finally {
    project.cleanup();
  }
});

test("R01 edit-mismatch: native edit failure with no prior read, unrelated old text or successful edit stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    const mismatchCall = {
      kind: "toolCalls",
      calls: [
        { name: "edit", args: { path: "src/pay.ts", edits: [{ oldText: "  const two = 2;", newText: "const two = 3;" }] } },
      ],
    };
    const noPriorRead = runT03(project, {
      responses: [mismatchCall, { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }],
    });
    assertNoR01Hint(noPriorRead);

    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    const unrelated = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            {
              name: "edit",
              args: { path: "src/pay.ts", edits: [{ oldText: "totally absent snippet", newText: "x" }] },
            },
          ],
        },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR01Hint(unrelated);

    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    const success = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            {
              name: "edit",
              args: { path: "src/pay.ts", edits: [{ oldText: "const two = 2;", newText: "const two = 3;" }] },
            },
          ],
        },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR01Hint(success);
    const readProbe = success.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(readProbe.at(-1).isError, false);
  } finally {
    project.cleanup();
  }
});

test("R01 edit-mismatch: existing line clue, pi-lens style block, untrusted, rewritten path, unknown rewrite and cancel stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    writeFileSync(join(srcDir, "other.ts"), "const one = 1;\nconst two = 2;\n");
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      {
        kind: "toolCalls",
        calls: [
          { name: "edit", args: { path: "src/pay.ts", edits: [{ oldText: "  const two = 2;", newText: "const two = 3;" }] } },
        ],
      },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const existingClue = runT03(project, {
      responses,
      interfere: { appendResultBlockTool: "edit", appendResultBlock: "src/pay.ts:2: const two = 2;" },
    });
    assertNoR01Hint(existingClue);
    assert.equal(existingClue.probeRecords.filter((r) => r.kind === "tool_result").at(-1).content.length, 2);

    const blocked = runT03(project, {
      responses,
      interfere: { blockToolCall: true, blockToolName: "edit" },
    });
    assertNoR01Hint(blocked);

    const untrusted = runT03(project, { responses, untrusted: true });
    assertNoR01Hint(untrusted);

    const rewritten = runT03(project, {
      responses,
      interfere: { rewritePathTool: "edit", rewritePath: "src/other.ts" },
    });
    assertNoR01Hint(rewritten);
    const rewrittenEdit = rewritten.probeRecords.filter((r) => r.kind === "tool_result").at(-1);
    assert.equal(rewrittenEdit.input.path, "src/other.ts");

    const replaced = runT03(project, {
      responses,
      interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED edit failure" }] },
    });
    assertNoR01Hint(replaced);

    const cancelled = runT03(project, { responses, interfere: { abortInToolResult: true } });
    assert.equal(cancelled.status, 0, cancelled.stderr);
    assert.equal(contextEditEntries(cancelled).length, 0);
  } finally {
    project.cleanup();
  }
});

test("R01 edit-mismatch: later writes to the same path or unknown path invalidate the read snapshot; other writes do not", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    const failingEdit = {
      kind: "toolCalls",
      calls: [
        { name: "edit", args: { path: "src/pay.ts", edits: [{ oldText: "  const two = 2;", newText: "const two = 3;" }] } },
      ],
    };
    const sameWrite = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            { name: "write", args: { path: "src/pay.ts", content: "const changed = 9;\n" } },
          ],
        },
        failingEdit,
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR01Hint(sameWrite);

    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    const unknownWrite = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            {
              name: "write",
              args: { path: join(srcDir, "pay.ts"), content: "const changed = 9;\n" },
            },
          ],
        },
        failingEdit,
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR01Hint(unknownWrite);

    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    const otherWrite = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            { name: "write", args: { path: "src/other.ts", content: "const other = 1;\n" } },
          ],
        },
        failingEdit,
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertR01Hit(otherWrite, 2);
  } finally {
    project.cleanup();
  }
});

test("R01 edit-mismatch: repeated identical failure is reported once and multi-edit failure names edits[1]", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    const repeated = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            { name: "edit", args: { path: "src/pay.ts", edits: [{ oldText: "  const two = 2;", newText: "const two = 3;" }] } },
          ],
        },
        {
          kind: "toolCalls",
          calls: [
            { name: "edit", args: { path: "src/pay.ts", edits: [{ oldText: "  const two = 2;", newText: "const two = 3;" }] } },
          ],
        },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertR01Hit(repeated, 2);
    assert.equal(contextEditEntries(repeated).length, 1);

    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    const multiEdit = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            {
              name: "edit",
              args: {
                path: "src/pay.ts",
                edits: [
                  { oldText: "const one = 1;", newText: "const one = 9;" },
                  { oldText: "  const two = 2;", newText: "const two = 3;" },
                ],
              },
            },
          ],
        },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertR01Hit(multiEdit, 2);
  } finally {
    project.cleanup();
  }
});

test("R01 edit-mismatch: history window boundary keeps edited target locatable at 15 results and drops at 16", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    for (let index = 0; index < 16; index += 1) writeFileSync(join(srcDir, `f${index}.ts`), `export const f${index} = ${index};\n`);
    writeFileSync(join(srcDir, "pay.ts"), "const one = 1;\nconst two = 2;\n");
    const buildResponses = (fillerCount) => [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      ...Array.from({ length: fillerCount }, (_, index) => ({
        kind: "toolCalls",
        calls: [{ name: "read", args: { path: `src/f${index}.ts` } }],
      })),
      {
        kind: "toolCalls",
        calls: [
          { name: "edit", args: { path: "src/pay.ts", edits: [{ oldText: "  const two = 2;", newText: "const two = 3;" }] } },
        ],
      },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const within = runT03(project, { responses: buildResponses(15) });
    assertR01Hit(within, 2);
    assert.equal(contextEditEntries(within).length, 1);
    const dropped = runT03(project, { responses: buildResponses(16) });
    assertNoR01Hint(dropped);
  } finally {
    project.cleanup();
  }
});

test("R01 edit-mismatch: sensitive previously read content is not reused for line hints", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const srcDir = createT03ProjectFiles(project);
    writeFileSync(join(srcDir, "pay.ts"), `const token = "${"ghp_" + "a".repeat(24)}";\nconst two = 2;\n`);
    const run = runT03(project, {
      responses: [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            { name: "edit", args: { path: "src/pay.ts", edits: [{ oldText: "  const two = 2;", newText: "const two = 3;" }] } },
          ],
        },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertNoR01Hint(run);
  } finally {
    project.cleanup();
  }
});
