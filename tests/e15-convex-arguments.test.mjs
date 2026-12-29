import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
} from "./harness.mjs";
import { assertHintDeliveries } from "./t09-helpers.mjs";
import {
  e15Hint,
  editCall,
  QUESTION,
  readCall,
  runFrameworkPair,
  SENTINEL,
  writeFiles,
} from "./e13-e17-helpers.mjs";

const PACKAGE = JSON.stringify({ dependencies: { convex: "^1.20.0" } });

test("E15 convex-arguments: public handlers gaining a second argument hit while validated, internal, spread and existing handlers stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        "package.json": PACKAGE,
        "convex/validated.ts": `import { v } from "convex/values";
import { query } from "./_generated/server";
export const invoice = query({ handler: async (ctx) => null });
`,
        "convex/internal.ts": `import { internalQuery } from "./_generated/server";
export const hidden = internalQuery({ handler: async (ctx) => null });
`,
        "convex/spread.ts": `import { query } from "./_generated/server";
import { shared } from "./shared";
export const spreadOrder = query({ handler: async (ctx) => null });
`,
        "convex/existing.ts": `import { query } from "./_generated/server";
export const existingOrder = query({ handler: async (ctx, args) => null });
`,
        "convex/orders.ts": `import { v } from "convex/values";
import { query } from "./_generated/server";
export const order = query({ handler: async (ctx) => null });
`,
        "convex/admin/orders.ts": `import { mutation } from "../_generated/server";
export const create = mutation({
  handler: async function handle(ctx) { return null; },
});
`,
      });
    const responses = [
      readCall("package.json"),
      readCall("convex/validated.ts"),
      editCall(
        "convex/validated.ts",
        "export const invoice = query({ handler: async (ctx) => null });",
        'export const invoice = query({ args: { key: v.string() }, handler: async (ctx, args) => args.key });',
      ),
      readCall("convex/internal.ts"),
      editCall(
        "convex/internal.ts",
        "export const hidden = internalQuery({ handler: async (ctx) => null });",
        "export const hidden = internalQuery({ handler: async (ctx, args) => args.key });",
      ),
      readCall("convex/spread.ts"),
      editCall(
        "convex/spread.ts",
        "export const spreadOrder = query({ handler: async (ctx) => null });",
        "export const spreadOrder = query({ ...shared, handler: async (ctx, args) => args.key });",
      ),
      readCall("convex/existing.ts"),
      editCall(
        "convex/existing.ts",
        "export const existingOrder = query({ handler: async (ctx, args) => null });",
        "export const existingOrder = query({ handler: async (ctx, args) => args.key });",
      ),
      readCall("convex/orders.ts"),
      editCall(
        "convex/orders.ts",
        "export const order = query({ handler: async (ctx) => null });",
        "export const order = query({ handler: async (ctx, args) => args.key });",
      ),
      readCall("convex/admin/orders.ts"),
      editCall(
        "convex/admin/orders.ts",
        "  handler: async function handle(ctx) { return null; },",
        "  handler: async function handle(ctx, args) { return args.key; },",
      ),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = [e15Hint("convex/orders.ts"), e15Hint("convex/admin/orders.ts")];
    for (const hint of expected) assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    const edits = assertHintDeliveries(baseline, loaded, expected);
    assert.equal(edits.length, 2);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, 14);
    assert.equal(baseline.providerRequests.length, 14);
    for (const edit of edits) {
      const hint = edit.replacement.content.at(-1).text;
      assert.equal(hint.includes("args.key"), false);
      assert.equal(hint.includes("existingOrder"), false);
    }
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[10].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[12].toolResultEntryIds[0]);
    for (const turn of turnEnds.slice(0, 13)) assert.equal(turn.toolResults[0].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 10).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 11).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 13).length, 2);
    assert.deepEqual(findHintBlocksInRequest(loaded, 13).map((item) => item.hints), expected.map((hint) => [{ type: "text", text: hint }]));
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});
