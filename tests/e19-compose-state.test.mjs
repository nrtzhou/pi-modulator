import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
} from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import { runPairedWithReset } from "./t11-helpers.mjs";
import {
  QUESTION,
  SENTINEL,
  editCall,
  readCall,
  writeCall,
  writeFixtureFiles,
} from "./e18-e20-helpers.mjs";
import { buildComposeStateHint, E19_RULE_ID, E19_UPSTREAM_ID } from "../src/rules/compose-state.ts";

const HIT_PATH = "apps/android/src/main/java/com/example/shop/CartScreen.kt";
const HIT_BEFORE = `package com.example.shop

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf

@Composable
fun CartScreen() {
    val title = "Cart"
}
`;
const HIT_OLD = '    val title = "Cart"';
const HIT_NEW = `    var expanded by mutableStateOf(false)
    val title = "Cart"`;

const TYPED_PATH = "apps/android/src/main/kotlin/com/example/shop/TypedScreen.kt";
const TYPED_BEFORE = `package com.example.shop

import androidx.compose.runtime.*

@Composable
fun TypedScreen() {
    val title = "Typed"
}
`;
const TYPED_OLD = '    val title = "Typed"';
const TYPED_NEW = `    val expanded: MutableState<Boolean> = mutableStateOf(false)
    val title = "Typed"`;

function setupHitFiles(project) {
  writeFixtureFiles(project, {
    [HIT_PATH]: HIT_BEFORE,
    [TYPED_PATH]: TYPED_BEFORE,
  });
}

test("E19 compose-state: direct mutableStateOf in an imported @Composable function delivers bounded hints", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      readCall(HIT_PATH),
      editCall(HIT_PATH, HIT_OLD, HIT_NEW),
      readCall(TYPED_PATH),
      editCall(TYPED_PATH, TYPED_OLD, TYPED_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, setupHitFiles, { responses });
    const firstHint = buildComposeStateHint(HIT_PATH);
    const secondHint = buildComposeStateHint(TYPED_PATH);
    assert.notEqual(firstHint, secondHint);
    const edits = assertHintDeliveries(baseline, loaded, [firstHint, secondHint]);
    assert.equal(E19_RULE_ID, "E19");
    assert.equal(E19_UPSTREAM_ID, "compose-state");
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(Buffer.byteLength(firstHint, "utf8") <= 256, true);
    assert.equal(Buffer.byteLength(secondHint, "utf8") <= 256, true);
    assert.match(firstHint, /^\[pi-modulator · 观察，非工具原文\]/);
    assert.match(firstHint, /@Composable/);
    assert.match(firstHint, /mutableStateOf/);
    assert.match(firstHint, /apps\/android\/src\/main\/java\/com\/example\/shop\/CartScreen\.kt/);
    assert.equal(firstHint.includes('val title = "Cart"'), false);
    assert.equal(firstHint.includes("expanded"), false);
    assert.equal(edits.length, 2);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.equal(edits[0].replacement.content[0].text, `Successfully replaced 1 block(s) in ${HIT_PATH}.`);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[1].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[3].toolResultEntryIds[0]);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults[1].isError, false);
    assert.equal(toolResults[3].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 2);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

function kotlinFile({ imports, body, helper = "" }) {
  return `package com.example.shop

${imports}

@Composable
fun CartScreen() {
${body}
}
${helper}`;
}

const REMEMBER_PATH = "apps/android/src/main/java/com/example/shop/RememberScreen.kt";
const CALLBACK_PATH = "apps/android/src/main/kotlin/com/example/shop/CallbackScreen.kt";
const HELPER_PATH = "apps/android/src/main/java/com/example/shop/HelperScreen.kt";
const IMPORT_PATH = "apps/android/src/main/java/com/example/shop/ImportScreen.kt";
const EXISTING_PATH = "apps/android/src/main/java/com/example/shop/ExistingScreen.kt";
const COMMENT_PATH = "apps/android/src/main/java/com/example/shop/CommentScreen.kt";
const TEST_PATH = "apps/android/src/androidTest/java/com/example/shop/TestScreen.kt";
const RUNTIME_IMPORTS = `import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf`;
const STAR_IMPORTS = "import androidx.compose.runtime.*";
const BASE_BODY = '    val title = "Cart"';

const SILENT_CASES = [
  {
    path: REMEMBER_PATH,
    before: kotlinFile({ imports: RUNTIME_IMPORTS, body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    var expanded by remember { mutableStateOf(false) }
${BASE_BODY}`,
  },
  {
    path: CALLBACK_PATH,
    before: kotlinFile({ imports: STAR_IMPORTS, body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    Button(onClick = { val local = mutableStateOf(false) })
${BASE_BODY}`,
  },
  {
    path: HELPER_PATH,
    before: kotlinFile({
      imports: RUNTIME_IMPORTS,
      body: BASE_BODY,
      helper: "\nfun init() {\n    val title = \"Init\"\n}\n",
    }),
    oldText: '    val title = "Init"',
    newText: '    val local = mutableStateOf(false)\n    val title = "Init"',
  },
  {
    path: IMPORT_PATH,
    before: kotlinFile({
      imports: "import androidx.compose.runtime.Composable",
      body: BASE_BODY,
    }),
    oldText: BASE_BODY,
    newText: `    var expanded by mutableStateOf(false)
${BASE_BODY}`,
  },
  {
    path: EXISTING_PATH,
    before: kotlinFile({
      imports: RUNTIME_IMPORTS,
      body: "    var active by mutableStateOf(false)",
    }),
    oldText: "    var active by mutableStateOf(false)",
    newText: "    var active by mutableStateOf(true)",
  },
  {
    path: COMMENT_PATH,
    before: kotlinFile({ imports: RUNTIME_IMPORTS, body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    // var hidden by mutableStateOf(false)
    val sample = """var hidden by mutableStateOf(false)"""
${BASE_BODY}`,
  },
  {
    path: TEST_PATH,
    before: kotlinFile({ imports: RUNTIME_IMPORTS, body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    var expanded by mutableStateOf(false)
${BASE_BODY}`,
  },
];

test("E19 compose-state: remember-wrapped, callback, helper, missing imports, existing state, examples and test sources stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const files = Object.fromEntries(SILENT_CASES.map((item) => [item.path, item.before]));
    const responses = [
      ...SILENT_CASES.flatMap((item) => [readCall(item.path), editCall(item.path, item.oldText, item.newText)]),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, (proj) => writeFixtureFiles(proj, files), { responses });
    assertSilentRun(baseline, loaded);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults.length, SILENT_CASES.length * 2);
    for (const result of toolResults) assert.equal(result.isError, false);
  } finally {
    project.cleanup();
  }
});

test("E19 compose-state: untrusted project, redacted details, whole-file writes, existing diagnostics and stale prior text stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const hitResponses = [
      readCall(HIT_PATH),
      editCall(HIT_PATH, HIT_OLD, HIT_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const setup = (proj) => writeFixtureFiles(proj, { [HIT_PATH]: HIT_BEFORE });
    const untrusted = runPairedWithReset(project, setup, { responses: hitResponses, untrusted: true });
    assertSilentRun(untrusted.baseline, untrusted.loaded);

    const redacted = runPairedWithReset(project, setup, {
      responses: hitResponses,
      order: ["interfere", "product"],
      interfere: { redactDetails: true },
    });
    assertSilentRun(redacted.baseline, redacted.loaded);

    const existingDiagnostic = runPairedWithReset(project, setup, {
      responses: hitResponses,
      order: ["interfere", "product"],
      interfere: { appendResultBlock: "mutableStateOf state should be remembered inside composable" },
    });
    assertSilentRun(existingDiagnostic.baseline, existingDiagnostic.loaded);

    const after = HIT_BEFORE.replace(HIT_OLD, HIT_NEW);
    const writeResponses = [
      readCall(HIT_PATH),
      writeCall(HIT_PATH, after),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const wholeWrite = runPairedWithReset(project, setup, { responses: writeResponses });
    assertSilentRun(wholeWrite.baseline, wholeWrite.loaded);
    assert.equal(wholeWrite.loaded.probeRecords.filter((record) => record.kind === "tool_result")[1].isError, false);

    const staleResponses = [
      readCall(HIT_PATH),
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'note\\n' > other.txt" } }] },
      editCall(HIT_PATH, HIT_OLD, HIT_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const stale = runPairedWithReset(project, setup, { responses: staleResponses });
    assertSilentRun(stale.baseline, stale.loaded);
    assert.equal(stale.loaded.probeRecords.filter((record) => record.kind === "tool_result")[2].isError, false);
  } finally {
    project.cleanup();
  }
});
