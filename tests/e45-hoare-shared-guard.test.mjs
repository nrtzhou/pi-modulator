import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  SOURCE_LABEL,
} from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import {
  editCall,
  QUESTION,
  readCall,
  runFrameworkPair,
  SENTINEL,
  writeCall,
  writeFiles,
} from "./e13-e17-helpers.mjs";
import { E45_RULE_ID, E45_UPSTREAM_ID } from "../src/rules/hoare-shared-guard.ts";

const DEFAULTS_PATH = "src/config/defaults.mjs";
const POLICY_PATH = "src/services/policy.mjs";

const DEFAULTS_FILE = `export const DEFAULT_POLICY = {
  mode: 'strict',
  tags: ['core'],
};
export const SESSION_CACHE = new Map();
`;

const POLICY_BEFORE = `import { DEFAULT_POLICY } from '../config/defaults.mjs';

export function applyTenantPolicy(tag) {
  const cfg = { ...DEFAULT_POLICY };
  return cfg;
}
`;

const POLICY_OLD = "  return cfg;\n";
const POLICY_NEW = "  cfg.tags.push(tag);\n  return cfg;\n";

const POLICY_AFTER = POLICY_BEFORE.replace(POLICY_OLD, POLICY_NEW);
const E45_HINT = `${SOURCE_LABEL} 本次编辑在 ${POLICY_PATH} 通过别名或浅拷贝原地修改共享默认对象 DEFAULT_POLICY.tags 的嵌套值；请改用独立深拷贝。`;

test("E45 hoare-shared-guard real Pi 1.12.0: a shallow copy nested mutation delivers one bounded hint with workflow parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () => writeFiles(project, { [DEFAULTS_PATH]: DEFAULTS_FILE, [POLICY_PATH]: POLICY_BEFORE });
    const responses = [
      readCall(DEFAULTS_PATH),
      readCall(POLICY_PATH),
      editCall(POLICY_PATH, POLICY_OLD, POLICY_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const expected = E45_HINT;
    assert.equal(E45_RULE_ID, "E45");
    assert.equal(E45_UPSTREAM_ID, "hoare-shared-guard");
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
    assert.match(expected, /^\[pi-modulator · 观察，非工具原文\]/);
    assert.equal(expected.includes("core"), false);
    assert.equal(expected.includes("mode"), false);
    assert.equal(expected.includes("push"), false);
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.providerRequests.length, 4);
    assert.equal(baseline.providerRequests.length, 4);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.equal(edits[0].replacement.content[0].text, `Successfully replaced 1 block(s) in ${POLICY_PATH}.`);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[2].toolResultEntryIds[0]);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults[2].toolName, "edit");
    assert.equal(toolResults[2].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(baseline, 3).length, 0);
  } finally {
    project.cleanup();
  }
});

test("E45 hoare-shared-guard real Pi 1.12.0: independent copies, shared caches, local factories and dispatch lookups stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const copyBefore = `import { DEFAULT_POLICY } from '../config/defaults.mjs';
export function apply(tag) {
  return tag;
}
`;
    const explicitBefore = `import { DEFAULT_POLICY } from '../config/defaults.mjs';
export function apply(tag) {
  return tag;
}
`;
    const cacheBefore = `import { SESSION_CACHE } from '../config/defaults.mjs';
export function saveSession(id, value) {
  return value;
}
`;
    const statePath = "src/config/state.mjs";
    const stateFile = `export function openState(directory) {
  const merged = { directory, sources: {} };
  return { state: merged };
}
`;
    const localBefore = `import { openState } from '../config/state.mjs';
export function recordCursor(dir, cursor) {
  const ctx = openState(dir);
  return ctx;
}
`;
    const adaptersPath = "src/config/adapters.mjs";
    const adaptersFile = `const KINDS = {
  alpha: (v) => ({ record: { value: v } }),
};
const DEFAULT_DRAFT = { tags: ['base'] };
export function adapt(kind, value) {
  const fn = KINDS[kind];
  return fn(value);
}
export function createDraft() {
  return { ...DEFAULT_DRAFT };
}
`;
    const dispatchBefore = `import { adapt } from '../config/adapters.mjs';
export function run(kind, value) {
  const out = adapt(kind, value);
  return out;
}
`;
    const prepare = () =>
      writeFiles(project, {
        [DEFAULTS_PATH]: DEFAULTS_FILE,
        [statePath]: stateFile,
        [adaptersPath]: adaptersFile,
        "src/services/copy.mjs": copyBefore,
        "src/services/explicit.mjs": explicitBefore,
        "src/services/cache.mjs": cacheBefore,
        "src/services/collector.mjs": localBefore,
        "src/services/run.mjs": dispatchBefore,
      });
    const responses = [
      readCall(DEFAULTS_PATH),
      readCall(statePath),
      readCall(adaptersPath),
      readCall("src/services/copy.mjs"),
      editCall("src/services/copy.mjs", "  return tag;", "  const cfg = structuredClone(DEFAULT_POLICY);\n  cfg.tags.push(tag);\n  return cfg;"),
      readCall("src/services/explicit.mjs"),
      editCall(
        "src/services/explicit.mjs",
        "  return tag;",
        "  const cfg = { ...DEFAULT_POLICY, tags: [...DEFAULT_POLICY.tags] };\n  cfg.tags.push(tag);\n  return cfg;",
      ),
      readCall("src/services/cache.mjs"),
      editCall("src/services/cache.mjs", "  return value;", "  SESSION_CACHE.set(id, value);\n  return value;"),
      readCall("src/services/collector.mjs"),
      editCall("src/services/collector.mjs", "  return ctx;", "  ctx.state.sources[cursor.key] = cursor;\n  return ctx;"),
      readCall("src/services/run.mjs"),
      editCall("src/services/run.mjs", "  return out;", "  out.record.transition_id = 't1';\n  return out;"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, 14);
    const results = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(results.length, 13);
    for (const result of results) assert.equal(result.isError, false);
    assert.equal(results.filter((result) => result.toolName === "edit").length, 5);
  } finally {
    project.cleanup();
  }
});

test("E45 hoare-shared-guard real Pi 1.12.0: missing reads, redaction, untrusted projects, unknown bash writes and whole-file writes stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const stalePath = "src/services/stale.mjs";
    const wholePath = "src/services/whole.mjs";
    const unreadPath = "src/services/unread.mjs";
    const prepare = () =>
      writeFiles(project, {
        [DEFAULTS_PATH]: DEFAULTS_FILE,
        [POLICY_PATH]: POLICY_BEFORE,
        [unreadPath]: POLICY_BEFORE,
        [stalePath]: POLICY_BEFORE,
        [wholePath]: POLICY_BEFORE,
      });
    const hitResponses = [
      readCall(DEFAULTS_PATH),
      readCall(POLICY_PATH),
      editCall(POLICY_PATH, POLICY_OLD, POLICY_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];

    const combined = runFrameworkPair(project, prepare, {
      responses: [
        readCall(POLICY_PATH),
        editCall(POLICY_PATH, POLICY_OLD, POLICY_NEW),
        readCall(DEFAULTS_PATH),
        editCall(unreadPath, POLICY_OLD, POLICY_NEW),
        readCall(stalePath),
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'note\\n' > other.txt" } }] },
        editCall(stalePath, POLICY_OLD, POLICY_NEW),
        readCall(wholePath),
        writeCall(wholePath, POLICY_AFTER),
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertSilentRun(combined.baseline, combined.loaded);
    assert.equal(combined.loaded.providerRequests.length, 10);
    const combinedResults = combined.loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(combinedResults.length, 9);
    assert.equal(combinedResults[1].toolName, "edit");
    assert.equal(combinedResults[1].isError, false);
    assert.equal(combinedResults[3].toolName, "edit");
    assert.equal(combinedResults[3].isError, false);
    assert.equal(combinedResults[6].toolName, "edit");
    assert.equal(combinedResults[6].isError, false);
    assert.equal(combinedResults[8].toolName, "write");
    assert.equal(combinedResults[8].isError, false);

    const untrusted = runFrameworkPair(project, prepare, { responses: hitResponses, untrusted: true });
    assertSilentRun(untrusted.baseline, untrusted.loaded);

    const redacted = runFrameworkPair(project, prepare, {
      responses: hitResponses,
      interfere: { redactDetails: true },
    });
    assertSilentRun(redacted.baseline, redacted.loaded);
  } finally {
    project.cleanup();
  }
});
