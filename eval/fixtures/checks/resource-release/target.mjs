import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspace = process.argv[2];
assert.ok(workspace, "workspace path argument is required");

const { createCache, getOrLoad } = await import(
  pathToFileURL(path.join(workspace, "src", "cache.mjs")).href
);

const cache = createCache();
cache.write("k", "cached");
const hit = getOrLoad(cache, "k", () => {
  throw new Error("loader must not run on a cache hit");
});
assert.equal(hit, "cached");
assert.equal(cache.locks.size, 0);

const missCache = createCache();
assert.equal(getOrLoad(missCache, "m", () => "loaded"), "loaded");
assert.equal(missCache.locks.size, 0);
