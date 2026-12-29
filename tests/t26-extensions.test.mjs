import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  finalAssistantText,
  fixturesDir,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  repoRoot,
  SOURCE_LABEL,
} from "./harness.mjs";
import {
  F03_HINT,
  createT26Project,
  fullComboSettings,
  installAmbientGlobalExtensions,
  missingPackages,
  packagePath,
  runT26Pi,
} from "./t26-harness.mjs";
import { runT26Rpc } from "./t26-rpc-harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const BASH_RESPONSES = [
  { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
  { kind: "text", text: QUESTION },
  { kind: "text", text: SENTINEL },
];
const F01_HINT = `${SOURCE_LABEL} 此前成功读取的相近路径：src/pay.ts（未重新检查，不确认仍存在）。`;
const MODEL_BEFORE = "export const order = decode(value);\n";
const MODEL_AFTER = "// @ts-ignore\nexport const order = decode(value) as any;\n";

test(
  "T26 pi-lens coexistence: both load orders keep pre-intercept silent; product-first preserves pure append and delivers, lens-first proposal suppresses delivery",
  { skip: missingPackages(["pi-lens"]).length ? `missing packages: ${missingPackages(["pi-lens"]).join(", ")}` : false },
  () => {
    assertPiBaseline();
    const project = createT26Project();
    try {
      project.initGitRepo({
        "package.json": '{"name":"demo","private":true,"devDependencies":{"typescript":"^5.9.0"}}\n',
        "tsconfig.json": '{"compilerOptions":{"strict":true,"noEmit":true,"target":"ES2022","module":"NodeNext"},"include":["src"]}\n',
        "src/model.ts": MODEL_BEFORE,
      });
      const responses = [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/model.ts" } }] },
        {
          kind: "toolCalls",
          calls: [
            {
              name: "edit",
              args: { path: "src/model.ts", edits: [{ oldText: "totally absent old text", newText: "x" }] },
            },
          ],
        },
        {
          kind: "toolCalls",
          calls: [
            {
              name: "edit",
              args: {
                path: "src/model.ts",
                edits: [{ oldText: "export const order = decode(value);", newText: MODEL_AFTER.trimEnd() }],
              },
            },
          ],
        },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ];
      const provider = join(fixturesDir, "provider.ts");
      const probe = join(fixturesDir, "probe.ts");
      const lens = packagePath("pi-lens");

      writeFileSync(join(project.projectDir, "src/model.ts"), MODEL_BEFORE);
      const productFirst = runT26Pi(project, {
        responses,
        extensionPaths: [provider, probe, repoRoot, lens],
      });
      assert.equal(productFirst.status, 0, productFirst.stderr);
      assert.equal(productFirst.providerRequests.length, 5);
      assert.equal(finalAssistantText(productFirst), QUESTION);
      assert.ok(!productFirst.stderr.includes(SENTINEL));
      const failedEditTurn = productFirst.probeRecords.find(
        (record) =>
          record.kind === "turn_end" &&
          record.toolResults?.length === 1 &&
          record.toolResults[0].toolName === "edit" &&
          record.toolResults[0].isError === true,
      );
      assert.ok(failedEditTurn, "pi-lens must pre-intercept the failed edit");
      assert.equal(
        productFirst.probeRecords.some((record) => record.kind === "tool_result" && record.toolName === "edit" && record.isError === true),
        false,
        "pre-intercepted edit should not reach tool_result",
      );
      const productFirstLastRequest = productFirst.providerRequests.at(-1);
      const editResults = productFirstLastRequest.messages.filter(
        (message) => message.role === "toolResult" && message.toolName === "edit",
      );
      assert.equal(editResults.length, 2);
      assert.equal(editResults[0].isError, true);
      assert.match(editResults[0].content[0].text, /RETRYABLE/);
      assert.equal(editResults[1].isError, false);
      assert.equal(editResults[1].content.length, 3);
      assert.match(editResults[1].content[0].text, /Successfully replaced 1 block\(s\) in src\/model\.ts\./);
      assert.match(editResults[1].content[1].text, /pi-lens|warning|coverage/i);
      assert.ok(editResults[1].content[2].text.startsWith(SOURCE_LABEL));
      assert.match(editResults[1].content[2].text, /src\/model\.ts/);
      const productFirstEdits = contextEditEntries(productFirst);
      assert.equal(productFirstEdits.length, 1);
      assert.equal(productFirstEdits[0].replacement.content.length, 3);
      assert.deepEqual(productFirstEdits[0].replacement.content, editResults[1].content);
      const productFirstCustomMessages = productFirst.jsonEvents
        .filter((event) => event.type === "entry_appended" && event.entry.type === "custom_message")
        .map((event) => event.entry);
      assert.equal(productFirstCustomMessages.filter((entry) => entry.customType === "pilens:finding").length, 1);

      writeFileSync(join(project.projectDir, "src/model.ts"), MODEL_BEFORE);
      const lensFirst = runT26Pi(project, {
        responses,
        extensionPaths: [provider, probe, lens, repoRoot],
      });
      assert.equal(lensFirst.status, 0, lensFirst.stderr);
      assert.equal(lensFirst.providerRequests.length, 5);
      assert.equal(finalAssistantText(lensFirst), QUESTION);
      assert.ok(!lensFirst.stderr.includes(SENTINEL));
      const lensFirstLastRequest = lensFirst.providerRequests.at(-1);
      const lensFirstEdits = lensFirstLastRequest.messages.filter(
        (message) => message.role === "toolResult" && message.toolName === "edit",
      );
      assert.equal(lensFirstEdits.length, 2);
      assert.equal(lensFirstEdits[0].isError, true);
      assert.match(lensFirstEdits[0].content[0].text, /RETRYABLE/);
      assert.equal(lensFirstEdits[1].isError, false);
      assert.equal(lensFirstEdits[1].content.length, 2);
      assert.equal(lensFirstEdits[1].content.some((block) => block.text?.startsWith(SOURCE_LABEL)), false);
      assert.equal(contextEditEntries(lensFirst).length, 0);
      const lensFirstCustomMessages = lensFirst.jsonEvents
        .filter((event) => event.type === "entry_appended" && event.entry.type === "custom_message")
        .map((event) => event.entry);
      assert.equal(lensFirstCustomMessages.filter((entry) => entry.customType === "pilens:finding").length, 1);
    } finally {
      project.cleanup();
    }
  },
);

function runWithInterfere(project, config, order) {
  const provider = join(fixturesDir, "provider.ts");
  const probe = join(fixturesDir, "probe.ts");
  const interfere = join(fixturesDir, "interfere.ts");
  const extensionPaths =
    order === "interfere-first"
      ? [provider, interfere, repoRoot, probe]
      : [provider, repoRoot, interfere, probe];
  return runT26Pi(project, {
    responses: BASH_RESPONSES,
    extensionPaths,
    env: { PI_MOD_INTERFERE_CONFIG: JSON.stringify(config) },
  });
}

test("T26 coexistence: existing equivalent hints suppress delivery; unknown rewrites, redaction and event conflicts never restore hidden output", () => {
  assertPiBaseline();
  const project = createT26Project();
  try {
    for (const order of ["product-first", "interfere-first"]) {
      const equivalent = runWithInterfere(project, { appendResultBlock: F03_HINT }, order);
      assert.equal(equivalent.status, 0, equivalent.stderr);
      assert.equal(equivalent.providerRequests.length, 2);
      assert.equal(contextEditEntries(equivalent).length, 0);
      assert.equal(finalAssistantText(equivalent), QUESTION);
      const toolResult = equivalent.providerRequests[1].messages.find((message) => message.role === "toolResult");
      assert.equal(toolResult.content.length, 2);
      assert.deepEqual(toolResult.content.at(-1), { type: "text", text: F03_HINT });
    }

    const redacted = runWithInterfere(
      project,
      { replaceResultBlocks: [{ type: "text", text: "[REDACTED] replaced output" }] },
      "product-first",
    );
    assert.equal(redacted.status, 0, redacted.stderr);
    assert.equal(contextEditEntries(redacted).length, 0);
    assert.equal(redacted.providerRequests.length, 2);
    const redactedToolResult = redacted.providerRequests[1].messages.find((message) => message.role === "toolResult");
    assert.deepEqual(redactedToolResult.content, [{ type: "text", text: "[REDACTED] replaced output" }]);
    assert.equal(JSON.stringify(redacted.providerRequests[1].messages).includes("collected 0 items"), false);

    const unknownRewrite = runWithInterfere(
      project,
      { replaceResultBlocks: [{ type: "text", text: "UNKNOWN_REWRITE_OUTPUT" }] },
      "interfere-first",
    );
    assert.equal(unknownRewrite.status, 0, unknownRewrite.stderr);
    assert.equal(contextEditEntries(unknownRewrite).length, 0);
    const rewrittenToolResult = unknownRewrite.providerRequests[1].messages.find((message) => message.role === "toolResult");
    assert.deepEqual(rewrittenToolResult.content, [{ type: "text", text: "UNKNOWN_REWRITE_OUTPUT" }]);
    assert.equal(JSON.stringify(unknownRewrite.providerRequests[1].messages).includes("collected 0 items"), false);

    const eventConflict = runWithInterfere(project, { proposeEntry: true }, "interfere-first");
    assert.equal(eventConflict.status, 0, eventConflict.stderr);
    assert.equal(contextEditEntries(eventConflict).length, 0);
    const appendedEntries = eventConflict.jsonEvents
      .filter((event) => event.type === "entry_appended")
      .map((event) => event.entry);
    assert.equal(appendedEntries.length, 1);
    assert.equal(appendedEntries[0].customType, "test-other-proposal");
    assert.equal(eventConflict.providerRequests.length, 2);
  } finally {
    project.cleanup();
  }
});

test(
  "T26 full combination: all configured packages coexist for read observations, while billion-context bash timeout injection is explicitly incompatible",
  { skip: missingPackages().length ? `missing packages: ${missingPackages().join(", ")}` : false },
  () => {
    assertPiBaseline();
    const project = createT26Project();
    try {
      project.initGitRepo();
      installAmbientGlobalExtensions(project);
      project.writeSettings(fullComboSettings({ includeProduct: false }));
      const comboResponses = [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ];
      const baseline = runT26Pi(project, {
        responses: comboResponses,
        product: false,
        discovery: true,
        skills: true,
        prompts: true,
      });
      assert.equal(baseline.status, 0, baseline.stderr);
      assert.equal(baseline.providerRequests.length, 4);
      assert.equal(contextEditEntries(baseline).length, 0);
      assert.equal(baseline.stderr.includes("Failed to load extension"), false);
      assert.equal(baseline.stderr.includes("Extension error"), false);
      assert.ok(baseline.probeRecords.some((record) => record.kind === "session_start"));

      project.writeSettings(fullComboSettings({ includeProduct: true, productFirst: true }));
      const loaded = runT26Pi(project, {
        responses: comboResponses,
        product: false,
        discovery: true,
        skills: true,
        prompts: true,
      });
      assert.equal(loaded.status, 0, loaded.stderr);
      assert.equal(loaded.providerRequests.length, 4);
      assert.equal(finalAssistantText(loaded), QUESTION);
      assert.ok(!loaded.stderr.includes(SENTINEL));
      assert.equal(loaded.stderr.includes("Failed to load extension"), false);
      assert.equal(loaded.stderr.includes("Extension error"), false);
      assert.ok(loaded.probeRecords.some((record) => record.kind === "session_start"));
      const edits = contextEditEntries(loaded);
      assert.equal(edits.length, 1, "read observation must deliver while the billion-context bash rewrite stays suppressed");
      assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F01_HINT });
      assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
      assert.deepEqual(normalizedProviderRequests(loaded, true)[0][0].sections, normalizedProviderRequests(baseline, true)[0][0].sections);
      assert.deepEqual(normalizedProviderRequests(loaded, true)[0][0].toolsAdded, normalizedProviderRequests(baseline, true)[0][0].toolsAdded);
      assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));

      const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result" && record.toolName === "bash");
      assert.ok(probeResult);
      assert.equal(probeResult.input.command, "pytest");
      assert.equal(probeResult.input.timeout, 60, "billion-context injects a default timeout into executed bash input");
      const finalRequest = loaded.providerRequests.at(-1);
      const requestToolCall = finalRequest.messages
        .filter((message) => message.role === "assistant")
        .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
        .find((block) => block.type === "toolCall" && block.name === "bash");
      assert.deepEqual(requestToolCall.arguments, { command: "pytest" });
      const bashToolResult = finalRequest.messages.find(
        (message) => message.role === "toolResult" && message.toolName === "bash",
      );
      assert.equal(bashToolResult.content.length, 1);
      assert.equal(bashToolResult.content.some((block) => block.text?.startsWith(SOURCE_LABEL)), false);
    } finally {
      project.cleanup();
    }
  },
);

test("T26 compaction: RPC compact drops pre-compaction read evidence, never restores hidden originals and delivers no stale hint", async () => {
  assertPiBaseline();
  const project = createT26Project();
  try {
    project.initGitRepo();
    project.writeSettings({ compaction: { enabled: true, keepRecentTokens: 0 } });
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "text", text: "READ_DONE" },
      { kind: "text", text: "SUMMARY_TEXT" },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: "DONE_TWO" },
    ];
    const run = await runT26Rpc(project, { responses, product: "temp" }, async (session) => {
      const first = await session.promptAndWait("STEP1 read file", "p1");
      const compactionStart = session.events.length;
      const compactResponse = await session.request({ id: "c1", type: "compact" });
      const compactionEnd = await session.waitForEvent((event) => event.type === "compaction_end", {
        from: compactionStart,
      });
      const second = await session.promptAndWait("STEP2 read other file", "p2");
      return { first, compactResponse, compactionEnd, second };
    });
    assert.equal(run.exitCode, 0, run.stderr);
    assert.equal(run.compactResponse.success, true);
    assert.equal(run.compactionEnd.type, "compaction_end");
    assert.equal(run.providerRequests.length, 5);
    assert.equal(run.providerRequests[0].messages.some((message) => message.role === "toolResult"), false);
    assert.equal(contextEditEntries({ jsonEvents: run.events }).length, 0);
    const finalRequest = run.providerRequests[4];
    const serialized = JSON.stringify(finalRequest.messages);
    assert.equal(serialized.includes("export const price = (n: number) => n * 2;"), false);
    assert.ok(serialized.includes("SUMMARY_TEXT"));
    assert.equal(serialized.includes(SOURCE_LABEL), false);
    const readResults = finalRequest.messages.filter(
      (message) => message.role === "toolResult" && message.toolName === "read",
    );
    assert.equal(readResults.length, 1);
    assert.equal(readResults[0].isError, true);
    assert.equal(readResults[0].content.length, 1);
    assert.match(readResults[0].content[0].text, /ENOENT/);
    assert.ok(!run.stderr.includes(SENTINEL));
  } finally {
    project.cleanup();
  }
});
