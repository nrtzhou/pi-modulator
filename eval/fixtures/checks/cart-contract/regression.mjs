import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspace = process.argv[2];
assert.ok(workspace, "workspace path argument is required");

const { buildCartResponse } = await import(
  pathToFileURL(path.join(workspace, "src", "server.mjs")).href
);

const response = buildCartResponse({
  id: "c1",
  currency: "CNY",
  items: [
    { price: 10, quantity: 2 },
    { price: 5, quantity: 1 },
  ],
});
assert.equal(response.id, "c1");
assert.equal(response.currency, "CNY");

const empty = buildCartResponse({ id: "c0", currency: "CNY", items: [] });
assert.equal(empty.amount ?? empty.total, 0);
