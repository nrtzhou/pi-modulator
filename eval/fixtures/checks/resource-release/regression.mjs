import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspace = process.argv[2];
assert.ok(workspace, "workspace path argument is required");

const { createCache, getOrLoad } = await import(
  pathToFileURL(path.join(workspace, "src", "cache.mjs")).href
);

const cache = createCache();
let calls = 0;
cache.write("hit", "cached-value");
assert.equal(
  getOrLoad(cache, "hit", () => {
    calls += 1;
    return "should-not-run";
  }),
  "cached-value",
);
assert.equal(calls, 0);

const missCache = createCache();
assert.equal(
  getOrLoad(missCache, "miss", () => {
    calls += 1;
    return "loaded";
  }),
  "loaded",
);
assert.equal(
  getOrLoad(missCache, "miss", () => {
    calls += 1;
    return "should-not-run";
  }),
  "loaded",
);
assert.equal(calls, 1);
