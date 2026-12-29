import assert from "node:assert/strict";
import test from "node:test";
import { assertPiBaseline, contextEditEntries, createProject, finalAssistantText, findHintBlocksInRequest } from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import {
  editCall,
  e23Hint,
  QUESTION,
  readCall,
  runPairedWithReset,
  setupPrismaProject,
  stepResponses,
} from "./t19-helpers.mjs";

test("E23 prisma-client: a real model-field edit hits after a comment-only edit stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = (target) => setupPrismaProject(target);
    const responses = stepResponses([
      readCall("package.json"),
      readCall("prisma/schema.prisma"),
      editCall("prisma/schema.prisma", "  // owner note", "  // owner note revised"),
      readCall("prisma/schema.prisma"),
      editCall("prisma/schema.prisma", "  email String @unique", "  email String? @unique"),
    ]);
    const { baseline, loaded } = runPairedWithReset(project, setup, { responses });
    const expected = e23Hint("prisma/schema.prisma");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(turnEnds.length, 6);
    assert.equal(edits[0].targetId, turnEnds[4].toolResultEntryIds[0]);
    assert.equal(turnEnds[2].toolResults[0].toolName, "edit");
    assert.equal(turnEnds[2].toolResults[0].isError, false);
    assert.equal(edits.some((edit) => edit.targetId === turnEnds[2].toolResultEntryIds[0]), false);
    assert.equal(contextEditEntries(baseline).length, 0);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /^Successfully replaced 1 block\(s\) in prisma\/schema\.prisma\.$/);
    assert.equal(blocks[1].text.includes("owner note"), false);
    assert.equal(blocks[1].text.includes("email"), false);
    assert.equal(blocks[1].text.includes("@unique"), false);
    assert.equal(findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1).length, 1);
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
  } finally {
    project.cleanup();
  }
});

test("E23 prisma-client: missing Prisma package evidence or client generator keeps the field edit silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const variants = [
      {
        name: "package without Prisma dependency",
        setup: (target) => setupPrismaProject(target, { packageJson: { dependencies: { lodash: "^4.17.21" } } }),
      },
      {
        name: "schema without client generator",
        setup: (target) =>
          setupPrismaProject(target, {
            schema: [
              "generator docs {",
              '  provider = "prisma-docs"',
              "}",
              "",
              "model User {",
              "  id    Int    @id @default(autoincrement())",
              "  email String @unique",
              "}",
              "",
            ].join("\n"),
          }),
      },
    ];
    for (const variant of variants) {
      const responses = stepResponses([
        readCall("package.json"),
        readCall("prisma/schema.prisma"),
        editCall("prisma/schema.prisma", "  email String @unique", "  email String? @unique"),
      ]);
      const { baseline, loaded } = runPairedWithReset(project, variant.setup, { responses });
      assertSilentRun(baseline, loaded);
      assert.equal(contextEditEntries(loaded).length, 0, variant.name);
    }
  } finally {
    project.cleanup();
  }
});
