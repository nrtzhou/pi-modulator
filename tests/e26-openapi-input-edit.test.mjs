import assert from "node:assert/strict";
import test from "node:test";
import { assertPiBaseline, contextEditEntries, createProject, finalAssistantText, findHintBlocksInRequest } from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import {
  editCall,
  e26Hint,
  openApiClientBody,
  QUESTION,
  readCall,
  runPairedWithReset,
  setupOpenApiProject,
  stepResponses,
} from "./t19-helpers.mjs";

test("E26 openapi-input-edit: metadata and formatting edits stay silent while a component structure change hits", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = (target) => setupOpenApiProject(target);
    const responses = stepResponses([
      readCall("package.json"),
      readCall("openapitools.json"),
      readCall("client/.openapi-generator/FILES"),
      readCall("client/models/Invoice.ts"),
      readCall("spec/invoices.json"),
      editCall("spec/invoices.json", '"version": "1"', '"version": "2"'),
      readCall("spec/invoices.json"),
      editCall("spec/invoices.json", '"total": { "type": "number" }', '"total": {"type":"number"}'),
      readCall("spec/invoices.json"),
      editCall("spec/invoices.json", '"total": {"type":"number"}', '"total": {"type":"string"}'),
    ]);
    const { baseline, loaded } = runPairedWithReset(project, setup, { responses });
    const expected = e26Hint("spec/invoices.json");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(turnEnds.length, 11);
    assert.equal(edits[0].targetId, turnEnds[9].toolResultEntryIds[0]);
    assert.equal(turnEnds[5].toolResults[0].toolName, "edit");
    assert.equal(turnEnds[7].toolResults[0].toolName, "edit");
    assert.equal(edits.some((edit) => edit.targetId === turnEnds[5].toolResultEntryIds[0]), false);
    assert.equal(edits.some((edit) => edit.targetId === turnEnds[7].toolResultEntryIds[0]), false);
    assert.equal(contextEditEntries(baseline).length, 0);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /^Successfully replaced 1 block\(s\) in spec\/invoices\.json\.$/);
    assert.equal(blocks[1].text.includes('"type"'), false);
    assert.equal(findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1).length, 1);
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
  } finally {
    project.cleanup();
  }
});

test("E26 openapi-input-edit: missing warned generated client corroboration keeps the input structure edit silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const noWarning = openApiClientBody().replace(
      /\/\*\*[\s\S]*?\*\/\n?/,
      "// handwritten client without generator warning\n",
    );
    const setup = (target) => setupOpenApiProject(target, { binding: noWarning });
    const responses = stepResponses([
      readCall("package.json"),
      readCall("openapitools.json"),
      readCall("client/.openapi-generator/FILES"),
      readCall("client/models/Invoice.ts"),
      readCall("spec/invoices.json"),
      editCall("spec/invoices.json", '"get": {}', '"post": {}'),
    ]);
    const { baseline, loaded } = runPairedWithReset(project, setup, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(contextEditEntries(loaded).length, 0);
  } finally {
    project.cleanup();
  }
});
