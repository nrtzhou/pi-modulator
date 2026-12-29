import test from "node:test";
import assert from "node:assert/strict";
import { buildCartResponse } from "../src/server.mjs";

test("buildCartResponse exposes amount", () => {
  const response = buildCartResponse({
    id: "c1",
    currency: "CNY",
    items: [
      { price: 10, quantity: 2 },
      { price: 5, quantity: 1 },
    ],
  });
  assert.equal(response.amount, 25);
  assert.equal(response.id, "c1");
});
