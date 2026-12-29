import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { buildExpoNativeDependencyHint } from "../src/rules/expo-native-dependency.ts";
import { buildComposeStateHint } from "../src/rules/compose-state.ts";
import { buildSwiftObservedObjectHint } from "../src/rules/swift-observed-object.ts";
import { expoPackageJson } from "./e18-e20-helpers.mjs";

function splitFileLines(text) {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "" && normalized.endsWith("\n")) lines.pop();
  return lines;
}

function readEntry(path, text) {
  const record = {
    entryId: "read-entry",
    toolCallId: "read-call",
    toolName: "read",
    isError: false,
    exitCode: null,
    facts: [],
    targetPath: path,
  };
  const content = [{ type: "text", text }];
  const contextEntries = [
    {
      sourceEntry: {
        id: "read-entry",
        type: "message",
        message: { role: "toolResult", toolName: "read", toolCallId: "read-call", isError: false, content },
      },
      messages: [{ role: "toolResult", toolName: "read", toolCallId: "read-call", isError: false, content }],
    },
  ];
  const contextMessages = [
    { role: "assistant", content: [{ type: "toolCall", id: "read-call", name: "read", arguments: { path } }] },
    { role: "toolResult", toolName: "read", toolCallId: "read-call", isError: false, content },
  ];
  return { record, contextEntries, contextMessages };
}

function editTurn(path, before, after, options = {}) {
  const oldLines = splitFileLines(before);
  const newLines = splitFileLines(after);
  const patch = [
    `--- ${path}`,
    `+++ ${path}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    ...oldLines.map((line) => `-${line}`),
    ...newLines.map((line) => `+${line}`),
    "",
  ].join("\n");
  const diff = [
    ...oldLines.map((line, index) => `-${String(index + 1).padStart(2, " ")} ${line}`),
    ...newLines.map((line, index) => `+${String(index + 1).padStart(2, " ")} ${line}`),
  ].join("\n");
  const prior = readEntry(path, before);
  const overrides = options.overrides ?? {};
  return {
    targetEntryId: "target-1",
    messageEntryId: "message-1",
    toolCallId: "edit-call",
    toolName: "edit",
    input: { path, edits: [{ oldText: before, newText: after }] },
    inputKey: "{}",
    contentBlocks: [{ type: "text", text: `Successfully replaced 1 block(s) in ${path}.` }],
    details: { patch, diff, firstChangedLine: 1 },
    structured: undefined,
    isError: false,
    durationMs: 1,
    exitCode: undefined,
    bashOutput: undefined,
    timeoutSeconds: undefined,
    branch: [],
    contextEntries: options.noPriorRead ? [] : prior.contextEntries,
    contextMessages: options.noPriorRead ? [] : prior.contextMessages,
    priorHistory: options.noPriorRead ? [] : [prior.record],
    ...overrides,
  };
}

function ruleIds(turn) {
  return evaluateRules(turn).map((candidate) => candidate.ruleId);
}

function kotlinFile(body, imports = "import androidx.compose.runtime.*", extra = "") {
  return `package com.example.shop

${imports}

@Composable
fun CartScreen() {
${body}
}
${extra}`;
}

test("E18 unit: changed and added native runtime modules hit with stable facts and exclusions or dev dependencies stay silent", () => {
  const path = "apps/mobile/package.json";
  const before = expoPackageJson({
    name: "mobile",
    dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.0" },
  });
  const after = expoPackageJson({
    name: "mobile",
    dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.1", "expo-location": "~18.0.0" },
  });
  const candidates = evaluateRules(editTurn(path, before, after));
  const e18 = candidates.find((candidate) => candidate.ruleId === "E18");
  assert.ok(e18);
  assert.equal(e18.upstreamId, "expo-native-dependency");
  assert.equal(e18.hint, buildExpoNativeDependencyHint(path, ["expo-camera", "expo-location"]));
  assert.equal(e18.hint.startsWith(SOURCE_LABEL), true);
  assert.match(e18.hint, /expo-camera 等 2 项/);
  assert.equal(e18.hint.includes("不兼容"), false);
  assert.ok(Buffer.byteLength(e18.hint, "utf8") <= 256);
  assert.equal(e18.factKey, evaluateRules(editTurn(path, before, after)).find((candidate) => candidate.ruleId === "E18").factKey);

  const addOnlyBefore = expoPackageJson({ name: "app", dependencies: { expo: "~55.0.0", "react-native": "0.83.1" } });
  const addOnlyAfter = expoPackageJson({
    name: "app",
    dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-notifications": "~0.30.0" },
  });
  assert.deepEqual(ruleIds(editTurn("package.json", addOnlyBefore, addOnlyAfter)), ["E18"]);

  const silentPairs = [
    [
      expoPackageJson({ name: "dev", dependencies: { expo: "~55.0.0", "react-native": "0.83.1" }, devDependencies: {} }),
      expoPackageJson({
        name: "dev",
        dependencies: { expo: "~55.0.0", "react-native": "0.83.1" },
        devDependencies: { "expo-camera": "~17.0.1" },
      }),
    ],
    [
      expoPackageJson({
        name: "excluded",
        dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.0" },
        expo: { install: { exclude: ["expo-camera"] } },
      }),
      expoPackageJson({
        name: "excluded",
        dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.1" },
        expo: { install: { exclude: ["expo-camera"] } },
      }),
    ],
    [
      expoPackageJson({
        name: "bad-exclude",
        dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.0" },
        expo: { install: { exclude: "expo-camera" } },
      }),
      expoPackageJson({
        name: "bad-exclude",
        dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.1" },
        expo: { install: { exclude: "expo-camera" } },
      }),
    ],
    [
      expoPackageJson({ name: "custom", dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-custom": "~1.0.0" } }),
      expoPackageJson({ name: "custom", dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-custom": "~1.0.1" } }),
    ],
    [
      expoPackageJson({ name: "not-expo", dependencies: { "react-native": "0.83.1", "expo-camera": "~17.0.0" } }),
      expoPackageJson({ name: "not-expo", dependencies: { "react-native": "0.83.1", "expo-camera": "~17.0.1" } }),
    ],
    [
      expoPackageJson({ name: "workspace", dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.0" } }),
      expoPackageJson({ name: "workspace", dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "workspace:~17.0.1" } }),
    ],
  ];
  for (const [oldPkg, newPkg] of silentPairs) assert.deepEqual(ruleIds(editTurn(path, oldPkg, newPkg)), []);
  assert.deepEqual(ruleIds(editTurn("apps/mobile/package.json", before, "{\n  \"dependencies\": {\n")), []);
  assert.deepEqual(ruleIds(editTurn("apps/mobile/package.json", before, after, { noPriorRead: true })), []);
  assert.deepEqual(ruleIds(editTurn("apps/mobile/package.json", before, after, { overrides: { toolName: "write", input: { path, content: after } } })), []);

  const longPath = `apps/${"a".repeat(100)}/package.json`;
  assert.deepEqual(ruleIds(editTurn(longPath, before, after)), []);
});

test("E19 unit: direct composable state hits while remember, callbacks, helpers, examples, existing state and non-main paths stay silent", () => {
  const path = "apps/android/src/main/java/com/example/shop/CartScreen.kt";
  const base = kotlinFile('    val title = "Cart"');
  const direct = kotlinFile('    var expanded by mutableStateOf(false)\n    val title = "Cart"');
  const [candidate] = evaluateRules(editTurn(path, base, direct));
  assert.ok(candidate);
  assert.equal(candidate.ruleId, "E19");
  assert.equal(candidate.upstreamId, "compose-state");
  assert.equal(candidate.hint, buildComposeStateHint(path));
  assert.equal(candidate.hint.startsWith(SOURCE_LABEL), true);
  assert.match(candidate.hint, /@Composable/);
  assert.match(candidate.hint, /mutableStateOf/);
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);

  const typedPath = "apps/android/src/main/kotlin/com/example/shop/TypedScreen.kt";
  const typed = kotlinFile("    val expanded: MutableState<Boolean> = mutableStateOf(false)");
  assert.deepEqual(ruleIds(editTurn(typedPath, base, typed)), ["E19"]);

  const qualified = `package com.example.shop

import androidx.compose.runtime.*

@androidx.compose.runtime.Composable
fun CartScreen(): MutableState<Boolean> {
    val expanded = mutableStateOf(false)
    return expanded
}
`;
  assert.deepEqual(ruleIds(editTurn(path, base, qualified)), ["E19"]);

  const silent = [
    editTurn(path, base, kotlinFile("    var expanded by remember { mutableStateOf(false) }\n    val title = \"Cart\"")),
    editTurn(path, base, kotlinFile("    val stable = remember {\n        var expanded by mutableStateOf(false)\n        expanded\n    }")),
    editTurn(path, base, kotlinFile("    Button(onClick = { val local = mutableStateOf(false) })")),
    editTurn(path, base, kotlinFile('    val title = "Cart"', "import androidx.compose.runtime.Composable")),
    editTurn(path, base, kotlinFile('    // var hidden by mutableStateOf(false)\n    val sample = """var hidden by mutableStateOf(false)"""\n    val title = "Cart"')),
    editTurn(path, kotlinFile("    var active by mutableStateOf(false)"), kotlinFile("    var active by mutableStateOf(true)")),
    editTurn(path, base, kotlinFile("    fun inner() = Unit\n    val title = \"Cart\"\nfun init() {\n    val local = mutableStateOf(false)\n}")),
    editTurn(path, base, kotlinFile('    val title = "Cart"', "import androidx.compose.runtime.*", "\n@Composable\nfun Helper(): Unit = mutableStateOf(false)\n")),
    editTurn("apps/android/src/androidTest/java/com/example/shop/TestScreen.kt", base, direct),
    editTurn("example/app/src/main/java/com/example/shop/CartScreen.kt", base, direct),
    editTurn("apps/android/src/main/java/com/example/shop/CartTest.kt", base, direct),
    editTurn(path, base, direct, { noPriorRead: true }),
    editTurn(path, base, direct, { overrides: { toolName: "write", input: { path, content: direct } } }),
  ];
  for (const turn of silent) assert.deepEqual(ruleIds(turn), []);
});

test("E20 unit: inline constructor ObservedObject hits while injection, StateObject, helpers, examples, existing state and test paths stay silent", () => {
  const path = "apps/ios/Sources/Store/CartView.swift";
  const swift = (body, opts = {}) => `import SwiftUI

struct ${opts.name ?? "CartView"}: ${opts.conformance ?? "View"} {
${body}
}
${opts.extra ?? ""}`;
  const base = swift('    let title = "Cart"');
  const direct = swift('    @ObservedObject private var viewModel = CartViewModel()\n    let title = "Cart"');
  const [candidate] = evaluateRules(editTurn(path, base, direct));
  assert.ok(candidate);
  assert.equal(candidate.ruleId, "E20");
  assert.equal(candidate.upstreamId, "swift-observed-object");
  assert.equal(candidate.hint, buildSwiftObservedObjectHint(path));
  assert.equal(candidate.hint.startsWith(SOURCE_LABEL), true);
  assert.match(candidate.hint, /SwiftUI View/);
  assert.match(candidate.hint, /@ObservedObject/);
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);

  assert.deepEqual(ruleIds(editTurn(path, base, swift('    @ObservedObject private var viewModel: CartViewModel = .init()'))), ["E20"]);
  assert.deepEqual(ruleIds(editTurn(path, base, swift('    @SwiftUI.ObservedObject var viewModel = CartViewModel()', { conformance: "SwiftUI.View, Equatable" }))), ["E20"]);

  const silent = [
    editTurn(path, base, swift("    @ObservedObject private var viewModel: CartViewModel")),
    editTurn(path, base, swift("    @ObservedObject private var viewModel: CartViewModel = .shared")),
    editTurn(path, base, swift("    @ObservedObject private var viewModel: CartViewModel = .current()")),
    editTurn(path, base, swift("    @StateObject private var viewModel = CartViewModel()")),
    editTurn(path, base, swift('    let title = "Cart"', { extra: "\nstruct Helper {\n    @ObservedObject var model = CartModel()\n}\n" })),
    editTurn(path, base, swift("    @ObservedObject private var viewModel = CartViewModel.shared")),
    editTurn(path, base, `import UIKit\n\nstruct CartView: View {\n    @ObservedObject private var viewModel = CartViewModel()\n}\n`),
    editTurn(path, swift("    @ObservedObject private var model = CartModel()"), swift("    @ObservedObject private var model = OldModel()")),
    editTurn(path, base, swift('    // @ObservedObject var hidden = HiddenModel()\n    let example = "@ObservedObject var hidden = HiddenModel()"')),
    editTurn("apps/ios/Tests/Store/CartViewTest.swift", base, direct),
    editTurn("apps/ios/Package.swift", base, direct),
    editTurn(path, base, direct, { noPriorRead: true }),
    editTurn(path, base, direct, { overrides: { toolName: "write", input: { path, content: direct } } }),
  ];
  for (const turn of silent) assert.deepEqual(ruleIds(turn), []);
});
