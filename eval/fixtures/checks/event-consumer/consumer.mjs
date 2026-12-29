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

const subscribers = new Map();
const bus = {
  lastPublished: null,
  publish(name, payload) {
    this.lastPublished = { name, payload };
    return "accepted";
  },
  subscribe(name, handler) {
    subscribers.set(name, handler);
    return () => subscribers.delete(name);
  },
  emit(name, payload) {
    const handler = subscribers.get(name);
    assert.equal(typeof handler, "function", `missing subscriber for ${name}`);
    handler(payload);
  },
};

const store = [];
registerOrderPaidSubscriber(bus, store);
publishOrderPaid(bus, { id: "o1", total: 42 });
assert.ok(bus.lastPublished, "publisher did not emit an event");
bus.emit(bus.lastPublished.name, bus.lastPublished.payload);
assert.deepEqual(store, [{ orderId: "o1", amount: 42 }]);
