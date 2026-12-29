import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  createProject,
  findHintBlocksInRequest,
  runBaselineAndLoaded,
} from "./harness.mjs";
import {
  assertHintDeliveries,
  F24_FETCH_FIRST_HINT,
  F24_NON_FAST_FORWARD_HINT,
  writeCommandStub,
} from "./t09-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const NORMAL_FETCH_FIRST =
  "To example\n ! [rejected]        topic -> topic (fetch first)\nerror: failed to push some refs to 'example'\n";
const NORMAL_NON_FAST_FORWARD =
  "To example\n ! [rejected]        feature/x -> feature/x (non-fast-forward)\nerror: failed to push some refs to 'example'\n";
const PORCELAIN_FETCH_FIRST =
  "To example\n!\trefs/heads/main:refs/heads/main\t[rejected] (fetch first)\nDone\n";

test("F24 git-push-rejected: hit, rejected-ref reasons, adjacent silent cases and duplicate suppression with real Pi 1.12.0", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    writeCommandStub(project, "git", [
      { match: "push -u origin topic", output: NORMAL_FETCH_FIRST, exit: 1 },
      { match: "push --set-upstream origin feature/x", output: NORMAL_NON_FAST_FORWARD, exit: 1 },
      { match: "push --porcelain -u origin main", output: PORCELAIN_FETCH_FIRST, exit: 1 },
      { match: "push auth-remote main", output: "fatal: Authentication failed for 'https://example.invalid/repo.git'\n", exit: 1 },
      {
        match: "push hook-remote main",
        output:
          "remote: policy says no\nTo example\n ! [remote rejected]        main -> main (pre-receive hook declined)\nerror: failed to push some refs to 'example'\n",
        exit: 1,
      },
      {
        match: "push --porcelain porcelain-hook-remote main",
        output:
          "remote: policy says no\nTo example\n!\trefs/heads/main:refs/heads/main\t[remote rejected] (pre-receive hook declined)\nDone\n",
        exit: 1,
      },
      {
        match: "push suggestion-remote main",
        output:
          "To example\nhint: Updates were rejected because the tip of your current branch is behind\nhint: non-fast-forward\n",
        exit: 1,
      },
      {
        match: "push prefixed-remote main",
        output:
          "To example\nremote: ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to 'example'\n",
        exit: 1,
      },
      {
        match: "push stale-remote main",
        output: "To example\n ! [rejected]        main -> main (stale info)\nerror: failed to push some refs\n",
        exit: 1,
      },
      {
        match: "push porcelain-format-remote main",
        output: "To example\n!\trefs/heads/main:refs/heads/main\t[rejected] (fetch first)\n",
        exit: 1,
      },
      {
        match: "push --porcelain normal-format-remote main",
        output: "To example\n ! [rejected]        main -> main (fetch first)\n",
        exit: 1,
      },
      {
        match: "push --dry-run dry-remote main",
        output: "To example\n ! [rejected]        main -> main (fetch first)\n",
        exit: 1,
      },
      {
        match: "push --force-with-lease force-remote main",
        output: "To example\n ! [rejected]        main -> main (non-fast-forward)\n",
        exit: 1,
      },
      {
        match: "push origin main",
        output: "To example\n ! [rejected]        main -> main (fetch first)\n",
        exit: 1,
      },
      {
        match: "push pipe-remote main",
        output: "To example\n ! [rejected]        main -> main (fetch first)\n",
        exit: 1,
      },
      {
        match: "push --help",
        output: "To example\n ! [rejected]        main -> main (fetch first)\n",
        exit: 1,
      },
      {
        match: "pull",
        output: "To example\n ! [rejected]        main -> main (fetch first)\n",
        exit: 1,
      },
      {
        match: "push ok-remote main",
        output: "To example\n ! [rejected]        main -> main (fetch first)\n",
        exit: 0,
      },
    ]);

    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push -u origin topic" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push -u origin topic" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push --set-upstream origin feature/x" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push --porcelain -u origin main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push auth-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push hook-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push --porcelain porcelain-hook-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push suggestion-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push prefixed-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push stale-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push porcelain-format-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push --porcelain normal-format-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push --dry-run dry-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push --force-with-lease force-remote main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push origin main && echo done" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "set -o pipefail; git push pipe-remote main | cat" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push $REMOTE main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push --help" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git pull" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push ok-remote main" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: { REMOTE: "origin" } });

    assert.equal(baseline.providerRequests.length, responses.length - 1);
    assert.equal(loaded.providerRequests.length, responses.length - 1);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);

    const expectedHints = [F24_FETCH_FIRST_HINT, F24_NON_FAST_FORWARD_HINT, F24_FETCH_FIRST_HINT];
    const edits = assertHintDeliveries(baseline, loaded, expectedHints);
    assert.equal(edits.length, 3);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.match(edits[0].replacement.content[0].text, /\[rejected\] +topic -> topic \(fetch first\)/);
    assert.match(edits[1].replacement.content[0].text, /\[rejected\] +feature\/x -> feature\/x \(non-fast-forward\)/);
    assert.match(edits[2].replacement.content[0].text, /\[rejected\] \(fetch first\)/);

    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[2].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, turnEnds[3].toolResultEntryIds[0]);

    const finalRequestHints = findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1);
    assert.equal(finalRequestHints.length, 3);
    assert.deepEqual(finalRequestHints.map((item) => item.hints), [
      [{ type: "text", text: expectedHints[0] }],
      [{ type: "text", text: expectedHints[1] }],
      [{ type: "text", text: expectedHints[2] }],
    ]);

    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 20);
    assert.equal(probeResults[19].isError, false);
    assert.equal(probeResults[19].structuredContent?.exit_code, 0);
    for (let index = 0; index < 18; index += 1) {
      assert.equal(probeResults[index].isError, true, `turn ${index}`);
      assert.equal(probeResults[index].structuredContent?.exit_code, 1, `turn ${index}`);
    }
  } finally {
    project.cleanup();
  }
});
