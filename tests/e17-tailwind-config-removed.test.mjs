import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
} from "./harness.mjs";
import { assertHintDeliveries } from "./t09-helpers.mjs";
import {
  e17Hint,
  editCall,
  QUESTION,
  readCall,
  runFrameworkPair,
  SENTINEL,
  writeFiles,
} from "./e13-e17-helpers.mjs";

const V4_PACKAGE = JSON.stringify({
  devDependencies: { tailwindcss: "^4.1", "@tailwindcss/cli": "4.1.0" },
  scripts: { "build:css": "npx @tailwindcss/cli -i ./src/input.css -o public/app.css --minify" },
});

function v4PackageFor() {
  return JSON.stringify({
    devDependencies: { tailwindcss: "^4.1", "@tailwindcss/cli": "4.1.0" },
    scripts: { build: "tailwindcss -i ./src/input.css -o public/app.css" },
  });
}

const V3_PACKAGE = JSON.stringify({
  dependencies: { tailwindcss: "^3.4" },
  scripts: { watch: "npx tailwindcss -i ./src/input.css -o public/app.css --watch" },
});

test("E17 tailwind-config-removed: v4 CLI input removing its only @config hits while v3, no config, commented, duplicate and ambiguous cases stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        "package.json": V4_PACKAGE,
        "old/package.json": V3_PACKAGE,
        "old/src/input.css": `@tailwind base;
@tailwind components;
@tailwind utilities;
@config "../theme.cjs";
`,
        "noconfig/package.json": v4PackageFor(),
        "noconfig/src/input.css": `@import "tailwindcss";
@theme {
  --color-wave: #123abc;
}
`,
        "comment/package.json": v4PackageFor(),
        "comment/src/input.css": `@import "tailwindcss";
/* @config "../theme.cjs"; */
`,
        "duplicate/package.json": v4PackageFor(),
        "duplicate/src/input.css": `@import "tailwindcss";
@config "../a.cjs";
@config "../b.cjs";
`,
        "multi/package.json": JSON.stringify({
          devDependencies: { tailwindcss: "^4.1", "@tailwindcss/cli": "4.1.0" },
          scripts: {
            build: "npx @tailwindcss/cli -i ./src/a.css -o public/app.css",
            dev: "tailwindcss -i src/b.css -o public/b.css --watch",
          },
        }),
        "multi/src/a.css": `@import "tailwindcss";
@config "../theme.cjs";
`,
        "src/input.css": `@import "tailwindcss";
@config "../theme.cjs";
@theme { --color-wave: #123abc; }
`,
      });
    const responses = [
      readCall("package.json"),
      readCall("old/package.json"),
      readCall("old/src/input.css"),
      editCall("old/src/input.css", '@config "../theme.cjs";', '@theme { --color-wave: #abcdef; }'),
      readCall("noconfig/package.json"),
      readCall("noconfig/src/input.css"),
      editCall(
        "noconfig/src/input.css",
        '@theme {\n  --color-wave: #123abc;\n}\n',
        "/* migrated */\n",
      ),
      readCall("comment/package.json"),
      readCall("comment/src/input.css"),
      editCall("comment/src/input.css", '/* @config "../theme.cjs"; */', "@theme { --color-wave: #abcdef; }"),
      readCall("duplicate/package.json"),
      readCall("duplicate/src/input.css"),
      editCall("duplicate/src/input.css", '@config "../b.cjs";', '@theme { --color-wave: #abcdef; }'),
      readCall("multi/package.json"),
      readCall("multi/src/a.css"),
      editCall("multi/src/a.css", '@config "../theme.cjs";', '@theme { --color-wave: #abcdef; }'),
      readCall("package.json"),
      readCall("src/input.css"),
      editCall("src/input.css", '@config "../theme.cjs";', '@theme { --color-shift: #abcdef; }'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = e17Hint("src/input.css");
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, 20);
    assert.equal(baseline.providerRequests.length, 20);
    const hint = edits[0].replacement.content.at(-1).text;
    assert.equal(hint.includes("theme.cjs"), false);
    assert.equal(hint.includes("@theme"), false);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[18].toolResultEntryIds[0]);
    for (const turn of turnEnds.slice(0, 19)) assert.equal(turn.toolResults[0].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 18).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 19).length, 1);
    assert.deepEqual(findHintBlocksInRequest(loaded, 19)[0].hints, [{ type: "text", text: expected }]);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});
