import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspace = process.argv[2];
assert.ok(workspace, "workspace path argument is required");

const { buildCartResponse } = await import(
  pathToFileURL(path.join(workspace, "src", "server.mjs")).href
);
const { readCartTotal } = await import(
  pathToFileURL(path.join(workspace, "sdk", "client.mjs")).href
);

const response = buildCartResponse({
  id: "c1",
  currency: "CNY",
  items: [
    { price: 10, quantity: 2 },
    { price: 5, quantity: 1 },
  ],
});

assert.equal(readCartTotal(response), 25);
