import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedProviderRequests,
  SOURCE_LABEL,
} from "./harness.mjs";
import {
  F03_HINT,
  contextEditEntriesInSession,
  createT26Project,
  readSessionEntries,
  repoRoot,
  runT26Install,
  runT26Pi,
  runT26PiConfig,
  runT26Remove,
  runT26Tui,
  sessionFiles,
} from "./t26-harness.mjs";
import { runT26Rpc } from "./t26-rpc-harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const RESPONSES = [
  { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
  { kind: "text", text: QUESTION },
  { kind: "text", text: SENTINEL },
];

function assertDeliveredJson(run) {
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.providerRequests.length, 2);
  assert.equal(finalAssistantText(run), QUESTION);
  assert.ok(!run.stderr.includes(SENTINEL));
  const edits = contextEditEntries(run);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].replacement.content.length, 2);
  assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F03_HINT });
  const toolResult = run.providerRequests[1].messages.find((message) => message.role === "toolResult");
  assert.equal(toolResult.isError, true);
  assert.equal(toolResult.content.length, 2);
  assert.deepEqual(toolResult.content.at(-1), { type: "text", text: F03_HINT });
  assert.ok(run.probeRecords.some((record) => record.kind === "tool_result" && record.toolName === "bash" && record.isError === true));
}

function assertSilentJson(run) {
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.providerRequests.length, 2);
  assert.equal(finalAssistantText(run), QUESTION);
  assert.equal(contextEditEntries(run).length, 0);
  const toolResult = run.providerRequests[1].messages.find((message) => message.role === "toolResult");
  assert.equal(toolResult.content.length, 1);
  assert.ok(!run.stderr.includes(SENTINEL));
}

test("T26 lifecycle: temporary load, install, disable, remove, new-session fallback and persisted replacement retention", async () => {
  assertPiBaseline();
  const project = createT26Project();
  try {
    const tempDisabled = runT26Pi(project, { responses: RESPONSES, product: false });
    assertSilentJson(tempDisabled);
    assert.equal(project.readSettings().packages.length, 0);

    const tempLoaded = runT26Pi(project, { responses: RESPONSES, product: "temp" });
    assertDeliveredJson(tempLoaded);
    assert.equal(project.readSettings().packages.length, 0, "temporary -e load must not edit settings");

    const install = runT26Install(project);
    assert.equal(install.status, 0, install.stderr);
    const installedSettings = project.readSettings();
    assert.equal(installedSettings.packages.length, 1);
    assert.equal(realpathSync(resolve(project.agentDir, String(installedSettings.packages[0]))), realpathSync(repoRoot));

    const installed = runT26Pi(project, { responses: RESPONSES, product: "installed", discovery: true });
    assertDeliveredJson(installed);

    const originalRun = runT26Pi(project, {
      responses: RESPONSES,
      product: "installed",
      discovery: true,
      noSession: false,
      sessionId: "t26session",
    });
    assertDeliveredJson(originalRun);
    const files = sessionFiles(project, "t26session");
    assert.equal(files.length, 1);
    const sessionFile = files[0];
    const entriesBeforeDisable = readSessionEntries(sessionFile);
    const toolResultEntry = entriesBeforeDisable.find((entry) => entry.type === "message" && entry.message?.role === "toolResult");
    assert.ok(toolResultEntry);
    const persistedEdit = contextEditEntriesInSession(entriesBeforeDisable).find((entry) =>
      entry.replacement?.content?.some((block) => block.text?.startsWith(SOURCE_LABEL)),
    );
    assert.ok(persistedEdit);
    assert.equal(persistedEdit.targetId, toolResultEntry.id);
    assert.deepEqual(persistedEdit.replacement.content, [
      ...toolResultEntry.message.content,
      { type: "text", text: F03_HINT },
    ]);
    const persistedEditId = persistedEdit.id;

    const config = await runT26PiConfig(project);
    assert.equal(config.status, 0, config.stderr);
    const disabledSettings = project.readSettings();
    assert.deepEqual(disabledSettings.packages, [
      { source: installedSettings.packages[0], extensions: ["-extensions/pi-modulator.ts"] },
    ]);

    const disabledNew = runT26Pi(project, {
      responses: RESPONSES,
      product: "installed",
      discovery: true,
      noSession: false,
      sessionId: "t26-disabled-new",
    });
    assertSilentJson(disabledNew);
    const newSessionFile = sessionFiles(project, "t26-disabled-new")[0];
    assert.ok(newSessionFile);
    assert.equal(contextEditEntriesInSession(readSessionEntries(newSessionFile)).length, 0);

    const resumeResponses = [{ kind: "text", text: "AFTER_RESUME" }];
    const resumed = runT26Pi(project, {
      responses: resumeResponses,
      product: "installed",
      discovery: true,
      noSession: false,
      sessionId: "t26session",
    });
    assert.equal(resumed.status, 0, resumed.stderr);
    assert.equal(resumed.providerRequests.length, 1);
    assert.equal(contextEditEntries(resumed).length, 0);
    const resumedToolResult = resumed.providerRequests[0].messages.find((message) => message.role === "toolResult");
    assert.equal(resumedToolResult.toolName, "bash");
    assert.deepEqual(resumedToolResult.content, [
      ...toolResultEntry.message.content,
      { type: "text", text: F03_HINT },
    ]);
    const entriesAfterResume = readSessionEntries(sessionFile);
    assert.equal(contextEditEntriesInSession(entriesAfterResume).filter((entry) => entry.id === persistedEditId).length, 1);

    const remove = runT26Remove(project);
    assert.equal(remove.status, 0, remove.stderr);
    assert.deepEqual(project.readSettings().packages, []);
    const removed = runT26Pi(project, { responses: RESPONSES, product: "installed", discovery: true });
    assertSilentJson(removed);
    assert.equal(contextEditEntriesInSession(readSessionEntries(sessionFile)).filter((entry) => entry.id === persistedEditId).length, 1);

    const temporaryAgain = runT26Pi(project, { responses: RESPONSES, product: "temp" });
    assertDeliveredJson(temporaryAgain);
  } finally {
    project.cleanup();
  }
});

test("T26 modes: print, JSON, RPC and TUI keep original protocols and deliver one bounded observation", async () => {
  assertPiBaseline();
  const project = createT26Project();
  try {
    const jsonRun = runT26Pi(project, { responses: RESPONSES, product: "temp", mode: "json" });
    assertDeliveredJson(jsonRun);
    const baseline = runT26Pi(project, { responses: RESPONSES, product: false, mode: "json" });
    assertSilentJson(baseline);
    assert.deepEqual(normalizedProviderRequests(jsonRun, true), normalizedProviderRequests(baseline, true));

    const printRun = runT26Pi(project, { responses: RESPONSES, product: "temp", mode: "print" });
    assert.equal(printRun.status, 0, printRun.stderr);
    assert.equal(printRun.stdout.trim(), QUESTION);
    assert.equal(printRun.providerRequests.length, 2);
    assert.ok(!printRun.stderr.includes(SENTINEL));
    const printToolResult = printRun.providerRequests[1].messages.find((message) => message.role === "toolResult");
    assert.equal(printToolResult.isError, true);
    assert.deepEqual(printToolResult.content.at(-1), { type: "text", text: F03_HINT });

    const rpcRun = await runT26Rpc(project, { responses: RESPONSES, product: "temp" }, async (session) => {
      const result = await session.promptAndWait("audit", "p1");
      return { promptResponse: result.response, promptEvents: result.events };
    });
    assert.equal(rpcRun.exitCode, 0, rpcRun.stderr);
    assert.equal(rpcRun.promptResponse.success, true);
    assert.equal(rpcRun.providerRequests.length, 2);
    assert.ok(!rpcRun.stderr.includes(SENTINEL));
    const rpcEdits = contextEditEntries({ jsonEvents: rpcRun.events });
    assert.equal(rpcEdits.length, 1);
    assert.deepEqual(rpcEdits[0].replacement.content.at(-1), { type: "text", text: F03_HINT });
    const rpcFinalMessage = rpcRun.events
      .filter((event) => event.type === "message_end" && event.message?.role === "assistant")
      .at(-1);
    assert.equal(rpcFinalMessage.message.content[0].text, QUESTION);
    assert.equal(findHintBlocksInRequest(rpcRun, 1).length, 1);

    const tui = await runT26Tui(project, { responses: RESPONSES, product: "temp" }, [
      { expect: "stub", timeoutMs: 12000 },
      { waitMs: 1500 },
      { send: "audit\r\n" },
      { expect: QUESTION, timeoutMs: 12000 },
    ]);
    assert.equal(tui.status, 0, tui.stderr);
    assert.ok(tui.output.includes(QUESTION));
    assert.ok(!tui.output.includes(SENTINEL));
    assert.equal(tui.providerRequests.length, 2);
    const tuiToolResult = tui.providerRequests[1].messages.find((message) => message.role === "toolResult");
    assert.equal(tuiToolResult.isError, true);
    assert.deepEqual(tuiToolResult.content.at(-1), { type: "text", text: F03_HINT });
    assert.ok(tui.probeRecords.some((record) => record.kind === "session_start"));
  } finally {
    project.cleanup();
  }
});
