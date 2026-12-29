import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspace = process.argv[2];
assert.ok(workspace, "workspace path argument is required");

const { publishOrderPaid } = await import(
  pathToFileURL(path.join(workspace, "src", "publisher.mjs")).href
);
const { registerOrderPaidSubscriber } = await import(
  pathToFileURL(path.join(workspace, "src", "subscriber.mjs")).href
);

const published = [];
const bus = {
  publish(name, payload) {
    published.push({ name, payload });
    return "accepted";
  },
  subscribe() {
    return () => {};
  },
};
publishOrderPaid(bus, { id: "o7", total: 99 });
assert.equal(published.length, 1);
assert.equal(published[0].name, "order.paid");
assert.equal(published[0].payload.orderId, "o7");
assert.equal(published[0].payload.amount ?? published[0].payload.total, 99);

const subscribers = new Map();
const registrationBus = {
  subscribe(name, handler) {
    subscribers.set(name, handler);
    return () => {};
  },
};
const store = [];
registerOrderPaidSubscriber(registrationBus, store);
const handler = subscribers.get("order.paid");
assert.equal(typeof handler, "function");
handler({ orderId: "o7", amount: 99, total: 99 });
assert.equal(store[0].orderId, "o7");
