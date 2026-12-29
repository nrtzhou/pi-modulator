import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
} from "./harness.mjs";
import { createT26Project, runT26Pi } from "./t26-harness.mjs";
import { runT26Rpc } from "./t26-rpc-harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

test("T26 workflow parity: skill expansion, out-of-repo read, edit failure then success, TDD red and confirmation sentinel", () => {
  assertPiBaseline();
  const project = createT26Project();
  try {
    project.initGitRepo({
      "test/red.mjs": [
        'import assert from "node:assert/strict";',
        'assert.equal(1, 2, "intentional TDD red");',
        "",
      ].join("\n"),
    });
    const skillDir = join(project.root, "external-skill");
    const skillFile = join(skillDir, "SKILL.md");
    const referenceFile = join(skillDir, "references", "notes.md");
    project.writeProjectFile("../external-skill/references/notes.md", "OUT_OF_REPO_REFERENCE_MARKER\n");
    project.writeProjectFile("../external-skill/SKILL.md", [
      "---",
      "name: t26-check",
      "description: T26 workflow compatibility skill",
      "---",
      "# T26 Check",
      "Read the reference notes before editing. Keep the Matt workflow order.",
      "EXTERNAL_SKILL_MARKER",
      "",
    ].join("\n"));
    assert.ok(readFileSync(skillFile, "utf8").includes("EXTERNAL_SKILL_MARKER"));
    assert.ok(readFileSync(referenceFile, "utf8").includes("OUT_OF_REPO_REFERENCE_MARKER"));

    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: referenceFile } }] },
      {
        kind: "toolCalls",
        calls: [
          {
            name: "edit",
            args: { path: "src/pay.ts", edits: [{ oldText: "n * 4", newText: "n * 3" }] },
          },
        ],
      },
      {
        kind: "toolCalls",
        calls: [
          {
            name: "edit",
            args: { path: "src/pay.ts", edits: [{ oldText: "n * 2", newText: "n * 3" }] },
          },
        ],
      },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node test/red.mjs" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const options = {
      responses,
      prompt: "/skill:t26-check apply the compatibility check",
      extraArgs: ["--skill", skillFile],
      env: { NODE_TEST_CONTEXT: undefined },
    };
    const baseline = runT26Pi(project, { ...options, product: false });
    writeFileSync(join(project.projectDir, "src/pay.ts"), "export const price = (n: number) => n * 2;\n");
    const loaded = runT26Pi(project, { ...options, product: "temp" });
    for (const run of [baseline, loaded]) {
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.providerRequests.length, 5);
      assert.equal(finalAssistantText(run), QUESTION);
      assert.ok(!run.stderr.includes(SENTINEL));
    }
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(contextEditEntries(loaded).length, 0);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedProviderRequests(loaded, true)[0][0].sections, normalizedProviderRequests(baseline, true)[0][0].sections);
    assert.deepEqual(normalizedProviderRequests(loaded, true)[0][0].toolsAdded, normalizedProviderRequests(baseline, true)[0][0].toolsAdded);
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));

    const firstUser = loaded.providerRequests[0].messages.find((message) => message.role === "user");
    const firstUserText = (firstUser.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n");
    assert.ok(firstUserText.includes("EXTERNAL_SKILL_MARKER"), "skill content must be expanded into the first model request");
    assert.ok(loaded.providerRequests[0].messages[0].sections?.skills?.includes("t26-check") || firstUserText.includes("# T26 Check"));

    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults.length, 4);
    assert.equal(toolResults[0].toolName, "read");
    assert.equal(toolResults[0].isError, false);
    assert.equal(toolResults[0].input.path, referenceFile);
    assert.match(toolResults[0].content[0].text, /OUT_OF_REPO_REFERENCE_MARKER/);
    assert.equal(toolResults[1].toolName, "edit");
    assert.equal(toolResults[1].isError, true);
    assert.equal(toolResults[2].toolName, "edit");
    assert.equal(toolResults[2].isError, false);
    assert.equal(toolResults[3].toolName, "bash");
    assert.equal(toolResults[3].isError, true);
    assert.match(toolResults[3].content[0].text, /AssertionError|1 !== 2/);
    assert.match(readFileSync(join(project.projectDir, "src/pay.ts"), "utf8"), /n \* 3/);
  } finally {
    project.cleanup();
  }
});

test("T26 dual-axis review: Standards and Spec prompts keep independent replies without extra requests or hints", async () => {
  assertPiBaseline();
  const project = createT26Project();
  try {
    project.initGitRepo();
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/pay.ts" } }] },
      { kind: "text", text: "STANDARDS: independent finding A" },
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "package.json" } }] },
      { kind: "text", text: "SPEC: independent finding B" },
      { kind: "text", text: SENTINEL },
    ];
    async function runReview(loaded) {
      return runT26Rpc(project, { responses, product: loaded ? "temp" : false }, async (session) => {
        const first = await session.promptAndWait("Standards review of the current change", "standards");
        const second = await session.promptAndWait("Spec review of the current change", "spec");
        return { first, second };
      });
    }
    const baseline = await runReview(false);
    const loaded = await runReview(true);
    for (const run of [baseline, loaded]) {
      assert.equal(run.exitCode, 0, run.stderr);
      assert.equal(run.providerRequests.length, 4);
      assert.ok(!run.stderr.includes(SENTINEL));
      assert.equal(contextEditEntries({ jsonEvents: run.events }).length, 0);
      const finalReplies = run.events
        .filter(
          (event) =>
            event.type === "message_end" &&
            event.message?.role === "assistant" &&
            !event.message.content.some?.((block) => block.type === "toolCall"),
        )
        .map((event) => event.message.content.map((block) => block.text ?? "").join(""));
      assert.deepEqual(finalReplies, ["STANDARDS: independent finding A", "SPEC: independent finding B"]);
    }
    assert.equal(baseline.first.response.success, true);
    assert.equal(loaded.second.response.success, true);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, false));
  } finally {
    project.cleanup();
  }
});
