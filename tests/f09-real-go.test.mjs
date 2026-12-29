import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
} from "./harness.mjs";
import { GO_MODULE_DRIFT_HINT } from "../src/rules/go-module-drift.ts";
import { assertDeliveredHint, assertHintFromRequestIndex, QUESTION, SENTINEL, toolResultTurnEnds } from "./t06-helpers.mjs";

function writeFixture(projectDir) {
  const dep2 = join(projectDir, "dep2");
  const dep = join(projectDir, "dep");
  mkdirSync(dep2, { recursive: true });
  mkdirSync(dep, { recursive: true });
  writeFileSync(join(dep2, "go.mod"), "module example.com/dep2\n\ngo 1.17\n");
  writeFileSync(join(dep2, "dep2.go"), "package dep2\n\nfunc Value() int { return 1 }\n");
  writeFileSync(join(dep, "go.mod"), "module example.com/dep\n\ngo 1.17\n\nrequire example.com/dep2 v0.0.0\n");
  writeFileSync(join(dep, "dep.go"), 'package dep\n\nimport "example.com/dep2"\n\nfunc Value() int { return dep2.Value() }\n');
  const goMod = [
    "module example.com/app",
    "",
    "go 1.17",
    "",
    "require example.com/dep v0.0.0",
    "",
    "replace example.com/dep => ./dep",
    "replace example.com/dep2 => ./dep2",
    "",
  ].join("\n");
  writeFileSync(join(projectDir, "go.mod"), goMod);
  writeFileSync(
    join(projectDir, "main.go"),
    'package main\n\nimport (\n\t"fmt"\n\n\t"example.com/dep"\n)\n\nfunc main() { fmt.Println(dep.Value()) }\n',
  );
  writeFileSync(join(projectDir, "main_test.go"), 'package main\n\nimport "testing"\n\nfunc TestValue(t *testing.T) {}\n');
  return goMod;
}

test("F09 go-module-drift: isolated real go validation distinguishes real tool output from fixed replay", (t) => {
  assertPiBaseline();
  const goCheck = spawnSync("go", ["version"], { encoding: "utf8" });
  if (goCheck.error || goCheck.status !== 0) {
    t.skip("real go executable unavailable; fixed replay tests cover the matcher");
    return;
  }
  const project = createProject();
  try {
    const goModBefore = writeFixture(project.projectDir);
    const goEnv = {
      GOTOOLCHAIN: "local",
      GOPROXY: "off",
      GOSUMDB: "off",
      GOFLAGS: "",
      GOWORK: "off",
      GOPATH: join(project.root, "gopath"),
      GOMODCACHE: join(project.root, "gopath", "pkg", "mod"),
      GOCACHE: join(project.root, "gocache"),
    };
    const commands = ["go build ./...", "go list ./...", "go build -badflag ./...", "go test ./..."];
    const responses = [
      ...commands.map((command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] })),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env: goEnv });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 5);
    assert.equal(loaded.providerRequests.length, 5);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.ok(!loaded.stderr.includes("SENTINEL"));

    assert.equal(contextEditEntries(baseline).length, 0);
    const edit = assertDeliveredHint(loaded, GO_MODULE_DRIFT_HINT, 0);
    assert.match(edit.replacement.content[0].text, /updates to go\.mod needed/);
    assert.equal(edit.replacement.content.length, 2);
    assertHintFromRequestIndex(loaded, GO_MODULE_DRIFT_HINT, 0);

    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, commands.length);
    assert.deepEqual(
      probeResults.map((record) => record.structuredContent?.exit_code),
      [1, 1, 2, 1],
    );
    for (const index of [0, 1, 3]) {
      assert.match(probeResults[index].structuredContent?.output ?? "", /^go: updates to go\.mod needed\b/m);
    }
    assert.match(probeResults[2].structuredContent?.output ?? "", /flag provided but not defined: -badflag/);
    const turnEnds = toolResultTurnEnds(loaded);
    assert.equal(turnEnds.length, commands.length);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));

    assert.equal(readFileSync(join(project.projectDir, "go.mod"), "utf8"), goModBefore);
    assert.equal(existsSync(join(project.projectDir, "go.sum")), false);
  } finally {
    project.cleanup();
  }
});
