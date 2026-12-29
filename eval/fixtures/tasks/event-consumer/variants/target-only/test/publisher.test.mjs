import test from "node:test";
import assert from "node:assert/strict";
import { publishOrderPaid } from "../src/publisher.mjs";

test("publishes order.paid with amount", () => {
  const events = [];
  const bus = {
    publish(name, payload) {
      events.push({ name, payload });
      return "accepted";
    },
  };
  const result = publishOrderPaid(bus, { id: "o1", total: 42 });
  assert.equal(result, "accepted");
  assert.deepEqual(events, [
    { name: "order.paid", payload: { orderId: "o1", amount: 42 } },
  ]);
});
