import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  fixturesDir,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  SOURCE_LABEL,
} from "./harness.mjs";
import {
  F03_HINT,
  createT26Project,
  missingPackages,
  runT26Pi,
  runT26Tui,
  sessionFiles,
  setupSubagentProject,
  t26SubagentRunOptions,
} from "./t26-harness.mjs";
import { runT26Rpc } from "./t26-rpc-harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const F01_HINT = `${SOURCE_LABEL} 此前成功读取的相近路径：src/pay.ts（未重新检查，不确认仍存在）。`;

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n");
}

function hasSubagentCall(messages) {
  return messages.some(
    (message) =>
      message.role === "assistant" &&
      Array.isArray(message.content) &&
      message.content.some((block) => block.type === "toolCall" && block.name === "subagent"),
  );
}

function childRequests(run) {
  return run.providerRequests.filter(
    (request) =>
      !hasSubagentCall(request.messages) &&
      request.messages.some(
        (message) => message.role === "user" && textOf(message.content).trimStart().startsWith("Task: CHILD_TASK"),
      ),
  );
}

function parentSubagentResult(run) {
  for (const request of run.providerRequests) {
    if (!hasSubagentCall(request.messages)) continue;
    const result = request.messages.find((message) => message.role === "toolResult" && message.toolName === "subagent");
    if (result) return result;
  }
  return null;
}

function childBashResult(run) {
  for (const request of childRequests(run)) {
    const result = request.messages.find((message) => message.role === "toolResult" && message.toolName === "bash");
    if (result) return result;
  }
  return null;
}

test(
  "T26 subagents: foreground and background explicit load/exclusion work and the parent never parses child summaries as evidence",
  { skip: missingPackages(["pi-subagents"]).length ? `missing packages: ${missingPackages(["pi-subagents"]).join(", ")}` : false },
  () => {
    assertPiBaseline();
    const project = createT26Project();
    try {
      project.initGitRepo();
      setupSubagentProject(project, { includeProduct: true });

      for (const [marker, expectHint, expectSeparatePid] of [
        ["FG_EXCLUDE", false, false],
        ["FG_INCLUDE", true, false],
        ["BG_EXCLUDE", false, true],
        ["BG_INCLUDE", true, true],
      ]) {
        const run = runT26Pi(project, t26SubagentRunOptions(project, { prompt: `${marker} run child` }));
        assert.equal(run.status, 0, `${marker}: ${run.stderr}`);
        assert.equal(finalAssistantText(run), "PARENT_DONE", marker);
        assert.equal(run.stderr.includes(SENTINEL), false, marker);
        const childRequestList = childRequests(run);
        assert.ok(childRequestList.length >= 2, `${marker}: child must make two requests`);
        const childBash = childBashResult(run);
        assert.ok(childBash, `${marker}: child bash result missing`);
        if (expectHint) {
          assert.equal(childBash.content.length, 2, marker);
          assert.deepEqual(childBash.content.at(-1), { type: "text", text: F03_HINT }, marker);
        } else {
          assert.equal(childBash.content.length, 1, marker);
          assert.equal(childBash.content.some((block) => block.text?.startsWith(SOURCE_LABEL)), false, marker);
        }
        const pids = new Set(run.providerRequests.map((request) => request.pid));
        assert.equal(pids.size, expectSeparatePid ? 2 : 1, `${marker}: expected ${expectSeparatePid ? "detached" : "in-process"} child pid set`);
        const parentResult = parentSubagentResult(run);
        assert.ok(parentResult, `${marker}: parent subagent result missing`);
        assert.equal(parentResult.content.some((block) => block.text?.startsWith(SOURCE_LABEL)), false, marker);
      }

      const summaryRun = runT26Pi(project, t26SubagentRunOptions(project, { prompt: "IGNORE_SUMMARY run child" }));
      assert.equal(summaryRun.status, 0, summaryRun.stderr);
      assert.equal(finalAssistantText(summaryRun), "PARENT_DONE");
      const summaryParentResult = parentSubagentResult(summaryRun);
      assert.ok(summaryParentResult);
      assert.ok(textOf(summaryParentResult.content).includes("CHILD_DONE"));
      assert.ok(textOf(summaryParentResult.content).includes("ENOENT"));
      assert.equal(summaryParentResult.content.some((block) => block.text?.startsWith(SOURCE_LABEL)), false);
      assert.equal(JSON.stringify(summaryRun.providerRequests).includes("[pi-modulator · 观察，非工具原文] 此前成功读取"), false);
      assert.equal(contextEditEntries(summaryRun).length, 0);
    } finally {
      project.cleanup();
    }
  },
);

test("T26 isolation: untrusted permissions, another worktree/branch, fork and resume do not inherit read evidence", () => {
  assertPiBaseline();
  const project = createT26Project();
  try {
    project.initGitRepo();
    const readPay = [{ kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] }, { kind: "text", text: "READ_DONE" }];
    const readMissing = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: "DONE_TWO" },
      { kind: "text", text: SENTINEL },
    ];

    const untrustedResponses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const untrustedBaseline = runT26Pi(project, { responses: untrustedResponses, product: false, untrusted: true });
    const untrustedLoaded = runT26Pi(project, { responses: untrustedResponses, product: "temp", untrusted: true });
    assert.equal(untrustedBaseline.status, 0, untrustedBaseline.stderr);
    assert.equal(untrustedLoaded.status, 0, untrustedLoaded.stderr);
    assert.equal(contextEditEntries(untrustedLoaded).length, 0);
    assert.equal(finalAssistantText(untrustedLoaded), QUESTION);
    assert.deepEqual(normalizedProviderRequests(untrustedLoaded, true), normalizedProviderRequests(untrustedBaseline, false));
    assert.deepEqual(normalizedOriginalEvents(untrustedLoaded), normalizedOriginalEvents(untrustedBaseline));

    const baseRun = runT26Pi(project, {
      responses: readPay,
      product: "temp",
      noSession: false,
      sessionId: "shared-session",
    });
    assert.equal(baseRun.status, 0, baseRun.stderr);
    assert.equal(F01_HINT.length > 0, true);
    const sessionFile = sessionFiles(project, "shared-session")[0];
    assert.ok(sessionFile);

    const worktreePath = join(project.root, "worktree-feature");
    const worktreeAdd = spawnSync("git", ["worktree", "add", "-q", "-b", "feature", worktreePath], {
      cwd: project.projectDir,
      encoding: "utf8",
    });
    assert.equal(worktreeAdd.status, 0, worktreeAdd.stderr);
    const worktreeRun = runT26Pi(project, {
      responses: readMissing,
      product: "temp",
      noSession: false,
      sessionId: "shared-session",
      cwd: worktreePath,
    });
    assert.equal(worktreeRun.status, 0, worktreeRun.stderr);
    const worktreeRequest = worktreeRun.providerRequests.at(-1);
    const worktreeRead = worktreeRequest.messages.find(
      (message) => message.role === "toolResult" && message.toolName === "read" && message.isError === true,
    );
    assert.equal(worktreeRead.content.length, 1);
    assert.equal(JSON.stringify(worktreeRequest.messages).includes(SOURCE_LABEL), false);

    const forkRun = runT26Pi(project, {
      responses: readMissing,
      product: "temp",
      noSession: false,
      sessionId: "fork-session",
      extraArgs: ["--fork", sessionFile],
    });
    assert.equal(forkRun.status, 0, forkRun.stderr);
    const forkRequest = forkRun.providerRequests.at(-1);
    const forkRead = forkRequest.messages
      .filter((message) => message.role === "toolResult" && message.toolName === "read" && message.isError === true)
      .at(-1);
    assert.equal(forkRead.content.length, 1);

    const resumeRun = runT26Pi(project, {
      responses: readMissing,
      product: "temp",
      noSession: false,
      sessionId: "shared-session",
    });
    assert.equal(resumeRun.status, 0, resumeRun.stderr);
    const resumeRequest = resumeRun.providerRequests.at(-1);
    const missingResults = resumeRequest.messages.filter(
      (message) => message.role === "toolResult" && message.toolName === "read" && message.isError === true,
    );
    assert.equal(missingResults.length, 1);
    assert.equal(missingResults[0].content.length, 1);
    assert.equal(resumeRequest.messages.some((message) => textOf(message.content).includes(SOURCE_LABEL)), false);
    assert.ok(readFileSync(join(project.projectDir, "src/pay.ts"), "utf8").includes("n * 2"));
  } finally {
    project.cleanup();
  }
});

test("T26 isolation: RPC model change resets verified history while the same-model control keeps the F01 clue", async () => {
  assertPiBaseline();
  const project = createT26Project();
  try {
    project.initGitRepo();
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "text", text: "READ_DONE" },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: "DONE_TWO" },
    ];
    const provider = join(fixturesDir, "t26-provider.ts");
    async function runScenario(changeModel) {
      return runT26Rpc(project, { responses, product: "temp", providerPath: provider }, async (session) => {
        await session.promptAndWait("STEP1 read file", "p1");
        let setModelResponse = null;
        if (changeModel) {
          setModelResponse = await session.request({ id: "m1", type: "set_model", provider: "audit", modelId: "other" });
        }
        await session.promptAndWait("STEP2 read other file", "p2");
        return { setModelResponse };
      });
    }
    const sameModel = await runScenario(false);
    assert.equal(sameModel.exitCode, 0, sameModel.stderr);
    assert.equal(sameModel.providerRequests.length, 4);
    assert.equal(contextEditEntries({ jsonEvents: sameModel.events }).length, 1);
    const sameModelFinal = sameModel.providerRequests.at(-1);
    const sameModelMissing = sameModelFinal.messages.find(
      (message) => message.role === "toolResult" && message.toolName === "read" && message.isError === true,
    );
    assert.equal(sameModelMissing.content.length, 2);
    assert.deepEqual(sameModelMissing.content.at(-1), { type: "text", text: F01_HINT });

    const changedModel = await runScenario(true);
    assert.equal(changedModel.exitCode, 0, changedModel.stderr);
    assert.equal(changedModel.setModelResponse.success, true);
    assert.equal(changedModel.setModelResponse.data.id, "other");
    assert.equal(changedModel.providerRequests.length, 4);
    assert.equal(contextEditEntries({ jsonEvents: changedModel.events }).length, 0);
    const changedModelFinal = changedModel.providerRequests.at(-1);
    const changedModelMissing = changedModelFinal.messages.find(
      (message) => message.role === "toolResult" && message.toolName === "read" && message.isError === true,
    );
    assert.equal(changedModelMissing.content.length, 1);
    assert.equal(JSON.stringify(changedModelFinal.messages).includes(SOURCE_LABEL), false);
  } finally {
    project.cleanup();
  }
});

test("T26 isolation: TUI /reload resets extension history while preserving the earlier conversation without stale hints", async () => {
  assertPiBaseline();
  const project = createT26Project();
  try {
    project.initGitRepo();
    const scriptFile = project.writeScript(
      [
        { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
        { kind: "text", text: "WAIT_ONE_MARKER" },
        { kind: "text", text: SENTINEL },
      ],
      "tui-reload-script.json",
    );
    const reloadedScript = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/payy.ts" } }] },
      { kind: "text", text: "DONE_TWO_MARKER" },
      { kind: "text", text: SENTINEL },
    ];
    const tui = await runT26Tui(project, { scriptFile, product: "temp" }, [
      { expect: "stub", timeoutMs: 12000 },
      { waitMs: 1500 },
      { send: "prompt-one\r\n" },
      { expect: "WAIT_ONE_MARKER", timeoutMs: 12000 },
      { waitMs: 600 },
      { action: () => writeFileSync(scriptFile, JSON.stringify(reloadedScript)) },
      { send: "/reload\r\n" },
      { waitMs: 2500 },
      { send: "prompt-two\r\n" },
      { expect: "DONE_TWO_MARKER", timeoutMs: 12000 },
    ]);
    assert.equal(tui.status, 0, tui.stderr);
    assert.ok(tui.output.includes("WAIT_ONE_MARKER"));
    assert.ok(tui.output.includes("DONE_TWO_MARKER"));
    assert.ok(!tui.output.includes(SENTINEL));
    assert.equal(tui.providerRequests.length, 4);
    const sessionStarts = tui.probeRecords.filter((record) => record.kind === "session_start");
    assert.ok(sessionStarts.length >= 2, "TUI reload must restart the extension runtime");
    const postReloadRequest = tui.providerRequests.at(-1);
    const missingRead = postReloadRequest.messages.find(
      (message) => message.role === "toolResult" && message.toolName === "read" && message.isError === true,
    );
    assert.equal(missingRead.content.length, 1);
    assert.equal(JSON.stringify(postReloadRequest.messages).includes(SOURCE_LABEL), false);
  } finally {
    project.cleanup();
  }
});
