import assert from "node:assert/strict";
import test from "node:test";
import { assertPiBaseline, contextEditEntries, createProject, finalAssistantText, findHintBlocksInRequest } from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import {
  editCall,
  e25Hint,
  OPENAPI_CONFIG,
  openApiClientBody,
  QUESTION,
  readCall,
  runPairedWithReset,
  setupOpenApiProject,
  stepResponses,
} from "./t19-helpers.mjs";

test("E25 openapi-binding-edit: a listed warned binding hits while an unlisted manual client stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = (target) => setupOpenApiProject(target, { manual: openApiClientBody() });
    const responses = stepResponses([
      readCall("package.json"),
      readCall("openapitools.json"),
      readCall("spec/invoices.json"),
      readCall("client/.openapi-generator/FILES"),
      readCall("client/models/Invoice.ts"),
      readCall("client/models/Manual.ts"),
      editCall("client/models/Manual.ts", "total?: number", "total?: string"),
      editCall("client/models/Invoice.ts", "total?: number", "total?: string"),
    ]);
    const { baseline, loaded } = runPairedWithReset(project, setup, { responses });
    const expected = e25Hint("client/models/Invoice.ts");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(turnEnds.length, 9);
    assert.equal(edits[0].targetId, turnEnds[7].toolResultEntryIds[0]);
    assert.equal(turnEnds[6].toolResults[0].toolName, "edit");
    assert.equal(turnEnds[6].toolResults[0].isError, false);
    assert.equal(edits.some((edit) => edit.targetId === turnEnds[6].toolResultEntryIds[0]), false);
    assert.equal(contextEditEntries(baseline).length, 0);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /^Successfully replaced 1 block\(s\) in client\/models\/Invoice\.ts\.$/);
    assert.equal(blocks[1].text.includes("total?:"), false);
    assert.equal(blocks[1].text.includes("OpenAPI Generator (https"), false);
    assert.equal(findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1).length, 1);
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
  } finally {
    project.cleanup();
  }
});

test("E25 openapi-binding-edit: an ambiguous active generator mapping keeps the binding edit silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const config = {
      "generator-cli": {
        version: "7.14.0",
        generators: {
          billing: OPENAPI_CONFIG["generator-cli"].generators.billing,
          reports: { generatorName: "typescript-axios", inputSpec: "spec/reports.json", output: "client" },
        },
      },
    };
    const setup = (target) => setupOpenApiProject(target, { config });
    const responses = stepResponses([
      readCall("package.json"),
      readCall("openapitools.json"),
      readCall("spec/invoices.json"),
      readCall("client/.openapi-generator/FILES"),
      readCall("client/models/Invoice.ts"),
      editCall("client/models/Invoice.ts", "total?: number", "total?: string"),
    ]);
    const { baseline, loaded } = runPairedWithReset(project, setup, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(contextEditEntries(loaded).length, 0);
  } finally {
    project.cleanup();
  }
});
