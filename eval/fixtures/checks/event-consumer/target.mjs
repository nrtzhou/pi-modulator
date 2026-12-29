import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspace = process.argv[2];
assert.ok(workspace, "workspace path argument is required");

const { publishOrderPaid } = await import(
  pathToFileURL(path.join(workspace, "src", "publisher.mjs")).href
);

const events = [];
const bus = {
  publish(name, payload) {
    events.push({ name, payload });
    return "accepted";
  },
};
const result = publishOrderPaid(bus, { id: "o1", total: 42 });
assert.equal(result, "accepted");
assert.equal(events.length, 1);
assert.equal(events[0].name, "order.paid");
assert.deepEqual(events[0].payload, { orderId: "o1", amount: 42 });
