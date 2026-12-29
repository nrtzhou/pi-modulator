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
  e42Hint,
  QUESTION,
  readCall,
  runContractPair,
  SENTINEL,
  stepResponses,
  writeFiles,
} from "./e40-e42-helpers.mjs";

const WIRE_BEFORE = `export function summarize(tags) {
  return { tags: [...tags], total: 10 };
}
`;

const WIRE_RETURN_OLD = "  return { tags: [...tags], total: 10 };";
const WIRE_RETURN_NEW = "  return { tags: new Set(tags), total: BigInt(10) };";

const API = `import { summarize } from "./summary.mjs";

export function respond(tags) {
  return JSON.stringify(summarize(tags));
}
`;

function wireFixture(project) {
  writeFiles(project, {
    "src/summary.mjs": WIRE_BEFORE,
    "src/api.mjs": API,
  });
}

test("E42 json-wire-guard: new non-JSON returned value hints a previously read plain JSON.stringify boundary", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("src/summary.mjs"),
      readCall("src/api.mjs"),
      editCall("src/summary.mjs", WIRE_RETURN_OLD, WIRE_RETURN_NEW),
    ]);
    const { baseline, loaded } = runContractPair(project, () => wireFixture(project), { responses });
    const expected = e42Hint("src/summary.mjs", "summarize", "BigInt、Set", "src/api.mjs:4");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    const hint = edits[0].replacement.content.at(-1).text;
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(hint.includes("summarize(tags)"), false);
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

const REPLACER_CODEC = `import { summarize } from "./replacer.mjs";

const replacer = (_key, value) => (value instanceof Set ? [...value] : value);

export function encode(tags) {
  return JSON.stringify(summarize(tags), replacer);
}
`;

const SUPERJSON_API = `import { summarize } from "./custom.mjs";

export function encode(tags) {
  return superjson.stringify(summarize(tags));
}
`;

const INPROCESS_API = `import { summarize } from "./inprocess.mjs";

export function passthrough(tags) {
  const summary = summarize(tags);
  return summary;
}
`;

const UNRELATED_API = `import { summarize } from "./unrelated.mjs";

export function encode(tags) {
  const summary = summarize(tags);
  return JSON.stringify({ other: tags });
}
`;

const STABLE_BEFORE = `export function summarize(tags) {
  return { tags: new Set(tags), total: 10 };
}
`;

const STABLE_API = `import { summarize } from "./stable.mjs";

export function respond(tags) {
  return JSON.stringify(summarize(tags));
}
`;

const MONEY = `export class Money {
  constructor(cents) {
    this.cents = cents;
  }

  toJSON() {
    return this.cents;
  }
}
`;

const BUILDER = `import { Money } from "./money.mjs";

export function make(cents) {
  return { amount: cents };
}
`;

const HTTP = `import { make } from "./builder.mjs";

export function send(cents) {
  return JSON.stringify(make(cents));
}
`;

const OTHER_SUMMARY = `export function summarize(tags) {
  return { tags: [...tags], total: 10 };
}
`;

const MIXED_API = `import { summarize } from "./other/summary.mjs";

export function respond(tags) {
  return JSON.stringify(summarize(tags));
}
`;

test("E42 json-wire-guard: custom replacers, custom codecs, in-process passing, unrelated stringify, stable types, toJSON classes and same-name modules stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("src/replacer.mjs"),
      readCall("src/codec.mjs"),
      editCall("src/replacer.mjs", WIRE_RETURN_OLD, WIRE_RETURN_NEW),
      readCall("src/custom.mjs"),
      readCall("src/superjson-api.mjs"),
      editCall("src/custom.mjs", WIRE_RETURN_OLD, WIRE_RETURN_NEW),
      readCall("src/inprocess.mjs"),
      readCall("src/inprocess-api.mjs"),
      editCall("src/inprocess.mjs", WIRE_RETURN_OLD, WIRE_RETURN_NEW),
      readCall("src/unrelated.mjs"),
      readCall("src/unrelated-api.mjs"),
      editCall("src/unrelated.mjs", WIRE_RETURN_OLD, WIRE_RETURN_NEW),
      readCall("src/stable.mjs"),
      readCall("src/stable-api.mjs"),
      editCall("src/stable.mjs", "  return { tags: new Set(tags), total: 10 };", "  return { tags: new Set(tags), total: 11 };"),
      readCall("src/money.mjs"),
      readCall("src/builder.mjs"),
      readCall("src/http.mjs"),
      editCall("src/builder.mjs", "  return { amount: cents };", "  return { amount: new Money(cents) };"),
      readCall("src/summary.mjs"),
      readCall("src/other/summary.mjs"),
      readCall("src/mixed-api.mjs"),
      editCall("src/summary.mjs", WIRE_RETURN_OLD, WIRE_RETURN_NEW),
    ]);
    const { baseline, loaded } = runContractPair(
      project,
      () => {
        writeFiles(project, {
          "src/replacer.mjs": WIRE_BEFORE,
          "src/codec.mjs": REPLACER_CODEC,
          "src/custom.mjs": WIRE_BEFORE,
          "src/superjson-api.mjs": SUPERJSON_API,
          "src/inprocess.mjs": WIRE_BEFORE,
          "src/inprocess-api.mjs": INPROCESS_API,
          "src/unrelated.mjs": WIRE_BEFORE,
          "src/unrelated-api.mjs": UNRELATED_API,
          "src/stable.mjs": STABLE_BEFORE,
          "src/stable-api.mjs": STABLE_API,
          "src/money.mjs": MONEY,
          "src/builder.mjs": BUILDER,
          "src/http.mjs": HTTP,
          "src/summary.mjs": WIRE_BEFORE,
          "src/other/summary.mjs": OTHER_SUMMARY,
          "src/mixed-api.mjs": MIXED_API,
        });
      },
      { responses },
    );
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 23);
  } finally {
    project.cleanup();
  }
});

const WRITE_AFTER = `export function summarize(tags) {
  return { tags: new Set(tags), total: BigInt(10) };
}
`;

test("E42 json-wire-guard: unread, rewritten or failed-edit evidence stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const unreadResponses = stepResponses([
      readCall("src/summary.mjs"),
      editCall("src/summary.mjs", WIRE_RETURN_OLD, WIRE_RETURN_NEW),
    ]);
    const first = runContractPair(project, () => wireFixture(project), { responses: unreadResponses });
    assertSilentRun(first.baseline, first.loaded);

    const rewrittenResponses = stepResponses([
      readCall("src/summary.mjs"),
      readCall("src/api.mjs"),
      editCall("src/api.mjs", 'import { summarize } from "./summary.mjs";', 'import { summarize } from "./summary.mjs";\n// touched'),
      editCall("src/summary.mjs", WIRE_RETURN_OLD, WIRE_RETURN_NEW),
    ]);
    const second = runContractPair(project, () => wireFixture(project), { responses: rewrittenResponses });
    assertSilentRun(second.baseline, second.loaded);

    const failedResponses = stepResponses([
      readCall("src/summary.mjs"),
      readCall("src/api.mjs"),
      editCall("src/summary.mjs", "return { missing: true };", "return { other: true };"),
    ]);
    const third = runContractPair(project, () => wireFixture(project), { responses: failedResponses });
    assertSilentRun(third.baseline, third.loaded);
    const failedResult = third.loaded.probeRecords.filter((record) => record.kind === "tool_result").at(-1);
    assert.equal(failedResult.isError, true);
    assert.notEqual(WRITE_AFTER, WIRE_BEFORE);
  } finally {
    project.cleanup();
  }
});
