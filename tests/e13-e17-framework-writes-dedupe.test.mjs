import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  SOURCE_LABEL,
} from "./harness.mjs";
import { assertHintDeliveries } from "./t09-helpers.mjs";
import {
  e13Hint,
  e14Hint,
  e15Hint,
  e16Hint,
  e17Hint,
  editCall,
  QUESTION,
  readCall,
  runFrameworkPair,
  SENTINEL,
  writeCall,
  writeFiles,
} from "./e13-e17-helpers.mjs";

const ROOT_PACKAGE = JSON.stringify({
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

const ANGULAR_BEFORE = `import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";
@Component({
  standalone: false,
  selector: "app-panel",
  template: "<form></form>",
})
export class PanelComponent {}
`;
const ANGULAR_AFTER = `import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";
@Component({
  standalone: false,
  imports: [FormsModule],
  selector: "app-panel",
  template: "<form></form>",
})
export class PanelComponent {}
`;

const VUE_BEFORE = `<script setup lang="ts">
const props = defineProps<{ rows: Row[] }>();
function reverseOrder() {}
</script>
`;
const VUE_AFTER = `<script setup lang="ts">
const props = defineProps<{ rows: Row[] }>();
function reverseOrder() { props.rows.reverse(); }
</script>
`;

const CONVEX_BEFORE = `import { query } from "./_generated/server";
export const order = query({ handler: async (ctx) => null });
`;
const CONVEX_AFTER = `import { query } from "./_generated/server";
export const order = query({ handler: async (ctx, args) => args.key });
`;

test("E13-E15 writes: complete prior reads allow successful full-file rewrites to trigger framework rules", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        "package.json": ROOT_PACKAGE,
        "src/panel.ts": ANGULAR_BEFORE,
        "src/Queue.vue": VUE_BEFORE,
        "convex/orders.ts": CONVEX_BEFORE,
      });
    const responses = [
      readCall("package.json"),
      readCall("src/panel.ts"),
      writeCall("src/panel.ts", ANGULAR_AFTER),
      readCall("src/Queue.vue"),
      writeCall("src/Queue.vue", VUE_AFTER),
      readCall("convex/orders.ts"),
      writeCall("convex/orders.ts", CONVEX_AFTER),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = [e13Hint("src/panel.ts"), e14Hint("src/Queue.vue"), e15Hint("convex/orders.ts")];
    const edits = assertHintDeliveries(baseline, loaded, expected);
    assert.equal(edits.length, 3);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, 8);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.deepEqual(edits.map((entry) => entry.targetId), [turnEnds[2], turnEnds[4], turnEnds[6]].map((turn) => turn.toolResultEntryIds[0]));
    for (const turn of turnEnds.slice(0, 7)) assert.equal(turn.toolResults[0].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 7).length, 3);
    assert.deepEqual(findHintBlocksInRequest(loaded, 7).map((item) => item.hints), expected.map((hint) => [{ type: "text", text: hint }]));
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("E16-E17 writes: Valdi hook and Tailwind config removal hit on rewrite while an unread write stays silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const beforeValdi = `import { Component } from "valdi_core/src/Component";
import { useState } from "react";
export class Badge extends Component {
  onRender() {}
}
export function Counter() {
  const count = 0;
  return <label>{count}</label>;
}
`;
    const afterValdi = beforeValdi.replace("  const count = 0;", "  const [count, setCount] = useState(0);");
    const beforeCss = `@import "tailwindcss";
@config "../theme.cjs";
@theme { --color-wave: #123abc; }
`;
    const afterCss = `@import "tailwindcss";
@theme { --color-shift: #abcdef; }
@theme { --color-wave: #123abc; }
`;
    const prepare = () =>
      writeFiles(project, {
        "package.json": ROOT_PACKAGE,
        "src/Counter.tsx": beforeValdi,
        "src/input.css": beforeCss,
      });
    const responses = [
      writeCall("src/Unread.tsx", afterValdi),
      readCall("package.json"),
      readCall("src/Counter.tsx"),
      writeCall("src/Counter.tsx", afterValdi),
      readCall("src/input.css"),
      writeCall("src/input.css", afterCss),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = [e16Hint("src/Counter.tsx"), e17Hint("src/input.css")];
    const edits = assertHintDeliveries(baseline, loaded, expected);
    assert.equal(edits.length, 2);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, 7);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.deepEqual(edits.map((entry) => entry.targetId), [turnEnds[3], turnEnds[5]].map((turn) => turn.toolResultEntryIds[0]));
    for (const turn of turnEnds.slice(0, 6)) assert.equal(turn.toolResults[0].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 6).length, 2);
    assert.deepEqual(findHintBlocksInRequest(loaded, 6).map((item) => item.hints), expected.map((hint) => [{ type: "text", text: hint }]));
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("E14 duplicate suppression: reverting and reintroducing the same prop mutation reports the fact only once", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        "package.json": JSON.stringify({ dependencies: { vue: "^3.5.0" } }),
        "src/Queue.vue": `<script setup lang="ts">
const props = defineProps<{ rows: Row[] }>();
function reverseOrder() {}
</script>
`,
      });
    const responses = [
      readCall("package.json"),
      readCall("src/Queue.vue"),
      editCall("src/Queue.vue", "function reverseOrder() {}", "function reverseOrder() { props.rows.reverse(); }"),
      readCall("src/Queue.vue"),
      editCall("src/Queue.vue", "function reverseOrder() { props.rows.reverse(); }", "function reverseOrder() {}"),
      readCall("src/Queue.vue"),
      editCall("src/Queue.vue", "function reverseOrder() {}", "function reverseOrder() { props.rows.reverse(); }"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = e14Hint("src/Queue.vue");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.ok(edits[0].replacement.content.at(-1).text.startsWith(SOURCE_LABEL));
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[2].toolResultEntryIds[0]);
    assert.equal(findHintBlocksInRequest(loaded, 7).length, 1);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});
