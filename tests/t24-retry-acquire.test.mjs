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
import { QUESTION, resetProjectRepo, runPairedWithReset, SENTINEL, writeProjectFile } from "./t11-helpers.mjs";

function prepareFiles(files) {
  return (project) => {
    for (const [path, content] of Object.entries(files)) {
      writeProjectFile(project, project.projectDir, path, content);
    }
  };
}

const RETRY_BEFORE = [
  "export async function deliverOrder(db, order) {",
  "  await db.insert(order);",
  "}",
  "",
].join("\n");

const RETRY_AFTER = [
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

const RETRY_EDIT_OLD = "  await db.insert(order);";
const RETRY_EDIT_NEW = [
  "  for (let attempt = 0; attempt < 3; attempt += 1) {",
  "    try {",
  "      await db.insert(order);",
  "      return;",
  "    } catch (error) {",
  "      if (attempt === 2) throw error;",
  "    }",
  "  }",
].join("\n");

function readEditResponses(path, oldText, newText, extraResponses = []) {
  return [
    { kind: "toolCalls", calls: [{ name: "read", args: { path } }] },
    { kind: "toolCalls", calls: [{ name: "edit", args: { path, edits: [{ oldText, newText }] } }] },
    ...extraResponses,
  ];
}

test("E43 retry-idempotency-guard: a real Pi edit adding a retry loop around an existing write delivers one bounded hint", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      ...readEditResponses("src/retry.js", RETRY_EDIT_OLD, RETRY_EDIT_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, prepareFiles({ "src/retry.js": RETRY_BEFORE }), {
      responses,
    });
    const expected =
      `${SOURCE_LABEL} 本次编辑在 src/retry.js 的 deliverOrder 函数新增重试路径，含对 db.insert 的写入/副作用调用；重试可能重复执行，请核对幂等或去重。`;
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.ok(edits[0].replacement.content[0].text.startsWith("Successfully replaced 1 block(s)"));
    assert.ok(edits[0].replacement.content[1].text.startsWith(SOURCE_LABEL));
    assert.equal(edits[0].replacement.content[1].text.includes("await db.insert"), false);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[1].toolResultEntryIds[0]);
    assert.equal(turnEnds[1].toolResults[0].toolName, "edit");
    assert.equal(turnEnds[1].toolResults[0].isError, false);
    assert.equal(edits[0].replacement.content[1].text, expected);
  } finally {
    project.cleanup();
  }
});

test("E43 retry-idempotency-guard: adjacent silent retry cases and edit-without-read evidence stay silent with workflow parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const dedupBefore = [
      "export async function deliverOrder(db, order) {",
      "  await db.insert(order);",
      "}",
      "",
    ].join("\n");
    const dedupNew = [
      "  for (let attempt = 0; attempt < 3; attempt += 1) {",
      "    try {",
      "      await db.insert(order, { idempotencyKey: order.id });",
      "      return;",
      "    } catch (error) {",
      "      if (attempt === 2) throw error;",
      "    }",
      "  }",
    ].join("\n");
    const readOnlyBefore = [
      "export async function findOrder(db, id) {",
      "  await db.find(id);",
      "}",
      "",
    ].join("\n");
    const readOnlyNew = [
      "  for (let attempt = 0; attempt < 3; attempt += 1) {",
      "    try {",
      "      await db.find(id);",
      "      return;",
      "    } catch (error) {",
      "      if (attempt === 2) throw error;",
      "    }",
      "  }",
    ].join("\n");
    const noReadBefore = [
      "export async function plainWrite(db, order) {",
      "  await db.insert(order);",
      "}",
      "",
    ].join("\n");
    const noReadNew = [
      "  for (let attempt = 0; attempt < 3; attempt += 1) {",
      "    try {",
      "      await db.insert(order);",
      "      return;",
      "    } catch (error) {",
      "      if (attempt === 2) throw error;",
      "    }",
      "  }",
    ].join("\n");
    const responses = [
      ...readEditResponses("src/dedup.js", "  await db.insert(order);", dedupNew),
      ...readEditResponses("src/readonly.js", "  await db.find(id);", readOnlyNew),
      { kind: "toolCalls", calls: [{ name: "edit", args: { path: "src/noread.js", edits: [{ oldText: "  await db.insert(order);", newText: noReadNew }] } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(
      project,
      prepareFiles({
        "src/dedup.js": dedupBefore,
        "src/readonly.js": readOnlyBefore,
        "src/noread.js": noReadBefore,
      }),
      { responses },
    );
    assertSilentRun(baseline, loaded);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 0);
    const results = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(results.length, 5);
    assert.equal(results.every((record) => record.isError === false), true);
    assert.equal(results.filter((record) => record.toolName === "edit").length, 3);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
  } finally {
    project.cleanup();
  }
});

const LOCK_BEFORE = [
  "export async function withLock(lock, run) {",
  "  await lock.acquire();",
  "  await run();",
  "  await lock.release();",
  "}",
  "",
].join("\n");

test("E44 acquire-release-guard: a real Pi edit adding an early return before a paired release delivers one bounded hint", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      {
        kind: "toolCalls",
        calls: [{ name: "read", args: { path: "src/lock.js" } }],
      },
      {
        kind: "toolCalls",
        calls: [
          {
            name: "edit",
            args: {
              path: "src/lock.js",
              edits: [
                {
                  oldText: "  await lock.acquire();\n  await run();",
                  newText: "  await lock.acquire();\n  if (!run) return;\n  await run();",
                },
              ],
            },
          },
        ],
      },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, prepareFiles({ "src/lock.js": LOCK_BEFORE }), {
      responses,
    });
    const expected =
      `${SOURCE_LABEL} 本次编辑在 src/lock.js 的 withLock 函数新增退出路径，可能绕过 lock.release 对 lock.acquire 的配对释放；请核对所有退出路径都释放该资源。`;
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.ok(edits[0].replacement.content[0].text.startsWith("Successfully replaced 1 block(s)"));
    assert.ok(edits[0].replacement.content[1].text.startsWith(SOURCE_LABEL));
    assert.equal(edits[0].replacement.content[1].text.includes("await lock.release"), false);
    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 1);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[1].toolResultEntryIds[0]);
    assert.equal(turnEnds[1].toolResults[0].toolName, "edit");
    assert.equal(turnEnds[1].toolResults[0].isError, false);
    assert.equal(edits[0].replacement.content[1].text, expected);
  } finally {
    project.cleanup();
  }
});

test("E44 acquire-release-guard: protected exits, ownership transfer and edit-without-read evidence stay silent with workflow parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const protectedNew = [
      "  await lock.acquire();",
      "  try {",
      "    if (!run) return;",
      "    await run();",
      "  } finally {",
      "    await lock.release();",
      "  }",
    ].join("\n");
    const transferNew = [
      "  await lock.acquire();",
      "  if (!run) return lock;",
      "  await run();",
    ].join("\n");
    const responses = [
      {
        kind: "toolCalls",
        calls: [{ name: "read", args: { path: "src/protected.js" } }],
      },
      {
        kind: "toolCalls",
        calls: [
          {
            name: "edit",
            args: {
              path: "src/protected.js",
              edits: [
                {
                  oldText: "  await lock.acquire();\n  await run();\n  await lock.release();",
                  newText: protectedNew,
                },
              ],
            },
          },
        ],
      },
      {
        kind: "toolCalls",
        calls: [{ name: "read", args: { path: "src/transfer.js" } }],
      },
      {
        kind: "toolCalls",
        calls: [
          {
            name: "edit",
            args: {
              path: "src/transfer.js",
              edits: [
                {
                  oldText: "  await lock.acquire();\n  await run();",
                  newText: transferNew,
                },
              ],
            },
          },
        ],
      },
      {
        kind: "toolCalls",
        calls: [
          {
            name: "edit",
            args: {
              path: "src/noread-lock.js",
              edits: [
                {
                  oldText: "  await lock.acquire();\n  await run();",
                  newText: "  await lock.acquire();\n  if (!run) return;\n  await run();",
                },
              ],
            },
          },
        ],
      },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(
      project,
      prepareFiles({
        "src/protected.js": LOCK_BEFORE,
        "src/transfer.js": LOCK_BEFORE,
        "src/noread-lock.js": LOCK_BEFORE,
      }),
      { responses },
    );
    assertSilentRun(baseline, loaded);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 0);
    const results = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(results.length, 5);
    assert.equal(results.every((record) => record.isError === false), true);
    assert.equal(results.filter((record) => record.toolName === "edit").length, 3);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
  } finally {
    project.cleanup();
  }
});
