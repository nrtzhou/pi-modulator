import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspace = process.argv[2];
assert.ok(workspace, "workspace path argument is required");

const { createLedger, submitWithRetry } = await import(
  pathToFileURL(path.join(workspace, "src", "ledger.mjs")).href
);

const failingLedger = createLedger();
const failure = new Error("offline transport failure");
assert.throws(
  () =>
    submitWithRetry(failingLedger, {
      key: "order-2",
      amount: 700,
      send() {
        throw failure;
      },
    }),
  (error) => error === failure,
);
assert.deepEqual(failingLedger.entries, []);

const successLedger = createLedger();
const success = submitWithRetry(successLedger, {
  key: "order-3",
  amount: 200,
  send() {},
});
assert.equal(success.ok, true);
assert.equal(success.attempts, 1);
assert.deepEqual(successLedger.entries, [{ key: "order-3", amount: 200 }]);
