import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { F19_HINT } from "../src/rules/expo-dependency-mismatch.ts";
import { F18_HINT } from "../src/rules/next-client-hook.ts";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runBaselineAndLoaded,
  runPi,
} from "./harness.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";
const tool = (command) => ({ kind: "toolCalls", calls: [{ name: "bash", args: { command } }] });

function firstExisting(candidates) {
  for (const candidate of candidates.filter(Boolean)) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function linkProjectNodeModules(project, binPath) {
  const modulesDir = resolve(dirname(binPath), "..");
  symlinkSync(modulesDir, join(project.projectDir, "node_modules"), "dir");
}

test("F18 next-client-hook: isolated real Next.js build distinguishes real tool output from fixed replay", (t) => {
  assertPiBaseline();
  const realNext = firstExisting([process.env.PI_MODULATOR_REAL_NEXT, "/tmp/pi-mod-web-venv/node_modules/.bin/next"]);
  if (!realNext) {
    t.skip("real next executable unavailable; set PI_MODULATOR_REAL_NEXT to run this check");
    return;
  }
  const project = createProject();
  try {
    symlinkSync(realNext, join(project.binDir, "next"));
    linkProjectNodeModules(project, realNext);
    writeFileSync(join(project.projectDir, "package.json"), JSON.stringify({ name: "next-real-probe", version: "1.0.0", private: true }));
    mkdirSync(join(project.projectDir, "app"), { recursive: true });
    writeFileSync(
      join(project.projectDir, "app", "layout.js"),
      "export default function RootLayout({ children }) {\n  return <html><body>{children}</body></html>;\n}\n",
    );
    writeFileSync(
      join(project.projectDir, "app", "page.js"),
      'import { useState } from "react";\nexport default function Page() {\n  const [count] = useState(0);\n  return <div>{count}</div>;\n}\n',
    );
    const responses = [tool("next build"), { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }];
    const env = { NEXT_TELEMETRY_DISABLED: "1", CI: "1" };
    const baseline = runPi(project, { responses, env, product: false });
    rmSync(join(project.projectDir, ".next"), { recursive: true, force: true });
    const loaded = runPi(project, { responses, env, product: true });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 2);
    assert.equal(loaded.providerRequests.length, 2);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F18_HINT });
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.isError, true);
    assert.equal(probeResult.structuredContent?.exit_code, 1);
    assert.match(probeResult.structuredContent?.output ?? "", /You're importing a component that needs `useState`/);
    const loadedTurnEnd = loaded.probeRecords.find((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedTurnEnd.toolResultEntryIds[0]);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});

test("F19 expo-dependency-mismatch: isolated real Expo install --check distinguishes real tool output from fixed replay", (t) => {
  assertPiBaseline();
  const realExpo = firstExisting([process.env.PI_MODULATOR_REAL_EXPO, "/tmp/pi-mod-expo-venv/node_modules/.bin/expo"]);
  if (!realExpo) {
    t.skip("real expo CLI unavailable; set PI_MODULATOR_REAL_EXPO to run this check");
    return;
  }
  const project = createProject();
  try {
    symlinkSync(realExpo, join(project.binDir, "expo"));
    linkProjectNodeModules(project, realExpo);
    writeFileSync(
      join(project.projectDir, "package.json"),
      JSON.stringify(
        {
          name: "expo-real-probe",
          version: "1.0.0",
          private: true,
          dependencies: { expo: "52.0.0", "react-native": "0.80.0" },
        },
        null,
        2,
      ),
    );
    const responses = [tool("expo install --check"), { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }];
    const env = { EXPO_NO_TELEMETRY: "1", EXPO_OFFLINE: "1", CI: "1" };
    const { baseline, loaded } = runBaselineAndLoaded(project, { responses, env });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 2);
    assert.equal(loaded.providerRequests.length, 2);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    assert.deepEqual(edits[0].replacement.content.at(-1), { type: "text", text: F19_HINT });
    const probeResult = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(probeResult.isError, true);
    assert.equal(probeResult.structuredContent?.exit_code, 1);
    assert.match(probeResult.structuredContent?.output ?? "", /expected version:/);
    const loadedTurnEnd = loaded.probeRecords.find((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, loadedTurnEnd.toolResultEntryIds[0]);
    assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, true));
    assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
  } finally {
    project.cleanup();
  }
});
