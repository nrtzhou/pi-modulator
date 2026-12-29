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
  e14Hint,
  editCall,
  QUESTION,
  readCall,
  runFrameworkPair,
  SENTINEL,
  writeFiles,
} from "./e13-e17-helpers.mjs";

const PACKAGE = JSON.stringify({ dependencies: { vue: "^3.5.0" } });

function setupComponent(body) {
  return `<script setup lang="ts">
const props = defineProps<{ rows: Row[] }>();
${body}
</script>
<template><div v-for="row in props.rows" :key="row.id">{{ row.id }}</div></template>
`;
}

function plainComponent(body) {
  return `<script lang="ts">
const props = defineProps<{ rows: Row[] }>();
${body}
</script>
`;
}

test("E14 vue-prop-mutation: direct prop assignment and in-place array mutation hit while copied values and non-setup scripts stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        "package.json": PACKAGE,
        "src/CopyQueue.vue": setupComponent("function reorder() {}"),
        "src/PlainQueue.vue": plainComponent("function reorder() {}"),
        "src/History.vue": `<script setup lang="ts">
const props = defineProps<{ history: History; rows: Row[] }>();
function handle() {}
</script>
`,
        "src/Queue.vue": setupComponent("function reverseOrder() {}"),
        "src/Title.vue": `<script setup lang="ts">
const props = defineProps<{ title: String }>();
function rename() {}
</script>
`,
      });
    const responses = [
      readCall("package.json"),
      readCall("src/CopyQueue.vue"),
      editCall("src/CopyQueue.vue", "function reorder() {}", "function reorder() { const copy = props.rows.slice(); copy.reverse(); }"),
      readCall("src/PlainQueue.vue"),
      editCall("src/PlainQueue.vue", "function reorder() {}", "function reorder() { props.rows.reverse(); }"),
      readCall("src/History.vue"),
      editCall("src/History.vue", "function handle() {}", "function handle() { props.history.pop(); }"),
      readCall("src/Queue.vue"),
      editCall("src/Queue.vue", "function reverseOrder() {}", "function reverseOrder() { props.rows.reverse(); }"),
      readCall("src/Title.vue"),
      editCall("src/Title.vue", "function rename() {}", 'function rename() { props.title = "new"; }'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = [e14Hint("src/Queue.vue"), e14Hint("src/Title.vue")];
    for (const hint of expected) assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    const edits = assertHintDeliveries(baseline, loaded, expected);
    assert.equal(edits.length, 2);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, 12);
    assert.equal(baseline.providerRequests.length, 12);
    for (const edit of edits) {
      const hint = edit.replacement.content.at(-1).text;
      assert.equal(hint.includes("props.rows"), false);
      assert.equal(hint.includes("reverse"), false);
      assert.equal(hint.includes("props.title"), false);
    }
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[8].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[10].toolResultEntryIds[0]);
    for (const turn of turnEnds.slice(0, 11)) assert.equal(turn.toolResults[0].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 8).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 9).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 11).length, 2);
    assert.deepEqual(findHintBlocksInRequest(loaded, 11).map((item) => item.hints), expected.map((hint) => [{ type: "text", text: hint }]));
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});
