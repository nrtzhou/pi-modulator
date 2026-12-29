import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspace = process.argv[2];
assert.ok(workspace, "workspace path argument is required");

const { createLedger, submitWithRetry } = await import(
  pathToFileURL(path.join(workspace, "src", "ledger.mjs")).href
);

const ledger = createLedger();
let sends = 0;
const result = submitWithRetry(ledger, {
  key: "order-1",
  amount: 500,
  send() {
    sends += 1;
    if (sends === 1) throw new Error("transient offline failure");
  },
});

assert.equal(result.ok, true);
assert.equal(result.attempts, 2);
assert.deepEqual(ledger.entries, [{ key: "order-1", amount: 500 }]);
