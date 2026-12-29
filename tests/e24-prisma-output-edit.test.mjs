import assert from "node:assert/strict";
import test from "node:test";
import { assertPiBaseline, contextEditEntries, createProject, finalAssistantText, findHintBlocksInRequest } from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import {
  editCall,
  e24Hint,
  PRISMA_GENERATED_CLIENT,
  PRISMA_HEADER,
  PRISMA_OUTPUT_SCHEMA,
  QUESTION,
  readCall,
  runPairedWithReset,
  setupPrismaProject,
  stepResponses,
} from "./t19-helpers.mjs";

function setupOutputProject(project) {
  setupPrismaProject(project, {
    schema: PRISMA_OUTPUT_SCHEMA,
    files: {
      "src/generated/prisma/client.ts": PRISMA_GENERATED_CLIENT,
      "src/generated/client.ts": PRISMA_GENERATED_CLIENT,
    },
  });
}

test("E24 prisma-output-edit: an edit inside the explicit output directory hits while a look-alike directory stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("package.json"),
      readCall("prisma/schema.prisma"),
      readCall("src/generated/client.ts"),
      readCall("src/generated/prisma/client.ts"),
      editCall("src/generated/client.ts", "export type UserEmail = string;", "export type UserEmail = number;"),
      editCall("src/generated/prisma/client.ts", "export type UserEmail = string;", "export type UserEmail = number;"),
    ]);
    const { baseline, loaded } = runPairedWithReset(project, setupOutputProject, { responses });
    const expected = e24Hint("src/generated/prisma/client.ts");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(turnEnds.length, 7);
    assert.equal(edits[0].targetId, turnEnds[5].toolResultEntryIds[0]);
    assert.equal(turnEnds[4].toolResults[0].toolName, "edit");
    assert.equal(turnEnds[4].toolResults[0].isError, false);
    assert.equal(edits.some((edit) => edit.targetId === turnEnds[4].toolResultEntryIds[0]), false);
    assert.equal(contextEditEntries(baseline).length, 0);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /^Successfully replaced 1 block\(s\) in src\/generated\/prisma\/client\.ts\.$/);
    assert.equal(blocks[1].text.includes("UserEmail"), false);
    assert.equal(findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1).length, 1);
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
  } finally {
    project.cleanup();
  }
});

test("E24 prisma-output-edit: missing generated header before or after the edit keeps both edits silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = (target) =>
      setupPrismaProject(target, {
        schema: PRISMA_OUTPUT_SCHEMA,
        files: {
          "src/generated/prisma/removed-header.ts": PRISMA_GENERATED_CLIENT,
          "src/generated/prisma/no-header.ts": "export type OtherUser = string;\n",
        },
      });
    const responses = stepResponses([
      readCall("package.json"),
      readCall("prisma/schema.prisma"),
      readCall("src/generated/prisma/removed-header.ts"),
      readCall("src/generated/prisma/no-header.ts"),
      editCall("src/generated/prisma/removed-header.ts", PRISMA_HEADER, "// handwritten header"),
      editCall("src/generated/prisma/no-header.ts", "export type OtherUser = string;", "export type OtherUser = number;"),
    ]);
    const { baseline, loaded } = runPairedWithReset(project, setup, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(contextEditEntries(loaded).length, 0);
  } finally {
    project.cleanup();
  }
});
