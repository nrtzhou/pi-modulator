import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
} from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import {
  editCall,
  e41Hint,
  QUESTION,
  readCall,
  runContractPair,
  SENTINEL,
  stepResponses,
  writeCall,
  writeFiles,
} from "./e40-e42-helpers.mjs";

const SUMMARY_BEFORE = `export function buildSummary(items) {
  return { total: items.length, count: items.length };
}
`;

const RETURN_LINE_OLD = "  return { total: items.length, count: items.length };";
const RETURN_LINE_REMOVED = "  return { count: items.length };";

const SUMMARY_AFTER = `export function buildSummary(items) {
  return { count: items.length };
}
`;

const CART = `import { buildSummary } from "./summary.mjs";

export function totalOf(items) {
  const summary = buildSummary(items);
  return summary.total;
}
`;

function summaryFixture(project) {
  writeFiles(project, {
    "src/summary.mjs": SUMMARY_BEFORE,
    "src/cart.mjs": CART,
  });
}

test("E41 return-shape-guard: removing a top-level returned key hints a previously read property access", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("src/summary.mjs"),
      readCall("src/cart.mjs"),
      editCall("src/summary.mjs", RETURN_LINE_OLD, RETURN_LINE_REMOVED),
    ]);
    const { baseline, loaded } = runContractPair(project, () => summaryFixture(project), { responses });
    const expected = e41Hint("src/summary.mjs", "buildSummary", "total", "src/cart.mjs:5");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    const hint = edits[0].replacement.content.at(-1).text;
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(hint.includes("items.length"), false);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.ok(edits[0].replacement.content[0].text.startsWith("Successfully replaced 1 block(s)"));
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(loaded).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[2].toolResultEntryIds[0]);
    assert.equal(turnEnds[2].toolResults[0].toolName, "edit");
    assert.equal(turnEnds[2].toolResults[0].isError, false);
  } finally {
    project.cleanup();
  }
});

const SUMMARY_ADD = `export function buildSummary(items) {
  return { total: items.length, count: items.length, currency: "USD" };
}
`;

const SUMMARY_SPREAD = `export function buildSummary(items) {
  return { ...items, count: items.length };
}
`;

const SUMMARY_SYNCED = `export function buildSummary(items) {
  return { count: items.length };
}
`;

const SUMMARY_OTHER = `export function buildSummary(items) {
  return { total: items.length, count: items.length };
}
`;

function propertyConsumer(source, property) {
  return `import { buildSummary } from "${source}";

export function totalOf(items) {
  const summary = buildSummary(items);
  return summary.${property};
}
`;
}

const CART_DYNAMIC = `import { buildSummary } from "./summary.mjs";

export function read(items, key) {
  const summary = buildSummary(items);
  return summary[key];
}
`;

test("E41 return-shape-guard: additive keys, spread returns, synced or dynamic consumers and same-name other modules stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("src/shape-add.mjs"),
      readCall("src/cart-add.mjs"),
      readCall("src/shape-spread.mjs"),
      readCall("src/cart-spread.mjs"),
      readCall("src/shape-synced.mjs"),
      readCall("src/cart-synced.mjs"),
      readCall("src/summary.mjs"),
      readCall("src/cart-dynamic.mjs"),
      readCall("src/other/summary.mjs"),
      readCall("src/mixed-cart.mjs"),
      editCall("src/shape-add.mjs", RETURN_LINE_OLD, '  return { total: items.length, count: items.length, currency: "USD" };'),
      editCall("src/shape-spread.mjs", RETURN_LINE_OLD, "  return { ...items, count: items.length };"),
      editCall("src/shape-synced.mjs", RETURN_LINE_OLD, RETURN_LINE_REMOVED),
      editCall("src/summary.mjs", RETURN_LINE_OLD, RETURN_LINE_REMOVED),
    ]);
    const { baseline, loaded } = runContractPair(
      project,
      () => {
        writeFiles(project, {
          "src/shape-add.mjs": SUMMARY_BEFORE,
          "src/cart-add.mjs": propertyConsumer("./shape-add.mjs", "total"),
          "src/shape-spread.mjs": SUMMARY_BEFORE,
          "src/cart-spread.mjs": propertyConsumer("./shape-spread.mjs", "total"),
          "src/shape-synced.mjs": SUMMARY_BEFORE,
          "src/cart-synced.mjs": propertyConsumer("./shape-synced.mjs", "count"),
          "src/summary.mjs": SUMMARY_BEFORE,
          "src/cart-dynamic.mjs": CART_DYNAMIC,
          "src/other/summary.mjs": SUMMARY_OTHER,
          "src/mixed-cart.mjs": propertyConsumer("./other/summary.mjs", "total"),
        });
      },
      { responses },
    );
    assertSilentRun(baseline, loaded);
    assert.notEqual(SUMMARY_ADD, SUMMARY_BEFORE);
    assert.notEqual(SUMMARY_SPREAD, SUMMARY_BEFORE);
    assert.notEqual(SUMMARY_SYNCED, SUMMARY_BEFORE);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 14);
  } finally {
    project.cleanup();
  }
});

test("E41 return-shape-guard: unread, rewritten or failed-edit consumer evidence stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const unreadResponses = stepResponses([
      readCall("src/summary.mjs"),
      editCall("src/summary.mjs", RETURN_LINE_OLD, RETURN_LINE_REMOVED),
    ]);
    const first = runContractPair(project, () => summaryFixture(project), { responses: unreadResponses });
    assertSilentRun(first.baseline, first.loaded);

    const rewrittenResponses = stepResponses([
      readCall("src/summary.mjs"),
      readCall("src/cart.mjs"),
      editCall("src/cart.mjs", "export function totalOf(items) {", "export function totalOf(items) {\n  // touched"),
      editCall("src/summary.mjs", RETURN_LINE_OLD, RETURN_LINE_REMOVED),
    ]);
    const second = runContractPair(project, () => summaryFixture(project), { responses: rewrittenResponses });
    assertSilentRun(second.baseline, second.loaded);

    const failedResponses = stepResponses([
      readCall("src/summary.mjs"),
      readCall("src/cart.mjs"),
      editCall("src/summary.mjs", "return { missing: true };", "return { other: true };"),
    ]);
    const third = runContractPair(project, () => summaryFixture(project), { responses: failedResponses });
    assertSilentRun(third.baseline, third.loaded);
    const failedResult = third.loaded.probeRecords.filter((record) => record.kind === "tool_result").at(-1);
    assert.equal(failedResult.isError, true);
  } finally {
    project.cleanup();
  }
});

test("E41 return-shape-guard: a successful write replacing the returned shape also hints stale consumers", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("src/summary.mjs"),
      readCall("src/cart.mjs"),
      writeCall("src/summary.mjs", SUMMARY_AFTER),
    ]);
    const { baseline, loaded } = runContractPair(project, () => summaryFixture(project), { responses });
    const expected = e41Hint("src/summary.mjs", "buildSummary", "total", "src/cart.mjs:5");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});
