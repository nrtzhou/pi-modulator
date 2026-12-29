import assert from "node:assert/strict";
import test from "node:test";
import { collectValidReadHistory } from "../src/history-projection.ts";
import { normalizeSafeRelativePath } from "../src/path-safety.ts";
import { parseDirectSearchCommand } from "../src/search-command.ts";

test("T03 path safety accepts conservative relative paths and rejects unsafe, hidden, sensitive or long paths", () => {
  assert.equal(normalizeSafeRelativePath("src/pay.ts"), "src/pay.ts");
  assert.equal(normalizeSafeRelativePath("./src/pay.ts"), "src/pay.ts");
  assert.equal(normalizeSafeRelativePath("@scope/pkg/file_name-1.test.ts"), "@scope/pkg/file_name-1.test.ts");
  for (const value of [
    "",
    null,
    42,
    "/etc/passwd",
    "src/../pay.ts",
    "../pay.ts",
    "src//pay.ts",
    "src/./pay.ts",
    "src/.env",
    ".pay.ts",
    "src/.hidden/pay.ts",
    "src/secrets/pay.ts",
    "src/credentials.json",
    "src/bad name.ts",
    "src/pay\\x.ts",
    "src/pay\u0000.ts",
    `src/${"a".repeat(161)}.ts`,
  ]) {
    assert.equal(normalizeSafeRelativePath(value), null, String(value));
  }
});

test("T03 search command parser accepts direct literal rg/grep forms and rejects compound, dynamic or non-literal forms", () => {
  assert.deepEqual(parseDirectSearchCommand("rg -n 'computePrices' src"), {
    tool: "rg",
    pattern: "computePrices",
    paths: ["src"],
  });
  assert.deepEqual(parseDirectSearchCommand("rg -e computePrices -- src/file.ts"), {
    tool: "rg",
    pattern: "computePrices",
    paths: ["src/file.ts"],
  });
  assert.deepEqual(parseDirectSearchCommand("grep -rn computePrices src"), {
    tool: "grep",
    pattern: "computePrices",
    paths: ["src"],
  });
  assert.deepEqual(parseDirectSearchCommand("grep -nF computePrices src/file.ts"), {
    tool: "grep",
    pattern: "computePrices",
    paths: ["src/file.ts"],
  });
  assert.deepEqual(parseDirectSearchCommand("rg --regexp=computePrices ."), {
    tool: "rg",
    pattern: "computePrices",
    paths: ["."],
  });
  assert.deepEqual(parseDirectSearchCommand("grep -rn computePrices"), {
    tool: "grep",
    pattern: "computePrices",
    paths: [],
  });
  assert.deepEqual(parseDirectSearchCommand("rg computePrices src/"), {
    tool: "rg",
    pattern: "computePrices",
    paths: ["src"],
  });
  for (const command of [
    "rg computePrices src | cat",
    "rg computePrices src && echo done",
    "set -o pipefail; rg computePrices src | cat",
    "rg $PATTERN src",
    "rg 'computePrice.*' src",
    "rg 'computePrice|other' src",
    "rg --help",
    "rg -h",
    "rg --version",
    "rg -f patterns.txt src",
    "rg -g '*.ts' computePrices src",
    "rg --glob '*.ts' computePrices src",
    "rg computePrices /absolute/path",
    "rg computePrices ../outside",
    "rg computePrices src/.hidden",
    "rg ab src",
    "grep -n computePrices",
    "git grep computePrices src",
    "egrep computePrices src",
    "rg -e computePrices -e other src",
    "rg --unknown computePrices src",
    "",
  ]) {
    assert.equal(parseDirectSearchCommand(command), null, command);
  }
});

function makeProjection(records) {
  const contextEntries = [];
  const contextMessages = [];
  for (const record of records) {
    const content = record.contentBlocks ?? [{ type: "text", text: record.text ?? "" }];
    if (record.visible !== false) {
      contextEntries.push({
        sourceEntry: {
          type: "message",
          id: record.entryId,
          message: { role: "toolResult", content: record.sourceContent ?? content },
        },
        messages: [{ role: "toolResult", toolCallId: record.toolCallId, toolName: record.toolName, isError: record.isError, content }],
      });
    } else {
      contextEntries.push({ sourceEntry: { type: "message", id: record.entryId }, messages: [] });
    }
    if (record.projectedCall !== false) {
      contextMessages.push({
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: record.toolCallId,
            name: record.toolName,
            arguments: record.projectedArgs ?? record.args,
          },
        ],
      });
    }
    if (record.visible !== false) {
      contextMessages.push({
        role: "toolResult",
        toolCallId: record.toolCallId,
        toolName: record.toolName,
        isError: record.isError,
        content,
      });
    }
  }
  const priorHistory = records.map((record) => ({
    entryId: record.entryId,
    toolCallId: record.toolCallId,
    toolName: record.toolName,
    isError: record.isError,
    exitCode: record.exitCode ?? null,
    facts: record.facts ?? [],
    ...(record.targetPath !== undefined ? { targetPath: record.targetPath } : {}),
  }));
  return { contextEntries, contextMessages, priorHistory };
}

function evaluate(records) {
  const projection = makeProjection(records);
  return collectValidReadHistory({
    targetEntryId: "last",
    messageEntryId: "m",
    toolCallId: "last-call",
    toolName: "read",
    input: {},
    inputKey: "{}",
    contentBlocks: [],
    details: undefined,
    structured: undefined,
    isError: true,
    durationMs: 1,
    exitCode: undefined,
    bashOutput: undefined,
    branch: [],
    ...projection,
  });
}

test("T03 history projection re-verifies visible reads and applies offset plus later write invalidation", () => {
  const readRecord = {
    entryId: "r1",
    toolCallId: "c1",
    toolName: "read",
    isError: false,
    targetPath: "src/pay.ts",
    args: { path: "src/pay.ts", offset: 5 },
    text: "line5\nexport function computePrice() {}\n\n[8 more lines in file. Use offset=8 to continue.]\n",
  };
  const reads = evaluate([readRecord]);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].path, "src/pay.ts");
  assert.equal(reads[0].offset, 5);
  assert.deepEqual(reads[0].symbols, [{ name: "computePrice", line: 6 }]);

  const otherWrite = {
    entryId: "w1",
    toolCallId: "c2",
    toolName: "write",
    isError: false,
    targetPath: "src/other.ts",
    args: { path: "src/other.ts" },
    text: "ok",
  };
  assert.equal(evaluate([readRecord, otherWrite]).length, 1);

  const sameWrite = { ...otherWrite, targetPath: "src/pay.ts", args: { path: "src/pay.ts" } };
  assert.equal(evaluate([readRecord, sameWrite]).length, 0);

  const unknownPathWrite = { ...otherWrite, targetPath: undefined, args: { path: "src/pay.ts" } };
  assert.equal(evaluate([readRecord, unknownPathWrite]).length, 0);

  const rewrittenWrite = { ...otherWrite, projectedArgs: { path: "src/other.ts" } };
  assert.equal(evaluate([readRecord, { ...sameWrite, projectedArgs: { path: "src/other.ts" } }]).length, 0);
  assert.equal(evaluate([readRecord, rewrittenWrite]).length, 1);

  assert.equal(evaluate([readRecord, { ...otherWrite, isError: true }]).length, 1);
  assert.equal(evaluate([{ ...readRecord, visible: false }]).length, 0);
  assert.equal(evaluate([{ ...readRecord, sourceContent: [{ type: "text", text: "REPLACED\n" }] }]).length, 0);
  assert.equal(evaluate([{ ...readRecord, projectedCall: false }]).length, 0);
  assert.equal(evaluate([{ ...readRecord, projectedArgs: { path: "src/other.ts", offset: 5 } }]).length, 0);
  assert.equal(evaluate([{ ...readRecord, args: { path: "src/pay.ts", offset: "5" } }]).length, 0);
  assert.equal(evaluate([{ ...readRecord, text: `token=${"ghp_" + "a".repeat(24)}\nexport function computePrice() {}\n` }]).length, 0);
});
