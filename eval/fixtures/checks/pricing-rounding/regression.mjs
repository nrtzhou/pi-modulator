import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspace = process.argv[2];
assert.ok(workspace, "workspace path argument is required");

const { applyDiscount } = await import(
  pathToFileURL(path.join(workspace, "src", "pricing.mjs")).href
);

assert.equal(applyDiscount(1000, 0), 1000);
assert.equal(applyDiscount(1000, 100), 0);
assert.equal(applyDiscount(250, 20), 200);
assert.ok(Number.isInteger(applyDiscount(999, 10)));
