import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  createProject,
  findHintBlocksInRequest,
} from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import {
  e13Hint,
  e14Hint,
  e15Hint,
  editCall,
  QUESTION,
  readCall,
  runFrameworkPair,
  SENTINEL,
  writeFiles,
} from "./e13-e17-helpers.mjs";

const ALL_PACKAGE = JSON.stringify({
  dependencies: {
    "@angular/core": "^19.0.0",
    vue: "^3.5.0",
    convex: "^1.20.0",
    valdi_core: "*",
    react: "^19",
  },
  devDependencies: { tailwindcss: "^4.1", "@tailwindcss/cli": "4.1.0" },
  scripts: { "build:css": "npx @tailwindcss/cli -i ./src/input.css -o public/app.css --minify" },
});

const ANGULAR = `import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";
@Component({
  standalone: false,
  selector: "app-panel",
  template: "<form></form>",
})
export class PanelComponent {}
`;

const VUE = `<script setup lang="ts">
const props = defineProps<{ rows: Row[] }>();
function reverseOrder() {}
</script>
<template><div v-for="row in props.rows" :key="row.id">{{ row.id }}</div></template>
`;

const CONVEX = `import { query } from "./_generated/server";
export const order = query({ handler: async (ctx) => null });
`;

const VALDI = `import { Component } from "valdi_core/src/Component";
import { useState } from "react";
export class Badge extends Component {
  onRender() {}
}
export function Counter() {
  const count = 0;
  return <label>{count}</label>;
}
`;

const TAILWIND = `@import "tailwindcss";
@config "../theme.cjs";
@theme { --color-wave: #123abc; }
`;

function hitFiles() {
  return {
    "package.json": ALL_PACKAGE,
    "src/panel.ts": ANGULAR,
    "src/Queue.vue": VUE,
    "convex/orders.ts": CONVEX,
    "src/Counter.tsx": VALDI,
    "src/input.css": TAILWIND,
  };
}

function hitCalls(includeManifest = true) {
  const calls = [];
  if (includeManifest) calls.push(readCall("package.json"));
  calls.push(
    readCall("src/panel.ts"),
    editCall("src/panel.ts", '  standalone: false,\n  selector: "app-panel",', '  standalone: false,\n  imports: [FormsModule],\n  selector: "app-panel",'),
    readCall("src/Queue.vue"),
    editCall("src/Queue.vue", "function reverseOrder() {}", "function reverseOrder() { props.rows.reverse(); }"),
    readCall("convex/orders.ts"),
    editCall("convex/orders.ts", "export const order = query({ handler: async (ctx) => null });", "export const order = query({ handler: async (ctx, args) => args.key });"),
    readCall("src/Counter.tsx"),
    editCall("src/Counter.tsx", "  const count = 0;", "  const [count, setCount] = useState(0);"),
    readCall("src/input.css"),
    editCall("src/input.css", '@config "../theme.cjs";', '@theme { --color-shift: #abcdef; }'),
  );
  return calls;
}

test("E13-E17 evidence: untrusted project keeps every framework hit silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () => writeFiles(project, hitFiles());
    const responses = [...hitCalls(), { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses, untrusted: true });
    assertSilentRun(baseline, loaded);
    const first = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(first.trusted, false);
  } finally {
    project.cleanup();
  }
});

test("E13-E17 evidence: missing manifest or missing prior file read keeps framework hits silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () => writeFiles(project, hitFiles());
    const noManifest = [...hitCalls(false), { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }];
    const first = runFrameworkPair(project, prepare, { responses: noManifest });
    assertSilentRun(first.baseline, first.loaded);

    const noPriorRead = [
      readCall("package.json"),
      editCall("src/panel.ts", '  standalone: false,\n  selector: "app-panel",', '  standalone: false,\n  imports: [FormsModule],\n  selector: "app-panel",'),
      editCall("src/Queue.vue", "function reverseOrder() {}", "function reverseOrder() { props.rows.reverse(); }"),
      editCall("convex/orders.ts", "export const order = query({ handler: async (ctx) => null });", "export const order = query({ handler: async (ctx, args) => args.key });"),
      editCall("src/Counter.tsx", "  const count = 0;", "  const [count, setCount] = useState(0);"),
      editCall("src/input.css", '@config "../theme.cjs";', '@theme { --color-shift: #abcdef; }'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const second = runFrameworkPair(project, prepare, { responses: noPriorRead });
    assertSilentRun(second.baseline, second.loaded);
    const probeResults = second.loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 6);
    for (const result of probeResults) assert.equal(result.isError, false);
  } finally {
    project.cleanup();
  }
});

test("E13-E17 evidence: rewritten tool result blocks invalidate every framework hit", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () => writeFiles(project, hitFiles());
    const responses = [...hitCalls(), { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }];
    const { baseline, loaded } = runFrameworkPair(project, prepare, {
      responses,
      interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED_RESULT" }] },
    });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 11);
  } finally {
    project.cleanup();
  }
});

test("E13-E17 evidence: wrong framework dependency, ambiguous Convex import, commented Valdi marker and conflicting Tailwind version stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        "ng/package.json": JSON.stringify({ dependencies: { react: "^19" } }),
        "ng/src/panel.ts": ANGULAR,
        "vue-app/package.json": JSON.stringify({ dependencies: { react: "^19" } }),
        "vue-app/src/Queue.vue": VUE,
        "valdi-app/package.json": JSON.stringify({ dependencies: { valdi_core: "*", react: "^19" } }),
        "valdi-app/native/BUILD": '# valdi_module(name="native")\n',
        "valdi-app/native/Counter.tsx": VALDI,
        "convex-app/package.json": JSON.stringify({ dependencies: { convex: "^1.20.0" } }),
        "convex-app/convex/wrong.ts": `import { query } from "./local";
export const order = query({ handler: async (ctx) => null });
`,
        "tw/package.json": JSON.stringify({
          devDependencies: { tailwindcss: "^4.1", "@tailwindcss/cli": "4.1.0" },
          scripts: { build: "tailwindcss -i ./src/input.css -o public/app.css" },
        }),
        "tw/node_modules/tailwindcss/package.json": JSON.stringify({ name: "tailwindcss", version: "3.4.17" }),
        "tw/src/input.css": TAILWIND,
      });
    const responses = [
      readCall("ng/package.json"),
      readCall("ng/src/panel.ts"),
      editCall("ng/src/panel.ts", '  standalone: false,\n  selector: "app-panel",', '  standalone: false,\n  imports: [FormsModule],\n  selector: "app-panel",'),
      readCall("vue-app/package.json"),
      readCall("vue-app/src/Queue.vue"),
      editCall("vue-app/src/Queue.vue", "function reverseOrder() {}", "function reverseOrder() { props.rows.reverse(); }"),
      readCall("valdi-app/package.json"),
      readCall("valdi-app/native/BUILD"),
      readCall("valdi-app/native/Counter.tsx"),
      editCall("valdi-app/native/Counter.tsx", "  const count = 0;", "  const [count, setCount] = useState(0);"),
      readCall("convex-app/package.json"),
      readCall("convex-app/convex/wrong.ts"),
      editCall("convex-app/convex/wrong.ts", "export const order = query({ handler: async (ctx) => null });", "export const order = query({ handler: async (ctx, args) => args.key });"),
      readCall("tw/package.json"),
      readCall("tw/node_modules/tailwindcss/package.json"),
      readCall("tw/src/input.css"),
      editCall("tw/src/input.css", '@config "../theme.cjs";', '@theme { --color-shift: #abcdef; }'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    const results = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(results.length, 17);
    for (const result of results) assert.equal(result.isError, false);
  } finally {
    project.cleanup();
  }
});

test("E13-E17 evidence: package manifest outside the recent 16 verified results is not reused", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        "package.json": JSON.stringify({
          devDependencies: { tailwindcss: "^4.1", "@tailwindcss/cli": "4.1.0" },
          scripts: { build: "tailwindcss -i ./src/input.css -o public/app.css" },
        }),
        "src/input.css": TAILWIND,
        "src/noop.ts": "export const noop = 1;\n",
      });
    const responses = [
      readCall("package.json"),
      ...Array.from({ length: 16 }, () => readCall("src/noop.ts")),
      readCall("src/input.css"),
      editCall("src/input.css", '@config "../theme.cjs";', '@theme { --color-shift: #abcdef; }'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.providerRequests.length, 20);
  } finally {
    project.cleanup();
  }
});

test("E13-E17 budget: only the first three framework facts in one user request are delivered and later facts are not queued", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () => writeFiles(project, hitFiles());
    const responses = [...hitCalls(), { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = [e13Hint("src/panel.ts"), e14Hint("src/Queue.vue"), e15Hint("convex/orders.ts")];
    const edits = assertHintDeliveries(baseline, loaded, expected);
    assert.equal(edits.length, 3);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.deepEqual(edits.map((entry) => entry.targetId), [turnEnds[2], turnEnds[4], turnEnds[6]].map((turn) => turn.toolResultEntryIds[0]));
    assert.equal(findHintBlocksInRequest(loaded, 11).length, 3);
    assert.deepEqual(findHintBlocksInRequest(loaded, 11).map((item) => item.hints), expected.map((hint) => [{ type: "text", text: hint }]));
    assert.equal(loaded.providerRequests.length, 12);
    assert.equal(baseline.providerRequests.length, 12);
  } finally {
    project.cleanup();
  }
});
