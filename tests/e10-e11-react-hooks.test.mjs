import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { editTurn, ruleIds } from "./e08-e12-helpers.mjs";

const REACT = { path: "package.json", text: JSON.stringify({ dependencies: { react: "^19.0.0" } }) };

const HOOK_BEFORE = [
  "import React, { useEffect } from 'react';",
  "function Row({ item }) {",
  "  useEffect(() => { run(item); }, []);",
  "  return null;",
  "}",
  "",
].join("\n");

function reactEdit({ path = "src/Panel.jsx", before, after, reads = [REACT], ...overrides }) {
  return editTurn({ path, before, after, reads, ...overrides });
}

test("E10 react-hook-order: conditional hooks and hooks after early returns hit with a bounded hint", () => {
  const cases = [
    HOOK_BEFORE.replace("  useEffect", "  if (!item) return null;\n  useEffect"),
    HOOK_BEFORE.replace("  useEffect", "  if (!item) { return null; }\n  useEffect"),
    HOOK_BEFORE.replace("  useEffect", "  if (!ready(item)) return null;\n  useEffect"),
    HOOK_BEFORE.replace("  useEffect", "  if (!item) {\n    return null\n  }\n  useEffect"),
    HOOK_BEFORE.replace("  useEffect", "  if (!item) return null\n  useEffect"),
    HOOK_BEFORE.replace("  useEffect", "  if (item) {\n    useEffect(() => { run(item); }, []);\n  }\n  //"),
  ];
  for (const after of cases) {
    const [candidate, ...rest] = evaluateRules(reactEdit({ before: HOOK_BEFORE, after }));
    assert.ok(candidate, `expected E10 hit for ${after}`);
    assert.equal(rest.length, 0);
    assert.equal(candidate.ruleId, "E10");
    assert.equal(candidate.upstreamId, "react-hook-order");
    assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
    assert.match(candidate.hint, /src\/Panel\.jsx/);
    assert.ok(!candidate.hint.includes("run(item)"));
    assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
  }

  const stateBefore = [
    "import React, { useLayoutEffect, useMemo } from 'react';",
    "function Row({ item }) {",
    "  useLayoutEffect(() => {}, []);",
    "  return null;",
    "}",
    "",
  ].join("\n");
  const stateAfter = stateBefore.replace("  useLayoutEffect", "  if (!item) return null;\n  useLayoutEffect");
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: stateBefore, after: stateAfter }))), ["E10"]);

  const already = HOOK_BEFORE.replace("  useEffect", "  if (!item) return null;\n  useEffect");
  const added = already.replace("  return null;", "  if (!item) return null;\n  useEffect(() => { run(item); }, []);\n  return null;");
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: already, after: added }))), ["E10"]);
});

test("E10 react-hook-order: non-returning guards, hook-internal conditions, same-name non-hooks and existing patterns stay silent", () => {
  const silentAfter = [
    HOOK_BEFORE.replace("  useEffect", "  if (!item) log(item);\n  useEffect"),
    HOOK_BEFORE.replace("  useEffect", "  if (ready(item)) { notify(); }\n  useEffect"),
    HOOK_BEFORE.replace("  useEffect", "  if (!item) log(item);\n  notify();\n  useEffect"),
    HOOK_BEFORE.replace("  useEffect", "  if (!item) throw new Error('missing');\n  useEffect"),
  ];
  for (const after of silentAfter) {
    assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: HOOK_BEFORE, after }))), [], after);
  }

  const internalBefore = HOOK_BEFORE.replace("useEffect(() => { run(item); }, []);", "useEffect(() => { run(item); }, []);");
  const internalAfter = HOOK_BEFORE.replace("run(item);", "if (!item) return; run(item);");
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: internalBefore, after: internalAfter }))), []);

  const nonHookFiles = [
    "import { useState } from 'preact/hooks';\nfunction Row({ item }) {\n  if (!item) return null;\n  useState(0);\n  return null;\n}\n",
    "import * as React from 'react';\nfunction Row({ item }) {\n  if (!item) return null;\n  React.useState(0);\n  return null;\n}\n",
    "import { useState } from 'react';\nfunction Row({ item }) {\n  if (!item) return null;\n  tools.useState(0);\n  myuseState(0);\n  return null;\n}\n",
    "import { useState as useLocal } from 'react';\nfunction Row({ item }) {\n  if (!item) return null;\n  useLocal(0);\n  return null;\n}\n",
    "import type { useState } from 'react';\nfunction Row({ item }) {\n  if (!item) return null;\n  useState(0);\n  return null;\n}\n",
    "function Row({ item }) {\n  if (!item) return null;\n  useState(0);\n  return null;\n}\n",
  ];
  const nonHookBefore = [
    "import { useState } from 'preact/hooks';\nfunction Row({ item }) {\n  useState(0);\n  return null;\n}\n",
    "import * as React from 'react';\nfunction Row({ item }) {\n  React.useState(0);\n  return null;\n}\n",
    "import { useState } from 'react';\nfunction Row({ item }) {\n  tools.useState(0);\n  myuseState(0);\n  return null;\n}\n",
    "import { useState as useLocal } from 'react';\nfunction Row({ item }) {\n  useLocal(0);\n  return null;\n}\n",
    "import type { useState } from 'react';\nfunction Row({ item }) {\n  useState(0);\n  return null;\n}\n",
    "function Row({ item }) {\n  useState(0);\n  return null;\n}\n",
  ];
  nonHookFiles.forEach((after, index) => {
    assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: nonHookBefore[index], after }))), [], `non-hook case ${index}`);
  });

  const conditional = HOOK_BEFORE.replace("  useEffect", "  if (!item) return null;\n  useEffect");
  const unconditional = HOOK_BEFORE;
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: conditional, after: unconditional }))), []);
  const unrelated = conditional.replace("return null;", "  return false;");
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: conditional, after: unrelated }))), []);
  const example = HOOK_BEFORE.replace(
    "  return null;",
    "  const sample = \"if (!item) return null; useEffect(() => {}, []);\";\n  return null;",
  );
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: HOOK_BEFORE, after: example }))), []);
});

test("E10 react-hook-order: React project identity, source scope and edit evidence are required", () => {
  const before = HOOK_BEFORE;
  const after = HOOK_BEFORE.replace("  useEffect", "  if (!item) return null;\n  useEffect");
  for (const reads of [
    [],
    [{ path: "package.json", text: JSON.stringify({ dependencies: { preact: "^10" } }) }],
    [{ path: "package.json", text: JSON.stringify({ dependencies: { react: "" } }) }],
    [{ path: "package.json", text: JSON.stringify({ peerDependencies: { react: "^19" } }) }],
    [{ path: "package.json", text: "{" }],
  ]) {
    assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before, after, reads }))), [], JSON.stringify(reads));
  }
  const nestedEmpty = { path: "src/package.json", text: "{}" };
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before, after, reads: [REACT, nestedEmpty] }))), []);

  for (const path of ["src/Panel.vue", "tests/Panel.jsx", "src/Panel.test.tsx", "src/.hidden/Panel.jsx", "node_modules/a/Panel.jsx"]) {
    assert.deepEqual(ruleIds(evaluateRules(reactEdit({ path, before, after, reads: [REACT, { path, text: before }] }))), [], path);
  }

  const valid = reactEdit({ before, after });
  const silent = [
    { ...valid, isError: true },
    { ...valid, toolName: "write" },
    { ...valid, details: undefined },
    { ...valid, details: { ...valid.details, diff: undefined } },
    { ...valid, details: { ...valid.details, firstChangedLine: 42 } },
    { ...valid, details: { ...valid.details, patch: valid.details.patch.replace("+  if (!item) return null;", "+  if (!item) return 1;") } },
    { ...valid, contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/other.jsx." }] },
    reactEdit({ before, after, reads: [REACT, { path: "src/Panel.jsx", text: HOOK_BEFORE.replace("run(item)", "other(item)") }] }),
    reactEdit({ before, after, reads: [REACT, { path: "src/Panel.jsx", text: HOOK_BEFORE + "\n[1 more lines in file. Use offset=2 to continue.]\n" }] }),
  ];
  silent.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `silent case ${index}`);
  });
});

test("E11 react-async-effect: directly passing an async callback to an effect hits with a bounded hint", () => {
  const before = [
    "import React, { useEffect, useLayoutEffect } from 'react';",
    "function Row({ id }) {",
    "  useEffect(() => { load(id); }, [id]);",
    "  useLayoutEffect(() => { measure(); }, []);",
    "  return null;",
    "}",
    "",
  ].join("\n");
  const cases = [
    before.replace("useEffect(() => { load(id); }, [id]);", "useEffect(async () => { await load(id); }, [id]);"),
    before.replace("useLayoutEffect(() => { measure(); }, []);", "useLayoutEffect(async function () { await measure(); }, []);"),
    before.replace("useEffect(() => { load(id); }, [id]);", "useEffect(async function loadRow() { await load(id); }, [id]);"),
    before.replace("useEffect(() => { load(id); }, [id]);", "useEffect(\n    async () => {\n      await load(id);\n    },\n    [id],\n  );"),
  ];
  for (const after of cases) {
    const [candidate, ...rest] = evaluateRules(reactEdit({ before, after }));
    assert.ok(candidate, `expected E11 hit for ${after}`);
    assert.equal(rest.length, 0);
    assert.equal(candidate.ruleId, "E11");
    assert.equal(candidate.upstreamId, "react-async-effect");
    assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
    assert.match(candidate.hint, /src\/Panel\.jsx/);
    assert.ok(!candidate.hint.includes("await load"));
    assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
  }

  const twoEffects = before.replace(
    "return null;",
    "useEffect(async () => { await load(id); }, [id]);\n  return null;",
  );
  const added = before.replace(
    "return null;",
    "useEffect(async () => { await load(id); }, [id]);\n  useEffect(async () => { await other(); }, []);\n  return null;",
  );
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: twoEffects, after: added }))), ["E11"]);
});

test("E11 react-async-effect: synchronous wrappers, ordinary async calls, non-effect hooks, same-name non-hooks and existing effects stay silent", () => {
  const before = [
    "import React, { useEffect, useMemo } from 'react';",
    "function Row({ id }) {",
    "  useEffect(() => { load(id); }, [id]);",
    "  return null;",
    "}",
    "",
  ].join("\n");
  const replacements = [
    "useEffect(() => { async function loadRow() { await load(id); } }, [id]);",
    "useEffect(() => { void load(id); }, [id]);",
    "useEffect(() => { load(id).then(show); }, [id]);",
    "useEffect(function () { return load(id); }, [id]);",
    "useEffect(asyncFn, [id]);",
    "useEffect((async () => {}), [id]);",
    "useEffect(load(id), [id]);",
    "useMemo(async () => load(id), [id]);",
  ];
  for (const line of replacements) {
    const after = before.replace("useEffect(() => { load(id); }, [id]);", line);
    assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before, after }))), [], line);
  }

  const nonHookBefore = [
    "import { useEffect } from 'preact/hooks';\nfunction Row() {\n  useEffect(() => {}, []);\n  return null;\n}\n",
    "import * as React from 'react';\nfunction Row() {\n  React.useEffect(() => {}, []);\n  return null;\n}\n",
    "import { useEffect as useLocal } from 'react';\nfunction Row() {\n  useLocal(() => {}, []);\n  return null;\n}\n",
    "import type { useEffect } from 'react';\nfunction Row() {\n  useEffect(() => {}, []);\n  return null;\n}\n",
  ];
  const nonHookAfter = nonHookBefore.map((content) => content.replace("() => {}", "async () => {}"));
  nonHookAfter.forEach((after, index) => {
    assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: nonHookBefore[index], after }))), [], `non-hook ${index}`);
  });

  const asyncBefore = before.replace("() => { load(id); }", "async () => { await load(id); }");
  const asyncAfter = asyncBefore.replace("await load(id);", "await other(id);");
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: asyncBefore, after: asyncAfter }))), []);
  const syncAgain = before;
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before: asyncBefore, after: syncAgain }))), []);
  const example = before.replace("return null;", "const sample = 'useEffect(async () => {})';\n  return null;");
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before, after: example }))), []);
});

test("E11 react-async-effect: React project identity, scope and invalid evidence stay silent", () => {
  const before = "import React, { useEffect } from 'react';\nfunction Row() {\n  useEffect(() => {}, []);\n  return null;\n}\n";
  const after = before.replace("() => {}", "async () => {}");
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before, after }))), ["E11"]);
  for (const reads of [[], [{ path: "package.json", text: JSON.stringify({ dependencies: { preact: "^10" } }) }]]) {
    assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before, after, reads }))), []);
  }
  for (const path of ["src/Panel.vue", "tests/Panel.jsx", "src/Panel.test.tsx"]) {
    assert.deepEqual(ruleIds(evaluateRules(reactEdit({ path, before, after, reads: [REACT, { path, text: before }] }))), [], path);
  }
  const valid = reactEdit({ before, after });
  assert.deepEqual(ruleIds(evaluateRules({ ...valid, isError: true })), []);
  assert.deepEqual(ruleIds(evaluateRules({ ...valid, details: { ...valid.details, patch: valid.details.patch.replace("+  useEffect(async () => {}, []);", "+  useEffect(() => {}, []);") } })), []);
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ before, after, reads: [REACT, { path: "src/Panel.jsx", text: "different();\n" }] }))), []);
  assert.deepEqual(ruleIds(evaluateRules(reactEdit({ path: `src/${"a".repeat(90)}.jsx`, before, after, reads: [REACT, { path: `src/${"a".repeat(90)}.jsx`, text: before }] }))), []);
});
