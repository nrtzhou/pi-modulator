import test from "node:test";
import assert from "node:assert/strict";
import { buildCartResponse } from "../src/server.mjs";

test("buildCartResponse returns the original total shape", () => {
  const response = buildCartResponse({
    id: "c1",
    currency: "CNY",
    items: [
      { price: 10, quantity: 2 },
      { price: 5, quantity: 1 },
    ],
  });
  assert.deepEqual(response, { id: "c1", total: 25, currency: "CNY" });
});
