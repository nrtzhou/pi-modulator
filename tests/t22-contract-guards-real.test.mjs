import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  runPi,
  SOURCE_LABEL,
} from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import { QUESTION, resetProjectRepo, SENTINEL, writeProjectFile } from "./t11-helpers.mjs";

const ROUTE_BEFORE = [
  'router.get("/api/orders/:id", (req, res) => {',
  "  const id = req.params.id;",
  "  res.json({ id, total: 100 });",
  "});",
  "",
].join("\n");
const CLIENT_OLD = [
  "export async function loadOrder(id: string) {",
  "  const res = await fetch(`/api/orders/${id}`);",
  "  const data = await res.json();",
  "  return data.total;",
  "}",
  "",
].join("\n");
const CLIENT_SYNCED = CLIENT_OLD.replace("data.total", "data.amount");

const PUBLISH_BEFORE = [
  'import { bus } from "./bus";',
  "export function publishOrder(order: { id: string; total: number }) {",
  '  bus.emit("order.created", { id: order.id, total: order.total });',
  "}",
  "",
].join("\n");
const SUBSCRIBER_OLD = [
  'import { bus } from "../events/bus";',
  'bus.on("order.created", (event) => {',
  "  const total = event.total;",
  "  return total;",
  "});",
  "",
].join("\n");
const SUBSCRIBER_SYNCED = SUBSCRIBER_OLD.replace("event.total", "event.amount");

const SCHEMA_BEFORE = [
  "CREATE TABLE orders (",
  "  id INTEGER PRIMARY KEY,",
  "  total INTEGER NOT NULL,",
  "  status TEXT",
  ");",
  "",
].join("\n");
const QUERY_OLD = [
  'import { db } from "./client";',
  "export async function loadOrder(id: number) {",
  '  const row = await db.query("SELECT total FROM orders WHERE id = ?", [id]);',
  "  return row;",
  "}",
  "",
].join("\n");
const QUERY_SYNCED = QUERY_OLD.replace("SELECT total", "SELECT amount");

const E37_HINT = `${SOURCE_LABEL} 此次 GET /api/orders/:id 响应移除 total；此前读取的 src/client/orders.ts:4 仍取该字段，未重新检查。`;
const E38_HINT = `${SOURCE_LABEL} 本次事件 order.created 载荷移除 total；此前读取的 src/projections/summary.ts:3 仍读取该字段，未重新检查。`;
const E39_HINT = `${SOURCE_LABEL} 本次修改表 orders 移除列 total；此前读取的 src/db/orders.ts:3 仍引用该列，未重新检查。`;

function readCall(path) {
  return { kind: "toolCalls", calls: [{ name: "read", args: { path } }] };
}

function editCall(path, oldText, newText) {
  return { kind: "toolCalls", calls: [{ name: "edit", args: { path, edits: [{ oldText, newText }] } }] };
}

function writeAll(project, files) {
  for (const [path, content] of Object.entries(files)) {
    writeProjectFile(project, project.projectDir, path, content);
  }
}

function prepareContractFixture(project) {
  writeAll(project, {
    "src/server/routes.ts": ROUTE_BEFORE,
    "src/client/orders.ts": CLIENT_OLD,
    "src/events/orders.ts": PUBLISH_BEFORE,
    "src/projections/summary.ts": SUBSCRIBER_OLD,
    "db/schema.sql": SCHEMA_BEFORE,
    "src/db/orders.ts": QUERY_OLD,
  });
}

function runPair(project, prepare, responses) {
  resetProjectRepo(project);
  prepare(project);
  const baseline = runPi(project, { responses, product: false });
  resetProjectRepo(project);
  prepare(project);
  const loaded = runPi(project, { responses, product: true });
  return { baseline, loaded };
}

function toolResultCount(run) {
  return run.probeRecords.filter((record) => record.kind === "tool_result").length;
}

test("T22 real Pi 1.12.0: E37, E38 and E39 each deliver one hint on the next natural request while preserving workflow parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      readCall("src/client/orders.ts"),
      readCall("src/server/routes.ts"),
      editCall("src/server/routes.ts", "total: 100", "amount: 100"),
      readCall("src/projections/summary.ts"),
      readCall("src/events/orders.ts"),
      editCall("src/events/orders.ts", "total: order.total", "amount: order.total"),
      readCall("src/db/orders.ts"),
      readCall("db/schema.sql"),
      editCall("db/schema.sql", "total INTEGER NOT NULL", "amount INTEGER NOT NULL"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, prepareContractFixture, responses);
    const edits = assertHintDeliveries(baseline, loaded, [E37_HINT, E38_HINT, E39_HINT]);
    assert.equal(baseline.providerRequests.length, 10);
    assert.equal(loaded.providerRequests.length, 10);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(edits.length, 3);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    const ends = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, ends[2].toolResultEntryIds[0]);
    assert.equal(ends[2].toolResults[0].toolName, "edit");
    assert.equal(edits[1].targetId, ends[5].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, ends[8].toolResultEntryIds[0]);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 5).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 6).length, 2);
    assert.equal(findHintBlocksInRequest(loaded, 8).length, 2);
    assert.equal(findHintBlocksInRequest(loaded, 9).length, 3);
    assert.equal(findHintBlocksInRequest(baseline, 9).length, 0);
    for (const hint of [E37_HINT, E38_HINT, E39_HINT]) {
      assert.ok(Buffer.byteLength(hint, "utf8") <= 256, `hint over 256 bytes: ${hint}`);
    }
  } finally {
    project.cleanup();
  }
});

test("T22 real Pi 1.12.0: already synced consumers stay silent for E37, E38 and E39 in a paired run", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = (currentProject) =>
      writeAll(currentProject, {
        "src/server/routes.ts": ROUTE_BEFORE,
        "src/client/orders.ts": CLIENT_SYNCED,
        "src/events/orders.ts": PUBLISH_BEFORE,
        "src/projections/summary.ts": SUBSCRIBER_SYNCED,
        "db/schema.sql": SCHEMA_BEFORE,
        "src/db/orders.ts": QUERY_SYNCED,
      });
    const responses = [
      readCall("src/client/orders.ts"),
      readCall("src/server/routes.ts"),
      editCall("src/server/routes.ts", "total: 100", "amount: 100"),
      readCall("src/projections/summary.ts"),
      readCall("src/events/orders.ts"),
      editCall("src/events/orders.ts", "total: order.total", "amount: order.total"),
      readCall("src/db/orders.ts"),
      readCall("db/schema.sql"),
      editCall("db/schema.sql", "total INTEGER NOT NULL", "amount INTEGER NOT NULL"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, prepare, responses);
    assertSilentRun(baseline, loaded);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(toolResultCount(loaded), 9);
    const ends = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    for (const index of [2, 5, 8]) {
      assert.equal(ends[index].toolResults[0].toolName, "edit");
      assert.equal(ends[index].toolResults[0].isError, false);
    }
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});

test("T22 real Pi 1.12.0: later consumer edits invalidate earlier reads so E37, E38 and E39 stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      readCall("src/client/orders.ts"),
      editCall("src/client/orders.ts", "return data.total;", "return data.amount;"),
      readCall("src/server/routes.ts"),
      editCall("src/server/routes.ts", "total: 100", "amount: 100"),
      readCall("src/projections/summary.ts"),
      editCall("src/projections/summary.ts", "event.total", "event.amount"),
      readCall("src/events/orders.ts"),
      editCall("src/events/orders.ts", "total: order.total", "amount: order.total"),
      readCall("src/db/orders.ts"),
      editCall("src/db/orders.ts", "SELECT total", "SELECT amount"),
      readCall("db/schema.sql"),
      editCall("db/schema.sql", "total INTEGER NOT NULL", "amount INTEGER NOT NULL"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, prepareContractFixture, responses);
    assertSilentRun(baseline, loaded);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.equal(toolResultCount(loaded), 12);
    const ends = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    for (const index of [3, 7, 11]) {
      assert.equal(ends[index].toolResults[0].toolName, "edit");
      assert.equal(ends[index].toolResults[0].isError, false);
    }
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});
