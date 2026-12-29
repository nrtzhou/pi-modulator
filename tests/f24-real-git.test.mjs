import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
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
} from "./t09-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

function git(project, cwd, args, options = {}) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: project.home,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    },
  });
  if (!options.allowFailure) {
    assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result;
}

function configureRepo(project, cwd) {
  git(project, cwd, ["config", "user.name", "T09 Test"]);
  git(project, cwd, ["config", "user.email", "t09@example.invalid"]);
  git(project, cwd, ["config", "commit.gpgsign", "false"]);
}

function setupIsolatedRepos(project) {
  const work = project.projectDir;
  const remoteOne = join(project.root, "remote-one.git");
  const remoteTwo = join(project.root, "remote-two.git");
  const hooked = join(project.root, "hooked.git");
  const otherOne = join(project.root, "other-one");
  const otherTwo = join(project.root, "other-two");

  git(project, work, ["init", "-q", "-b", "main"]);
  configureRepo(project, work);
  writeFileSync(join(work, "app.txt"), "base\n");
  git(project, work, ["add", "app.txt"]);
  git(project, work, ["commit", "-q", "-m", "base"]);

  git(project, project.root, ["init", "-q", "--bare", remoteOne]);
  git(project, work, ["remote", "add", "origin", remoteOne]);
  git(project, work, ["push", "-q", "-u", "origin", "main"]);
  git(project, project.root, ["clone", "-q", "-b", "main", remoteOne, otherOne]);
  configureRepo(project, otherOne);
  writeFileSync(join(otherOne, "app.txt"), "remote change\n");
  git(project, otherOne, ["add", "app.txt"]);
  git(project, otherOne, ["commit", "-q", "-m", "remote change"]);
  git(project, otherOne, ["push", "-q", "origin", "main"]);

  git(project, work, ["fetch", "-q", "origin"]);
  writeFileSync(join(work, "local.txt"), "local change\n");
  git(project, work, ["add", "local.txt"]);
  git(project, work, ["commit", "-q", "-m", "local change"]);

  git(project, project.root, ["init", "-q", "--bare", remoteTwo]);
  git(project, work, ["remote", "add", "diverge", remoteTwo]);
  git(project, work, ["push", "-q", "diverge", "main"]);
  git(project, project.root, ["clone", "-q", "-b", "main", remoteTwo, otherTwo]);
  configureRepo(project, otherTwo);
  writeFileSync(join(otherTwo, "other.txt"), "other change\n");
  git(project, otherTwo, ["add", "other.txt"]);
  git(project, otherTwo, ["commit", "-q", "-m", "other change"]);
  git(project, otherTwo, ["push", "-q", "origin", "main"]);

  git(project, project.root, ["init", "-q", "--bare", hooked]);
  const hookPath = join(hooked, "hooks", "pre-receive");
  writeFileSync(hookPath, '#!/bin/sh\necho "policy says no" >&2\nexit 1\n');
  chmodSync(hookPath, 0o755);
  git(project, work, ["remote", "add", "hooked", hooked]);
}

test("F24 git-push-rejected: isolated real git remotes validate rejected push output beyond fixed replay", (t) => {
  assertPiBaseline();
  if (spawnSync("git", ["--version"], { encoding: "utf8" }).status !== 0) {
    t.skip("git executable unavailable");
    return;
  }
  const project = createProject();
  try {
    setupIsolatedRepos(project);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push origin main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push diverge main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push hooked main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push --porcelain origin main" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "git push missing-remote main" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses });

    assert.equal(baseline.providerRequests.length, responses.length - 1);
    assert.equal(loaded.providerRequests.length, responses.length - 1);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);

    const expectedHints = [
      F24_NON_FAST_FORWARD_HINT,
      F24_FETCH_FIRST_HINT,
      F24_NON_FAST_FORWARD_HINT,
    ];
    const edits = assertHintDeliveries(baseline, loaded, expectedHints);
    assert.equal(edits.length, 3);

    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[0].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[1].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, turnEnds[3].toolResultEntryIds[0]);

    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 5);
    for (const item of probeResults) {
      assert.equal(item.isError, true);
      assert.notEqual(item.structuredContent?.exit_code, 0);
    }
    assert.match(probeResults[0].structuredContent?.output ?? "", /\[rejected\].*main -> main \(non-fast-forward\)/);
    assert.match(probeResults[1].structuredContent?.output ?? "", /\[rejected\].*main -> main \(fetch first\)/);
    assert.match(probeResults[2].structuredContent?.output ?? "", /\[remote rejected\].*pre-receive hook declined/);
    assert.match(
      probeResults[3].structuredContent?.output ?? "",
      /!\trefs\/heads\/main:refs\/heads\/main\t\[rejected\] \(non-fast-forward\)/,
    );
    assert.doesNotMatch(probeResults[4].structuredContent?.output ?? "", /\[rejected\]/);

    const finalRequestHints = findHintBlocksInRequest(loaded, loaded.providerRequests.length - 1);
    assert.equal(finalRequestHints.length, 3);
    assert.deepEqual(finalRequestHints.map((item) => item.hints), [
      [{ type: "text", text: expectedHints[0] }],
      [{ type: "text", text: expectedHints[1] }],
      [{ type: "text", text: expectedHints[2] }],
    ]);
  } finally {
    project.cleanup();
  }
});
