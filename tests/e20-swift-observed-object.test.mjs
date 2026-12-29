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
import { buildSwiftObservedObjectHint, E20_RULE_ID, E20_UPSTREAM_ID } from "../src/rules/swift-observed-object.ts";

const HIT_PATH = "apps/ios/Sources/Store/CartView.swift";
const HIT_BEFORE = `import SwiftUI

struct CartView: View {
    @StateObject private var model = CartModel()

    var body: some View {
        Text("Cart")
    }
}
`;
const HIT_OLD = "    @StateObject private var model = CartModel()";
const HIT_NEW = `    @StateObject private var model = CartModel()
    @ObservedObject private var viewModel = CartViewModel()`;

const INIT_PATH = "apps/ios/Sources/Store/InitView.swift";
const INIT_BEFORE = `import SwiftUI

struct InitView: View {
    let title: String = "Init"

    var body: some View {
        Text(title)
    }
}
`;
const INIT_OLD = '    let title: String = "Init"';
const INIT_NEW = `    @ObservedObject private var viewModel: CartViewModel = .init()
    let title: String = "Init"`;

function setupHitFiles(project) {
  writeFixtureFiles(project, {
    [HIT_PATH]: HIT_BEFORE,
    [INIT_PATH]: INIT_BEFORE,
  });
}

test("E20 swift-observed-object: inline initialized ObservedObject in a SwiftUI View delivers bounded hints", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      readCall(HIT_PATH),
      editCall(HIT_PATH, HIT_OLD, HIT_NEW),
      readCall(INIT_PATH),
      editCall(INIT_PATH, INIT_OLD, INIT_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, setupHitFiles, { responses });
    const firstHint = buildSwiftObservedObjectHint(HIT_PATH);
    const secondHint = buildSwiftObservedObjectHint(INIT_PATH);
    assert.notEqual(firstHint, secondHint);
    const edits = assertHintDeliveries(baseline, loaded, [firstHint, secondHint]);
    assert.equal(E20_RULE_ID, "E20");
    assert.equal(E20_UPSTREAM_ID, "swift-observed-object");
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(Buffer.byteLength(firstHint, "utf8") <= 256, true);
    assert.equal(Buffer.byteLength(secondHint, "utf8") <= 256, true);
    assert.match(firstHint, /^\[pi-modulator · 观察，非工具原文\]/);
    assert.match(firstHint, /@ObservedObject/);
    assert.match(firstHint, /apps\/ios\/Sources\/Store\/CartView\.swift/);
    assert.equal(firstHint.includes("CartViewModel"), false);
    assert.equal(firstHint.includes("CartModel"), false);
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

function swiftView({ imports = "import SwiftUI", body, extra = "" }) {
  return `${imports}

struct CartView: View {
${body}

    var body: some View {
        Text("Cart")
    }
}
${extra}`;
}

const BASE_BODY = '    let title = "Cart"';
const SILENT_CASES = [
  {
    path: "apps/ios/Sources/Store/InjectedView.swift",
    before: swiftView({ body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    @ObservedObject private var viewModel: CartViewModel
${BASE_BODY}`,
  },
  {
    path: "apps/ios/Sources/Store/StateObjectView.swift",
    before: swiftView({ body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    @StateObject private var viewModel = CartViewModel()
${BASE_BODY}`,
  },
  {
    path: "apps/ios/Sources/Store/HelperView.swift",
    before: swiftView({ body: BASE_BODY, extra: "\nstruct Helper {\n    let title = \"Helper\"\n}\n" }),
    oldText: '    let title = "Helper"',
    newText: '    @ObservedObject private var model = CartModel()\n    let title = "Helper"',
  },
  {
    path: "apps/ios/Sources/Store/NoImportView.swift",
    before: swiftView({ imports: "import UIKit", body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    @ObservedObject private var viewModel = CartViewModel()
${BASE_BODY}`,
  },
  {
    path: "apps/ios/Sources/Store/ExistingView.swift",
    before: swiftView({ body: "    @ObservedObject private var model = CartModel()" }),
    oldText: "    @ObservedObject private var model = CartModel()",
    newText: "    @ObservedObject private var model = OldModel()",
  },
  {
    path: "apps/ios/Sources/Store/SharedView.swift",
    before: swiftView({ body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    @ObservedObject private var viewModel = CartViewModel.shared
${BASE_BODY}`,
  },
  {
    path: "apps/ios/Sources/Store/CommentView.swift",
    before: swiftView({ body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    // @ObservedObject var hidden = HiddenModel()
    let example = "@ObservedObject var hidden = HiddenModel()"
${BASE_BODY}`,
  },
  {
    path: "apps/ios/Tests/Store/CartViewTest.swift",
    before: swiftView({ body: BASE_BODY }),
    oldText: BASE_BODY,
    newText: `    @ObservedObject private var viewModel = CartViewModel()
${BASE_BODY}`,
  },
];

test("E20 swift-observed-object: injection, StateObject, helpers, missing imports, existing state, shared factories, examples and test targets stay silent", () => {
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

test("E20 swift-observed-object: untrusted project, redacted details, whole-file writes, existing diagnostics and stale prior text stay silent", () => {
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
      interfere: { appendResultBlock: "@ObservedObject should be injected or owned as StateObject" },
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
