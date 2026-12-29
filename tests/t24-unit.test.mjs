import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";

function splitLines(text) {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "" && normalized.endsWith("\n")) lines.pop();
  return lines;
}

function buildReadHistory(reads) {
  const contextEntries = [];
  const contextMessages = [];
  const priorHistory = [];
  reads.forEach((read, index) => {
    const entryId = `read-entry-${index}`;
    const callId = `read-call-${index}`;
    const content = [{ type: "text", text: read.text }];
    const args = { path: read.path, ...(read.args ?? {}) };
    contextEntries.push({
      sourceEntry: { id: entryId, message: { content: content.map((block) => ({ ...block })) } },
      messages: [{ role: "toolResult", toolCallId: callId, toolName: "read", isError: false, content }],
    });
    contextMessages.push({ role: "assistant", content: [{ type: "toolCall", id: callId, name: "read", arguments: args }] });
    contextMessages.push({ role: "toolResult", toolCallId: callId, toolName: "read", isError: false, content });
    priorHistory.push({
      entryId,
      toolCallId: callId,
      toolName: "read",
      isError: false,
      exitCode: null,
      facts: [],
      targetPath: read.targetPath ?? read.path,
    });
  });
  return { contextEntries, contextMessages, priorHistory };
}

function editTurn({ path, before, edits, reads = [], overrides = {} }) {
  const beforeLines = splitLines(before);
  let after = before.replace(/\r\n?/g, "\n");
  for (const edit of edits) {
    const index = after.indexOf(edit.oldText);
    assert.ok(index >= 0, `oldText not found in ${path}`);
    assert.equal(after.indexOf(edit.oldText, index + 1), -1, `oldText not unique in ${path}`);
    after = after.slice(0, index) + edit.newText + after.slice(index + edit.oldText.length);
  }
  const afterLines = splitLines(after);
  let prefix = 0;
  while (prefix < beforeLines.length && prefix < afterLines.length && beforeLines[prefix] === afterLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const oldCount = beforeLines.length - prefix - suffix;
  const newCount = afterLines.length - prefix - suffix;
  const contextBefore = Math.min(2, prefix);
  const contextAfter = Math.min(2, suffix);
  const oldStart = prefix - contextBefore + 1;
  const newStart = prefix - contextBefore + 1;
  const oldChanged = beforeLines.slice(prefix, prefix + oldCount);
  const newChanged = afterLines.slice(prefix, prefix + newCount);
  const oldHunkCount = contextBefore + oldCount + contextAfter;
  const newHunkCount = contextBefore + newCount + contextAfter;
  const patchLines = [`--- ${path}`, `+++ ${path}`, `@@ -${oldStart},${oldHunkCount} +${newStart},${newHunkCount} @@`];
  for (let index = 0; index < contextBefore; index += 1) {
    patchLines.push(` ${beforeLines[prefix - contextBefore + index]}`);
  }
  for (const line of oldChanged) patchLines.push(`-${line}`);
  for (const line of newChanged) patchLines.push(`+${line}`);
  for (let index = 0; index < contextAfter; index += 1) {
    patchLines.push(` ${beforeLines[prefix + oldCount + index]}`);
  }
  const diffLines = [];
  for (let index = 0; index < contextBefore; index += 1) {
    diffLines.push(`  ${oldStart + index} ${beforeLines[prefix - contextBefore + index]}`);
  }
  oldChanged.forEach((line, index) => diffLines.push(`- ${oldStart + contextBefore + index} ${line}`));
  newChanged.forEach((line, index) => diffLines.push(`+ ${newStart + contextBefore + index} ${line}`));
  for (let index = 0; index < contextAfter; index += 1) {
    diffLines.push(`  ${newStart + contextBefore + newCount + index} ${beforeLines[prefix + oldCount + index]}`);
  }
  const added = newChanged.map((text, index) => ({ line: newStart + contextBefore + index, text }));
  const removed = oldChanged.map((text, index) => ({ line: oldStart + contextBefore + index, text }));
  const firstChangedLine = Math.min(
    ...(added.length > 0 ? added.map((item) => item.line) : []),
    ...(removed.length > 0 ? removed.map((item) => item.line) : []),
  );
  const history = buildReadHistory(reads);
  return {
    targetEntryId: "target-edit",
    messageEntryId: "message-edit",
    toolCallId: "call-edit",
    toolName: "edit",
    input: { path, edits },
    inputKey: "{}",
    contentBlocks: [{ type: "text", text: `Successfully replaced ${edits.length} block(s) in ${path}.` }],
    details: { patch: patchLines.join("\n"), diff: diffLines.join("\n"), firstChangedLine },
    structured: undefined,
    isError: false,
    durationMs: 1,
    exitCode: undefined,
    bashOutput: undefined,
    timeoutSeconds: undefined,
    branch: [],
    cwd: "/tmp/project",
    ...history,
    ...overrides,
  };
}

function ruleIds(candidates) {
  return candidates.map((candidate) => candidate.ruleId);
}

function readOf(path, text, args = undefined) {
  return args === undefined ? { path, text } : { path, text, args };
}

test("T24 E43: wrapping an existing confirmed write in a new retry loop delivers one bounded hint", () => {
  const path = "src/retry.js";
  const before = [
    "export async function deliverOrder(db, order) {",
    "  await db.insert(order);",
    "}",
    "",
  ].join("\n");
  const afterCall = [
    "export async function deliverOrder(db, order) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      await db.insert(order);",
    "      return;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  const turn = editTurn({
    path,
    before,
    edits: [{ oldText: before, newText: afterCall }],
    reads: [readOf(path, before)],
  });
  const candidates = evaluateRules(turn);
  assert.deepEqual(ruleIds(candidates), ["E43"]);
  const [candidate] = candidates;
  assert.equal(candidate.upstreamId, "retry-idempotency-guard");
  assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
  assert.match(candidate.hint, /src\/retry\.js/);
  assert.match(candidate.hint, /deliverOrder/);
  assert.match(candidate.hint, /db\.insert/);
  assert.equal(candidate.hint.includes("await db.insert"), false);
});

test("T24 E43 adjacent silence: seen dedupe key or guard suppresses retry side-effect hints", () => {
  const path = "src/retry-order.js";
  const before = [
    "export async function deliverOrder(db, order, seen) {",
    "  await db.insert(order);",
    "}",
    "",
  ].join("\n");
  const afterKeyed = [
    "export async function deliverOrder(db, order, seen) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      await db.insert(order, { idempotencyKey: order.id });",
    "      return;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  const keyedTurn = editTurn({
    path,
    before,
    edits: [{ oldText: before, newText: afterKeyed }],
    reads: [readOf(path, before)],
  });
  assert.deepEqual(ruleIds(evaluateRules(keyedTurn)), []);

  const afterGuarded = [
    "export async function deliverOrder(db, order, seen) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      if (seen.has(order.id)) return;",
    "      seen.add(order.id);",
    "      await db.insert(order);",
    "      return;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  const guardedTurn = editTurn({
    path,
    before,
    edits: [{ oldText: before, newText: afterGuarded }],
    reads: [readOf(path, before)],
  });
  assert.deepEqual(ruleIds(evaluateRules(guardedTurn)), []);
});

test("T24 E43 adjacent silence: non-retry edits, read-only calls, pre-existing retry paths and local collections stay silent", () => {
  const path = "src/retry-plain.js";
  const before = [
    "export async function run(db) {",
    "  await db.find(1);",
    "}",
    "",
  ].join("\n");
  const nonRetry = [
    "export async function run(db) {",
    "  await db.insert({ id: 1 });",
    "  await db.find(1);",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(editTurn({ path, before, edits: [{ oldText: before, newText: nonRetry }], reads: [readOf(path, before)] })),
    ),
    [],
  );

  const readOnlyAfter = [
    "export async function run(db) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      await db.find(1);",
    "      return;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(editTurn({ path, before, edits: [{ oldText: before, newText: readOnlyAfter }], reads: [readOf(path, before)] })),
    ),
    [],
  );

  const retryBefore = [
    "export async function run(db) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      await db.insert({ id: 1 });",
    "      return;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  const retryAfter = retryBefore.replace("      await db.insert({ id: 1 });", "      const note = 'attempt';\n      await db.insert({ id: 1 });");
  assert.deepEqual(
    ruleIds(
      evaluateRules(editTurn({ path, before: retryBefore, edits: [{ oldText: "      await db.insert({ id: 1 });", newText: "      const note = 'attempt';\n      await db.insert({ id: 1 });" }], reads: [readOf(path, retryBefore)] })),
    ),
    [],
  );

  const localBefore = [
    "export async function run(readRow) {",
    "  return readRow();",
    "}",
    "",
  ].join("\n");
  const localAfter = [
    "export async function run(readRow) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      const rows = [];",
    "      rows.push(await readRow());",
    "      return rows;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(editTurn({ path, before: localBefore, edits: [{ oldText: localBefore, newText: localAfter }], reads: [readOf(path, localBefore)] })),
    ),
    [],
  );

  const exampleAfter = [
    "export async function run() {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      // db.insert(order)",
    "      const sample = 'db.insert(order)';",
    "      return sample;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(editTurn({ path, before: localBefore, edits: [{ oldText: localBefore, newText: exampleAfter }], reads: [readOf(path, localBefore)] })),
    ),
    [],
  );
});

test("T24 E43 helper and imported relationship: visible side-effecting helper hits, invisible or deduped helper stays silent", () => {
  const path = "src/deliver.js";
  const before = [
    "import { saveOrder } from './store.js';",
    "export async function deliverOrder(db, order) {",
    "  await saveOrder(db, order);",
    "}",
    "",
  ].join("\n");
  const retryAfter = [
    "import { saveOrder } from './store.js';",
    "export async function deliverOrder(db, order) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      await saveOrder(db, order);",
    "      return;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  const store = "export async function saveOrder(db, order) {\n  await db.insert(order);\n}\n";
  const hitTurn = editTurn({
    path,
    before,
    edits: [{ oldText: before, newText: retryAfter }],
    reads: [readOf(path, before), readOf("src/store.js", store)],
  });
  const hit = evaluateRules(hitTurn);
  assert.deepEqual(ruleIds(hit), ["E43"]);
  assert.match(hit[0].hint, /saveOrder/);
  assert.equal(hit[0].hint.includes("db.insert"), false);

  const invisibleTurn = editTurn({
    path,
    before,
    edits: [{ oldText: before, newText: retryAfter }],
    reads: [readOf(path, before)],
  });
  assert.deepEqual(ruleIds(evaluateRules(invisibleTurn)), []);

  const keyedStore = "export async function saveOrder(db, order, idempotencyKey) {\n  await db.insert(order, idempotencyKey);\n}\n";
  const omittedKeyTurn = editTurn({
    path,
    before,
    edits: [{ oldText: before, newText: retryAfter }],
    reads: [readOf(path, before), readOf("src/store.js", keyedStore)],
  });
  assert.deepEqual(ruleIds(evaluateRules(omittedKeyTurn)), ["E43"]);

  const retryWithKey = retryAfter.replace("await saveOrder(db, order);", "await saveOrder(db, order, order.id);");
  const keyedTurn = editTurn({
    path,
    before,
    edits: [{ oldText: before, newText: retryWithKey }],
    reads: [readOf(path, before), readOf("src/store.js", keyedStore)],
  });
  assert.deepEqual(ruleIds(evaluateRules(keyedTurn)), []);

  const guardedStore = "export async function saveOrder(db, order) {\n  if (processed.has(order.id)) return;\n  await db.insert(order);\n}\n";
  const guardedTurn = editTurn({
    path,
    before,
    edits: [{ oldText: before, newText: retryAfter }],
    reads: [readOf(path, before), readOf("src/store.js", guardedStore)],
  });
  assert.deepEqual(ruleIds(evaluateRules(guardedTurn)), []);

  const withRetryBefore = [
    "export async function deliverOrder(db, order) {",
    "  await db.insert(order);",
    "}",
    "",
  ].join("\n");
  const withRetryAfter = [
    "export async function deliverOrder(db, order) {",
    "  await withRetry(async () => {",
    "    await db.insert(order);",
    "  });",
    "}",
    "",
  ].join("\n");
  const withRetryTurn = editTurn({
    path: "src/retry-helper.js",
    before: withRetryBefore,
    edits: [{ oldText: withRetryBefore, newText: withRetryAfter }],
    reads: [readOf("src/retry-helper.js", withRetryBefore)],
  });
  assert.deepEqual(ruleIds(evaluateRules(withRetryTurn)), ["E43"]);
});

test("T24 E43 evidence invalid: missing, partial or mismatched reads, write turns, test and sensitive paths stay silent", () => {
  const path = "src/retry-evidence.js";
  const before = [
    "export async function deliverOrder(db, order) {",
    "  await db.insert(order);",
    "}",
    "",
  ].join("\n");
  const after = [
    "export async function deliverOrder(db, order) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      await db.insert(order);",
    "      return;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  const edits = [{ oldText: before, newText: after }];

  assert.deepEqual(
    ruleIds(evaluateRules(editTurn({ path, before, edits, reads: [] }))),
    [],
  );
  const partialRead = readOf(path, before.split("\n").slice(1).join("\n"), { offset: 2 });
  assert.deepEqual(
    ruleIds(evaluateRules(editTurn({ path, before, edits, reads: [partialRead] }))),
    [],
  );
  const mismatchTurn = editTurn({
    path,
    before,
    edits,
    reads: [readOf(path, before)],
    overrides: { details: { patch: `--- ${path}\n+++ ${path}\n@@ -1,3 +1,3 @@\n-x\n+y\n`, diff: "- 1 x\n+ 1 y", firstChangedLine: 1 } },
  });
  assert.deepEqual(ruleIds(evaluateRules(mismatchTurn)), []);

  const writeTurn = editTurn({
    path,
    before,
    edits,
    reads: [readOf(path, before)],
    overrides: { toolName: "write", input: { path, content: after }, contentBlocks: [{ type: "text", text: `Successfully wrote to ${path}` }] },
  });
  assert.deepEqual(ruleIds(evaluateRules(writeTurn)), []);

  assert.deepEqual(
    ruleIds(evaluateRules(editTurn({ path: "tests/retry.js", before, edits, reads: [readOf("tests/retry.js", before)] }))),
    [],
  );
  assert.deepEqual(
    ruleIds(evaluateRules(editTurn({ path: "src/token.js", before, edits, reads: [readOf("src/token.js", before)] }))),
    [],
  );

  const longPath = `src/${"a".repeat(120)}/retry.js`;
  const longTarget = `db.${"b".repeat(70)}`;
  const longAfter = after.replaceAll("db.insert", longTarget);
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({ path: longPath, before, edits: [{ oldText: before, newText: longAfter }], reads: [readOf(longPath, before)] }),
      ),
    ),
    [],
  );
});

test("T24 E44: a new early return or throw before a paired release delivers one bounded hint", () => {
  const path = "src/lock.js";
  const before = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  await run();",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  const afterReturn = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  if (!run) return;",
    "  await run();",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  const returnTurn = editTurn({
    path,
    before,
    edits: [{ oldText: "  await lock.acquire();\n  await run();", newText: "  await lock.acquire();\n  if (!run) return;\n  await run();" }],
    reads: [readOf(path, before)],
  });
  const returnCandidates = evaluateRules(returnTurn);
  assert.deepEqual(ruleIds(returnCandidates), ["E44"]);
  const [candidate] = returnCandidates;
  assert.equal(candidate.upstreamId, "acquire-release-guard");
  assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
  assert.match(candidate.hint, /src\/lock\.js/);
  assert.match(candidate.hint, /withLock/);
  assert.match(candidate.hint, /lock\.acquire/);
  assert.match(candidate.hint, /lock\.release/);
  assert.equal(candidate.hint.includes("await lock.release"), false);

  const afterThrow = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  if (!run) throw new Error('missing run');",
    "  await run();",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  const throwTurn = editTurn({
    path,
    before,
    edits: [
      {
        oldText: "  await lock.acquire();\n  await run();",
        newText: "  await lock.acquire();\n  if (!run) throw new Error('missing run');\n  await run();",
      },
    ],
    reads: [readOf(path, before)],
  });
  assert.deepEqual(ruleIds(evaluateRules(throwTurn)), ["E44"]);
});

test("T24 E44 adjacent silence: protected exits, ownership transfer, different resources and existing exits stay silent", () => {
  const path = "src/lock-silent.js";
  const before = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  await run();",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");

  const protectedAfter = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  try {",
    "    if (!run) return;",
    "    await run();",
    "  } finally {",
    "    await lock.release();",
    "  }",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path,
          before,
          edits: [{ oldText: before, newText: protectedAfter }],
          reads: [readOf(path, before)],
        }),
      ),
    ),
    [],
  );

  const releasedBeforeReturn = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  if (!run) {",
    "    await lock.release();",
    "    return;",
    "  }",
    "  await run();",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path,
          before,
          edits: [{ oldText: before, newText: releasedBeforeReturn }],
          reads: [readOf(path, before)],
        }),
      ),
    ),
    [],
  );

  const ownershipAfter = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  if (!run) return lock;",
    "  await run();",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path,
          before,
          edits: [{ oldText: before, newText: ownershipAfter }],
          reads: [readOf(path, before)],
        }),
      ),
    ),
    [],
  );

  const differentResource = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  if (!run) return;",
    "  await run();",
    "  await other.release();",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path,
          before,
          edits: [{ oldText: before, newText: differentResource }],
          reads: [readOf(path, before)],
        }),
      ),
    ),
    [],
  );

  const existingExitBefore = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  if (!run) return;",
    "  await run();",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  const existingExitAfter = existingExitBefore.replace("  await run();", "  await run(run);");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path,
          before: existingExitBefore,
          edits: [{ oldText: "  await run();", newText: "  await run(run);" }],
          reads: [readOf(path, existingExitBefore)],
        }),
      ),
    ),
    [],
  );
  assert.equal(existingExitAfter.includes("await run(run);"), true);

  const handleBefore = [
    "export async function openAndRun(openHandle, closeHandle, path, run) {",
    "  const handle = await openHandle(path);",
    "  await run(handle);",
    "  await closeHandle(handle);",
    "}",
    "",
  ].join("\n");
  const handleAfter = [
    "export async function openAndRun(openHandle, closeHandle, path, run) {",
    "  const handle = await openHandle(path);",
    "  if (!run) return handle;",
    "  await run(handle);",
    "  await closeHandle(handle);",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "src/handle.js",
          before: handleBefore,
          edits: [{ oldText: "  const handle = await openHandle(path);\n  await run(handle);", newText: "  const handle = await openHandle(path);\n  if (!run) return handle;\n  await run(handle);" }],
          reads: [readOf("src/handle.js", handleBefore)],
        }),
      ),
    ),
    [],
  );
});

test("T24 E44 evidence invalid: missing or mismatched reads, write turns, test and sensitive paths stay silent", () => {
  const path = "src/lock-evidence.js";
  const before = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  await run();",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  const after = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  if (!run) return;",
    "  await run();",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  const edits = [{ oldText: before, newText: after }];

  assert.deepEqual(ruleIds(evaluateRules(editTurn({ path, before, edits, reads: [] }))), []);
  assert.deepEqual(
    ruleIds(evaluateRules(editTurn({ path, before, edits, reads: [readOf(path, before, { offset: 3 })] }))),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path,
          before,
          edits,
          reads: [readOf(path, before)],
          overrides: { details: { patch: `--- ${path}\n+++ ${path}\n@@ -1,3 +1,3 @@\n-x\n+y\n`, diff: "- 1 x\n+ 1 y", firstChangedLine: 1 } },
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path,
          before,
          edits,
          reads: [readOf(path, before)],
          overrides: { toolName: "write", input: { path, content: after }, contentBlocks: [{ type: "text", text: `Successfully wrote to ${path}` }] },
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(ruleIds(evaluateRules(editTurn({ path: "tests/lock.js", before, edits, reads: [readOf("tests/lock.js", before)] }))), []);
  assert.deepEqual(ruleIds(evaluateRules(editTurn({ path: "src/credentials.js", before, edits, reads: [readOf("src/credentials.js", before)] }))), []);
});

test("T24 E43/E44 boundaries: typed fresh locals, HTTP write methods, transaction pairs, catch-protected throws and nested functions", () => {
  const retryPath = "src/retry-extra.js";
  const typedBefore = [
    "export async function collectRows(readRow: () => Promise<unknown>) {",
    "  return readRow();",
    "}",
    "",
  ].join("\n");
  const typedAfter = [
    "export async function collectRows(readRow: () => Promise<unknown>) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      const rows: unknown[] = [];",
    "      rows.push(await readRow());",
    "      return rows;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: retryPath,
          before: typedBefore,
          edits: [{ oldText: typedBefore, newText: typedAfter }],
          reads: [readOf(retryPath, typedBefore)],
        }),
      ),
    ),
    [],
  );

  const fetchBefore = "export async function charge(url) {\n  await fetch(url);\n}\n";
  const fetchGetAfter = [
    "export async function charge(url) {",
    "  for (let attempt = 0; attempt < 3; attempt += 1) {",
    "    try {",
    "      await fetch(url);",
    "      return;",
    "    } catch (error) {",
    "      if (attempt === 2) throw error;",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: retryPath,
          before: fetchBefore,
          edits: [{ oldText: fetchBefore, newText: fetchGetAfter }],
          reads: [readOf(retryPath, fetchBefore)],
        }),
      ),
    ),
    [],
  );
  const fetchPostAfter = fetchGetAfter.replace("await fetch(url);", "await fetch(url, { method: 'POST' });");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: retryPath,
          before: fetchBefore,
          edits: [{ oldText: fetchBefore, newText: fetchPostAfter }],
          reads: [readOf(retryPath, fetchBefore)],
        }),
      ),
    ),
    ["E43"],
  );

  const txPath = "src/tx.js";
  const txBefore = [
    "export async function runTx(tx, work) {",
    "  tx.begin();",
    "  await work();",
    "  tx.commit();",
    "}",
    "",
  ].join("\n");
  const txAfter = [
    "export async function runTx(tx, work) {",
    "  tx.begin();",
    "  if (!work) return;",
    "  await work();",
    "  tx.commit();",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: txPath,
          before: txBefore,
          edits: [{ oldText: "  tx.begin();\n  await work();", newText: "  tx.begin();\n  if (!work) return;\n  await work();" }],
          reads: [readOf(txPath, txBefore)],
        }),
      ),
    ),
    ["E44"],
  );

  const catchBefore = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  try {",
    "    await run();",
    "  } catch (error) {",
    "    await lock.release();",
    "    throw error;",
    "  }",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  const catchAfter = [
    "export async function withLock(lock, run) {",
    "  await lock.acquire();",
    "  try {",
    "    if (!run) throw new Error('missing');",
    "    await run();",
    "  } catch (error) {",
    "    await lock.release();",
    "    throw error;",
    "  }",
    "  await lock.release();",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: txPath,
          before: catchBefore,
          edits: [{ oldText: "  try {\n    await run();", newText: "  try {\n    if (!run) throw new Error('missing');\n    await run();" }],
          reads: [readOf(txPath, catchBefore)],
        }),
      ),
    ),
    [],
  );

  const typedHandleBefore = [
    "export async function openTyped(openHandle: (p: string) => Promise<Handle>, closeHandle: (h: Handle) => Promise<void>, path: string, run: (h: Handle) => Promise<void>) {",
    "  const handle: Handle = await openHandle(path);",
    "  await run(handle);",
    "  await closeHandle(handle);",
    "}",
    "",
  ].join("\n");
  const typedHandleAfter = [
    "export async function openTyped(openHandle: (p: string) => Promise<Handle>, closeHandle: (h: Handle) => Promise<void>, path: string, run: (h: Handle) => Promise<void>) {",
    "  const handle: Handle = await openHandle(path);",
    "  if (!run) return;",
    "  await run(handle);",
    "  await closeHandle(handle);",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "src/typed-handle.ts",
          before: typedHandleBefore,
          edits: [
            {
              oldText: "  const handle: Handle = await openHandle(path);\n  await run(handle);",
              newText: "  const handle: Handle = await openHandle(path);\n  if (!run) return;\n  await run(handle);",
            },
          ],
          reads: [readOf("src/typed-handle.ts", typedHandleBefore)],
        }),
      ),
    ),
    ["E44"],
  );

  const nestedBefore = [
    "export function outer(lock, run) {",
    "  function inner() {",
    "    lock.acquire();",
    "    lock.release();",
    "  }",
    "  return inner;",
    "}",
    "",
  ].join("\n");
  const nestedAfter = [
    "export function outer(lock, run) {",
    "  function inner() {",
    "    lock.acquire();",
    "    lock.release();",
    "  }",
    "  if (!run) return;",
    "  return inner;",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: txPath,
          before: nestedBefore,
          edits: [{ oldText: "  return inner;", newText: "  if (!run) return;\n  return inner;" }],
          reads: [readOf(txPath, nestedBefore)],
        }),
      ),
    ),
    [],
  );
});
