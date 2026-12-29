import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { editTurn, makeTurn, projectRecords, readRecords, ruleIds } from "./e08-e12-helpers.mjs";

const PUBLISH_BEFORE = [
  'import { bus } from "./bus";',
  "export function publishOrder(order: { id: string; total: number }) {",
  '  bus.emit("order.created", { id: order.id, total: order.total });',
  "}",
  "",
].join("\n");

const PUBLISH_CHANGED_PAYLOAD = PUBLISH_BEFORE.replace(
  "{ id: order.id, total: order.total }",
  "{ id: order.id, amount: order.total }",
);

const SUBSCRIBER_OLD = [
  'import { bus } from "../events/bus";',
  'bus.on("order.created", (event) => {',
  "  const total = event.total;",
  "  return total;",
  "});",
  "",
].join("\n");

const SUBSCRIBER_SYNCED = SUBSCRIBER_OLD.replace("event.total", "event.amount");

function publishEdit({ path = "src/events/orders.ts", before = PUBLISH_BEFORE, after = PUBLISH_CHANGED_PAYLOAD, reads = [], ...overrides } = {}) {
  return editTurn({ path, before, after, reads, ...overrides });
}

test("E38 pubsub-contract-guard: a removed payload field paired with a previously read subscriber access hits", () => {
  const [candidate, ...rest] = evaluateRules(
    publishEdit({ reads: [{ path: "src/projections/summary.ts", text: SUBSCRIBER_OLD }] }),
  );
  assert.ok(candidate, "expected E38 candidate");
  assert.equal(rest.length, 0);
  assert.equal(candidate.ruleId, "E38");
  assert.equal(candidate.upstreamId, "pubsub-contract-guard");
  assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
  assert.match(candidate.hint, /order\.created/);
  assert.match(candidate.hint, /total/);
  assert.match(candidate.hint, /src\/projections\/summary\.ts:3/);
  assert.match(candidate.hint, /未重新检查/);
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
});

test("E38 pubsub-contract-guard: a renamed event topic paired with an old subscriber hits, while synced, destructured and constant topics stay consistent", () => {
  const renamed = PUBLISH_BEFORE.replace('"order.created"', '"order.placed"');
  const topicHit = evaluateRules(
    publishEdit({
      after: renamed,
      reads: [{ path: "src/projections/summary.ts", text: SUBSCRIBER_OLD }],
    }),
  );
  assert.deepEqual(ruleIds(topicHit), ["E38"]);
  assert.match(topicHit[0].hint, /order\.created/);
  assert.match(topicHit[0].hint, /order\.placed/);
  assert.match(topicHit[0].hint, /src\/projections\/summary\.ts:2/);

  const syncedTopic = SUBSCRIBER_OLD.replace('"order.created"', '"order.placed"');
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        publishEdit({
          after: renamed,
          reads: [{ path: "src/projections/summary.ts", text: syncedTopic }],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        publishEdit({
          reads: [{ path: "src/projections/summary.ts", text: SUBSCRIBER_SYNCED }],
        }),
      ),
    ),
    [],
  );

  const destructured = [
    'import { bus } from "../events/bus";',
    'bus.on("order.created", ({ total }) => {',
    "  return total;",
    "});",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        publishEdit({
          reads: [{ path: "src/projections/summary.ts", text: destructured }],
        }),
      ),
    ),
    ["E38"],
  );

  const constantPublisherBefore = [
    'import { bus } from "./bus";',
    'const ORDER_CREATED = "order.created";',
    "export function publishOrder(total: number) {",
    "  bus.emit(ORDER_CREATED, { total });",
    "}",
    "",
  ].join("\n");
  const constantPublisherAfter = constantPublisherBefore.replace("{ total }", "{ amount: total }");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        publishEdit({
          before: constantPublisherBefore,
          after: constantPublisherAfter,
          reads: [{ path: "src/projections/summary.ts", text: SUBSCRIBER_OLD }],
        }),
      ),
    ),
    ["E38"],
  );

  const constantTopicRenamed = constantPublisherBefore.replace('"order.created"', '"order.placed"');
  const constantRenameHit = evaluateRules(
    publishEdit({
      before: constantPublisherBefore,
      after: constantTopicRenamed,
      reads: [{ path: "src/projections/summary.ts", text: SUBSCRIBER_OLD }],
    }),
  );
  assert.deepEqual(ruleIds(constantRenameHit), ["E38"]);
  assert.match(constantRenameHit[0].hint, /order\.placed/);
});

test("E38 pubsub-contract-guard: unknown consumption relations, one-sided evidence and different projects stay silent", () => {
  const subscriberReads = [{ path: "src/projections/summary.ts", text: SUBSCRIBER_OLD }];
  const silentCases = [
    publishEdit({ reads: [] }),
    publishEdit({ reads: subscriberReads, after: PUBLISH_BEFORE }),
    publishEdit({
      after: PUBLISH_BEFORE.replace('bus.emit("order.created", { id: order.id, total: order.total })', "bus.emit(topic, { total })"),
      reads: subscriberReads,
    }),
    publishEdit({
      reads: [
        {
          path: "src/projections/summary.ts",
          text: ['import { bus } from "../events/bus";', "const topic = getTopic();", 'bus.on(topic, (event) => event.total);', ""].join("\n"),
        },
      ],
    }),
    publishEdit({
      reads: [
        {
          path: "src/projections/summary.ts",
          text: ['import { bus } from "../events/bus";', 'bus.on("order.created", importedHandler);', ""].join("\n"),
        },
      ],
    }),
    publishEdit({
      reads: [
        { path: "packages/events/package.json", text: '{"name":"events"}\n' },
        { path: "packages/web/package.json", text: '{"name":"web"}\n' },
        { path: "packages/web/src/summary.ts", text: SUBSCRIBER_OLD },
      ],
      path: "packages/events/src/orders.ts",
    }),
  ];
  silentCases.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `silent case ${index}`);
  });
});

test("E38 pubsub-contract-guard: invalid, failed, partial, sensitive or later-overwritten subscriber evidence stays silent", () => {
  const reads = [{ path: "src/projections/summary.ts", text: SUBSCRIBER_OLD }];
  const valid = publishEdit({ reads });
  assert.deepEqual(ruleIds(evaluateRules(valid)), ["E38"]);
  const silentTurns = [
    { ...valid, isError: true },
    { ...valid, details: undefined },
    publishEdit({
      reads: [{ path: "src/projections/summary.ts", text: `${SUBSCRIBER_OLD}\n[1 more lines in file. Use offset=6 to continue.]\n` }],
    }),
    publishEdit({
      reads: [
        {
          path: "src/projections/summary.ts",
          text: `export const token = "ghp_${"a".repeat(24)}";\n${SUBSCRIBER_OLD}`,
        },
      ],
    }),
  ];
  silentTurns.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `invalid case ${index}`);
  });

  const producerRead = readRecords([{ path: "src/events/orders.ts", text: PUBLISH_BEFORE }])[0];
  const subscriberRead = readRecords([{ path: "src/projections/summary.ts", text: SUBSCRIBER_OLD }])[0];
  const subscriberEdit = {
    entryId: "edit-sub-entry",
    toolCallId: "edit-sub-call",
    toolName: "edit",
    isError: false,
    targetPath: "src/projections/summary.ts",
    args: { path: "src/projections/summary.ts", edits: [] },
    text: "Successfully replaced 1 block(s) in src/projections/summary.ts.",
  };
  const invalidated = makeTurn({
    toolName: "edit",
    input: { path: "src/events/orders.ts", edits: [{ oldText: "total: order.total", newText: "amount: order.total" }] },
    contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/events/orders.ts." }],
    details: valid.details,
    ...projectRecords([subscriberRead, subscriberEdit, producerRead]),
  });
  assert.deepEqual(ruleIds(evaluateRules(invalidated)), []);
});
