import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDiagnosticText, normalizeNewlines } from "../src/diagnostic-text.ts";
import { matchesEditHunks, replayEditFragments } from "../src/edit-patch.ts";
import { firstTextBlock, isSuccessfulEditText, isSuccessfulWriteText } from "../src/host-result.ts";
import { isSafeIdentifier } from "../src/contract-guard-evidence.ts";
import { safeDottedIdentifier } from "../src/js-identifiers.ts";
import { isIdentifierShape } from "../src/js-module-evidence.ts";
import { normalizeSafeRelativePath } from "../src/path-safety.ts";
import { evaluateRecoverTruncatedWrite } from "../src/rules/recover-truncated-write.ts";
import {
  hasSuccessfulEditResponse,
  hasSuccessfulWriteResponse,
  normalizeEvidencePath,
  reconstructWrittenFile,
} from "../src/visible-file-evidence.ts";

test("host result contract shares exact Pi edit/write success wording and first text block extraction", () => {
  assert.equal(isSuccessfulEditText("Successfully replaced 2 block(s) in src/a.ts.", 2, "src/a.ts"), true);
  assert.equal(isSuccessfulEditText("Successfully replaced 1 block(s) in src/a.ts.", 2, "src/a.ts"), false);
  assert.equal(isSuccessfulEditText("Successfully replaced 2 block(s) in ./src/a.ts.", 2, "src/a.ts"), false);
  assert.equal(isSuccessfulEditText("Successfully wrote to src/a.ts", 2, "src/a.ts"), false);
  assert.equal(isSuccessfulEditText(null, 1, "src/a.ts"), false);
  assert.equal(isSuccessfulWriteText("Successfully wrote to src/a.ts", "src/a.ts"), true);
  assert.equal(isSuccessfulWriteText("Successfully wrote to ./src/a.ts", "src/a.ts"), false);
  assert.equal(isSuccessfulWriteText("Successfully wrote to src/a.ts.", "src/a.ts"), false);
  assert.equal(isSuccessfulWriteText(null, "src/a.ts"), false);

  assert.equal(firstTextBlock([{ type: "text", text: "first" }, { type: "text", text: "second" }]), "first");
  assert.equal(firstTextBlock([{ type: "image" }, { type: "text", text: "second" }]), null);
  assert.equal(firstTextBlock([]), null);

  const editResult = {
    toolName: "edit",
    isError: false,
    input: { path: "src/a.ts", edits: [{}, {}] },
    contentBlocks: [{ type: "text", text: "Successfully replaced 2 block(s) in src/a.ts." }],
  };
  assert.equal(hasSuccessfulEditResponse(editResult, "src/a.ts"), true);
  assert.equal(
    hasSuccessfulEditResponse({ ...editResult, contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/a.ts." }] }, "src/a.ts"),
    false,
  );
  const writeResult = {
    toolName: "write",
    isError: false,
    input: { path: "src/a.ts", content: "x" },
    contentBlocks: [{ type: "text", text: "Successfully wrote to src/a.ts" }],
  };
  assert.equal(hasSuccessfulWriteResponse(writeResult, "src/a.ts"), true);
  assert.equal(
    hasSuccessfulWriteResponse({ ...writeResult, contentBlocks: [{ type: "text", text: "Successfully wrote to ./src/a.ts" }] }, "src/a.ts"),
    false,
  );

  const truncated = {
    toolName: "write",
    isError: false,
    input: { path: "src/a.ts", content: "export function run() {\n" },
    contentBlocks: [{ type: "text", text: "Successfully wrote to src/a.ts" }],
  };
  assert.equal(evaluateRecoverTruncatedWrite(truncated)?.ruleId, "E01");
  assert.equal(
    evaluateRecoverTruncatedWrite({ ...truncated, contentBlocks: [{ type: "text", text: "Successfully wrote to ./src/a.ts" }] }),
    null,
  );
});

test("path safety is one source of truth for strict hints and relaxed internal evidence matching", () => {
  assert.equal(normalizeEvidencePath("client/.openapi-generator/FILES"), "client/.openapi-generator/FILES");
  assert.equal(normalizeSafeRelativePath("client/.openapi-generator/FILES"), null);
  assert.equal(normalizeEvidencePath("./client/models/Invoice.ts"), "client/models/Invoice.ts");
  assert.equal(normalizeEvidencePath("src/secrets/pay.ts"), "src/secrets/pay.ts");
  assert.equal(normalizeSafeRelativePath("src/secrets/pay.ts"), null);
  assert.equal(normalizeEvidencePath("../secret.ts"), null);
  assert.equal(normalizeEvidencePath("/abs/file.ts"), null);
  assert.equal(normalizeEvidencePath("src/bad\\path.ts"), null);
  assert.equal(normalizeEvidencePath("src/../pay.ts"), null);
  assert.equal(normalizeEvidencePath("src/pay\u0000.ts"), null);
  assert.equal(normalizeEvidencePath(`src/${"a".repeat(509)}.ts`), null);
  assert.equal(normalizeEvidencePath(`${"a/".repeat(65)}file.ts`), null);
  assert.equal(normalizeSafeRelativePath("src/pay.ts"), "src/pay.ts");
});

test("newline normalization is shared across diagnostic and edit reconstruction helpers", () => {
  assert.equal(normalizeNewlines("a\r\nb\rc\n"), "a\nb\nc\n");
  assert.equal(normalizeDiagnosticText("\u001b[31ma\r\nb\u001b[0m"), "a\nb");

  assert.equal(
    replayEditFragments("line1\r\nline2\r\n", { path: "src/a.ts", edits: [{ oldText: "line2", newText: "changed" }] }),
    "line1\nchanged\n",
  );
  assert.equal(
    replayEditFragments("a\nb\n", { path: "src/a.ts", edits: [{ oldText: "a\r\nb", newText: "c\r\nd" }] }),
    "c\nd\n",
  );
  assert.deepEqual(
    reconstructWrittenFile(
      { toolName: "write", isError: false, input: { path: "src/a.ts", content: "x\r\ny\r\n" } },
      "x\rz\r",
    ),
    { before: "x\nz\n", after: "x\ny\n" },
  );

  const hunks = [
    {
      oldStart: 1,
      oldCount: 1,
      newStart: 1,
      newCount: 1,
      oldLines: [{ line: 1, text: "a", changed: true }],
      newLines: [{ line: 1, text: "b", changed: true }],
    },
  ];
  assert.equal(matchesEditHunks("a\r\nc\r\n", "b\r\nc\r\n", hunks), true);
  assert.equal(matchesEditHunks("a\r\nc\r\n", "b\r\nd\r\n", hunks), true);
  assert.equal(matchesEditHunks("a\r\nc\r\n", "b\r\nc\r\n", [{ ...hunks[0], newLines: [{ line: 1, text: "x", changed: true }] }]), false);
});

test("identifier helpers separate dotted-path safety from shape-only checks", () => {
  assert.equal(safeDottedIdentifier("client.orders.insert"), "client.orders.insert");
  assert.equal(safeDottedIdentifier("simple"), "simple");
  assert.equal(safeDottedIdentifier(""), null);
  assert.equal(safeDottedIdentifier(".a"), null);
  assert.equal(safeDottedIdentifier("a..b"), null);
  assert.equal(safeDottedIdentifier("a.b-c"), null);
  assert.equal(safeDottedIdentifier("a".repeat(65)), null);
  assert.equal(safeDottedIdentifier(`a.${"b".repeat(63)}`), null);

  assert.equal(isIdentifierShape("run"), true);
  assert.equal(isIdentifierShape("a.b"), false);
  assert.equal(isIdentifierShape("a".repeat(65)), false);
  const secretLike = `ghp_${"a".repeat(24)}`;
  assert.equal(isIdentifierShape(secretLike), true);
  assert.equal(isSafeIdentifier(secretLike), false);
  assert.equal(isSafeIdentifier("run"), true);
  assert.equal(isSafeIdentifier("a".repeat(49)), false);
});
