import assert from "node:assert/strict";
import test from "node:test";
import { normalizeSafeRelativePath } from "../src/path-safety.ts";
import { evaluateRules } from "../src/rules/index.ts";
import {
  e23FallbackHint,
  e23Hint,
  e24Hint,
  e25Hint,
  e26Hint,
  OPENAPI_CONFIG,
  OPENAPI_SPEC,
  openApiClientBody,
  PRISMA_GENERATED_CLIENT,
  PRISMA_HEADER,
  PRISMA_OUTPUT_SCHEMA,
  PRISMA_SCHEMA,
} from "./t19-helpers.mjs";

function splitLines(text) {
  const normalized = text.replace(/\r\n/g, "\n");
  if (normalized === "") return [];
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function replaceOnce(text, oldText, newText) {
  const first = text.indexOf(oldText);
  assert.ok(first >= 0, `missing fixture text: ${oldText}`);
  assert.equal(text.indexOf(oldText, first + 1), -1, `fixture text must be unique: ${oldText}`);
  return `${text.slice(0, first)}${newText}${text.slice(first + oldText.length)}`;
}

function buildTurn({ toolName, input, contentBlocks, details, operations = [] }) {
  const contextEntries = [];
  const contextMessages = [];
  const priorHistory = [];
  let counter = 0;
  for (const operation of operations) {
    counter += 1;
    const entryId = `entry-${counter}`;
    const callId = `call-${counter}`;
    const name = operation.kind === "read" ? "read" : operation.toolName;
    const isError = operation.isError ?? false;
    const text =
      operation.kind === "read"
        ? operation.text
        : operation.text ?? `Successfully wrote to ${operation.path}`;
    const content = [{ type: "text", text }];
    const args =
      operation.kind === "read"
        ? { path: operation.path, ...(operation.offset !== undefined ? { offset: operation.offset } : {}) }
        : { path: operation.path, edits: [{ oldText: "x", newText: "y" }] };
    if (operation.project !== false) {
      const projected = { role: "toolResult", toolName: name, toolCallId: callId, isError, content };
      contextEntries.push({
        sourceEntry: { id: entryId, message: { role: "toolResult", toolName: name, toolCallId: callId, isError, content } },
        messages: [projected],
      });
      contextMessages.push({ role: "assistant", content: [{ type: "toolCall", id: callId, name, arguments: args }] });
      contextMessages.push(projected);
    }
    const targetPath = normalizeSafeRelativePath(operation.path) ?? undefined;
    priorHistory.push({
      entryId,
      toolCallId: callId,
      toolName: name,
      isError,
      exitCode: null,
      facts: [],
      ...(targetPath ? { targetPath } : {}),
    });
  }
  return {
    targetEntryId: "target-current",
    messageEntryId: "message-current",
    toolCallId: "call-current",
    toolName,
    input,
    inputKey: "{}",
    contentBlocks,
    details,
    structured: undefined,
    isError: false,
    durationMs: 1,
    exitCode: undefined,
    bashOutput: undefined,
    timeoutSeconds: undefined,
    branch: [],
    contextEntries,
    contextMessages,
    priorHistory,
  };
}

function readOp(path, text, options = {}) {
  return { kind: "read", path, text, offset: options.offset, project: options.project !== false };
}

function priorWriteOp(path, options = {}) {
  return {
    kind: "write",
    toolName: options.toolName ?? "write",
    path,
    isError: options.isError ?? false,
    project: options.project !== false,
    text: options.text ?? `Successfully wrote to ${path}`,
  };
}

function editDetails(path, before, oldText, newText) {
  const after = replaceOnce(before, oldText, newText);
  const beforeLines = splitLines(before);
  const afterLines = splitLines(after);
  assert.equal(afterLines.length, beforeLines.length, "unit helper supports same-line-count edits");
  const changed = [];
  for (let index = 0; index < beforeLines.length; index += 1) {
    if (beforeLines[index] !== afterLines[index]) changed.push(index);
  }
  assert.equal(changed.length, 1, "unit helper supports single changed line edits");
  const changedIndex = changed[0];
  const hunk = [`@@ -1,${beforeLines.length} +1,${afterLines.length} @@`];
  for (let index = 0; index < changedIndex; index += 1) hunk.push(` ${beforeLines[index]}`);
  hunk.push(`-${beforeLines[changedIndex]}`);
  hunk.push(`+${afterLines[changedIndex]}`);
  for (let index = changedIndex + 1; index < beforeLines.length; index += 1) hunk.push(` ${beforeLines[index]}`);
  const diff = [];
  for (let index = 0; index < changedIndex; index += 1) diff.push(`  ${index + 1} ${beforeLines[index]}`);
  diff.push(`- ${changedIndex + 1} ${beforeLines[changedIndex]}`);
  diff.push(`+ ${changedIndex + 1} ${afterLines[changedIndex]}`);
  for (let index = changedIndex + 1; index < beforeLines.length; index += 1) diff.push(`  ${index + 1} ${beforeLines[index]}`);
  return {
    after,
    details: {
      patch: [`--- ${path}`, `+++ ${path}`, ...hunk].join("\n") + "\n",
      diff: diff.join("\n"),
      firstChangedLine: changedIndex + 1,
    },
  };
}

function editTurn(path, before, oldText, newText, operations) {
  const prepared = editDetails(path, before, oldText, newText);
  return buildTurn({
    toolName: "edit",
    input: { path, edits: [{ oldText, newText }] },
    contentBlocks: [{ type: "text", text: `Successfully replaced 1 block(s) in ${path}.` }],
    details: prepared.details,
    operations,
  });
}

function writeTurn(path, content, operations) {
  return buildTurn({
    toolName: "write",
    input: { path, content },
    contentBlocks: [{ type: "text", text: `Successfully wrote to ${path}` }],
    operations,
  });
}

function ruleIds(candidates) {
  return candidates.map((candidate) => candidate.ruleId);
}

function prismaOps(options = {}) {
  const packageText = options.packageText ?? JSON.stringify({ devDependencies: { prisma: "^6.0.0" } });
  const schemaPath = options.schemaPath ?? "prisma/schema.prisma";
  const schemaText = options.schemaText ?? PRISMA_SCHEMA;
  const ops = [readOp(options.packagePath ?? "package.json", packageText)];
  if (options.schemaRead !== false) ops.push(readOp(schemaPath, schemaText, { offset: options.schemaOffset }));
  for (const op of options.extraOps ?? []) ops.push(op);
  return { ops, schemaPath, schemaText };
}

function openApiOps(options = {}) {
  const config = options.config ?? OPENAPI_CONFIG;
  const configText = typeof config === "string" ? config : JSON.stringify(config, null, 2);
  const packageText = options.packageText ?? JSON.stringify({ devDependencies: { "@openapitools/openapi-generator-cli": "^7.14.0" } });
  const specPath = options.specPath ?? "spec/invoices.json";
  const specText = options.specText ?? OPENAPI_SPEC;
  const inventoryText = options.inventoryText ?? ".openapi-generator/VERSION\nmodels/Invoice.ts\nmodels/index.ts\n";
  const bindingPath = options.bindingPath ?? "client/models/Invoice.ts";
  const bindingText = options.bindingText ?? openApiClientBody();
  const ops = [readOp("package.json", packageText), readOp("openapitools.json", configText)];
  if (options.inventoryRead !== false) ops.push(readOp("client/.openapi-generator/FILES", inventoryText));
  if (options.bindingRead !== false) ops.push(readOp(bindingPath, bindingText));
  if (options.specRead !== false) ops.push(readOp(specPath, specText));
  for (const op of options.extraOps ?? []) ops.push(op);
  return { ops, specPath, specText, bindingPath, bindingText };
}

test("E23 prisma-client: model changes hit for edits and writes while comments, whitespace and non-model edits stay silent", () => {
  const editOps = prismaOps();
  const fieldEdit = editTurn(
    editOps.schemaPath,
    editOps.schemaText,
    "  email String @unique",
    "  email String? @unique",
    editOps.ops,
  );
  const [candidate] = evaluateRules(fieldEdit);
  assert.equal(candidate?.ruleId, "E23");
  assert.equal(candidate?.hint, e23Hint("prisma/schema.prisma"));
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);

  const silentEdits = [
    editTurn(editOps.schemaPath, editOps.schemaText, "  // owner note", "  // edited note", editOps.ops),
    editTurn(editOps.schemaPath, editOps.schemaText, "  email String @unique", "  email   String   @unique", editOps.ops),
    editTurn(editOps.schemaPath, editOps.schemaText, '  url      = env("DATABASE_URL")', '  url      = env("OTHER_URL")', editOps.ops),
  ];
  for (const turn of silentEdits) assert.deepEqual(ruleIds(evaluateRules(turn)), []);

  const writeOps = prismaOps();
  const addedModel = PRISMA_SCHEMA.replace("  // owner note\n}", "  // owner note\n  role String\n}");
  assert.deepEqual(ruleIds(evaluateRules(writeTurn(editOps.schemaPath, PRISMA_SCHEMA, writeOps.ops))), []);
  assert.deepEqual(ruleIds(evaluateRules(writeTurn(editOps.schemaPath, addedModel, writeOps.ops))), ["E23"]);
  const commentWrite = PRISMA_SCHEMA.replace("// owner note", "// rewritten note");
  assert.deepEqual(ruleIds(evaluateRules(writeTurn(editOps.schemaPath, commentWrite, writeOps.ops))), []);
});

test("E23 prisma-client: missing, partial, invalidated or wrong-package schema evidence stays silent", () => {
  const base = prismaOps();
  const edit = (ops, options = {}) => {
    const fixture = prismaOps(options);
    return editTurn(fixture.schemaPath, fixture.schemaText, "  email String @unique", "  email String? @unique", ops ?? fixture.ops);
  };
  const cases = [
    edit(null, { packageText: JSON.stringify({ dependencies: { lodash: "^4.17.21" } }) }),
    edit(null, { schemaRead: false }),
    edit(null, { schemaOffset: 2 }),
    edit([...prismaOps().ops, priorWriteOp("prisma/schema.prisma")]),
    edit([...prismaOps().ops, priorWriteOp(".hidden/other", { project: false })]),
    edit(null, { schemaPath: "docs/schema.prisma" }),
    edit(null, { schemaText: 'generator client {\n  provider = "prisma-docs"\n}\nmodel User {\n  id Int @id\n  email String @unique\n}\n' }),
  ];
  for (const turn of cases) assert.deepEqual(ruleIds(evaluateRules(turn)), []);

  const nestedRoot = readOp("package.json", JSON.stringify({ devDependencies: { prisma: "^6" } }));
  const nestedPackage = readOp("apps/other/package.json", JSON.stringify({ dependencies: { lodash: "^4" } }));
  const nestedSchema = readOp("apps/other/prisma/schema.prisma", PRISMA_SCHEMA);
  const nestedEdit = editTurn(
    "apps/other/prisma/schema.prisma",
    PRISMA_SCHEMA,
    "  email String @unique",
    "  email String? @unique",
    [nestedRoot, nestedPackage, nestedSchema],
  );
  assert.deepEqual(ruleIds(evaluateRules(nestedEdit)), []);
});

test("E23 prisma-client: long safe schema paths fall back to the bounded template", () => {
  const packageDir = "packages/very-long-workspace-directory";
  const longPath = `${packageDir}/prisma/schema.prisma`;
  const ops = [readOp(`${packageDir}/package.json`, JSON.stringify({ devDependencies: { prisma: "^6" } })), readOp(longPath, PRISMA_SCHEMA)];
  const turn = editTurn(longPath, PRISMA_SCHEMA, "  email String @unique", "  email String? @unique", ops);
  const [candidate] = evaluateRules(turn);
  assert.equal(candidate?.ruleId, "E23");
  assert.equal(candidate?.hint, e23FallbackHint());
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
});

function outputOps(options = {}) {
  const schemaText = options.schemaText ?? PRISMA_OUTPUT_SCHEMA;
  const targetPath = options.targetPath ?? "src/generated/prisma/client.ts";
  const targetText = options.targetText ?? PRISMA_GENERATED_CLIENT;
  const ops = [
    readOp("package.json", JSON.stringify({ devDependencies: { prisma: "^6" } })),
    readOp("prisma/schema.prisma", schemaText),
    ...(options.targetRead === false ? [] : [readOp(targetPath, targetText)]),
    ...(options.extraOps ?? []),
  ];
  return { ops, targetPath, targetText, schemaText };
}

test("E24 prisma-output-edit: explicit output paths and matching headers hit; missing output, escaping output and prefix look-alikes stay silent", () => {
  const fixture = outputOps();
  const hit = editTurn(
    fixture.targetPath,
    fixture.targetText,
    "export type UserEmail = string;",
    "export type UserEmail = number;",
    fixture.ops,
  );
  const [candidate] = evaluateRules(hit);
  assert.equal(candidate?.ruleId, "E24");
  assert.equal(candidate?.hint, e24Hint("src/generated/prisma/client.ts"));

  const nestedTarget = outputOps({ targetPath: "src/generated/prisma/models/User.ts" });
  const nestedHit = editTurn(
    nestedTarget.targetPath,
    nestedTarget.targetText,
    "export type UserEmail = string;",
    "export type UserEmail = number;",
    nestedTarget.ops,
  );
  assert.deepEqual(ruleIds(evaluateRules(nestedHit)), ["E24"]);

  const noOutput = PRISMA_OUTPUT_SCHEMA.replace('  output   = "../src/generated/prisma"\n', "");
  const escaping = PRISMA_OUTPUT_SCHEMA.replace('"../src/generated/prisma"', '"../../src/generated/prisma"');
  const envOutput = PRISMA_OUTPUT_SCHEMA.replace('"../src/generated/prisma"', 'env("CLIENT_PATH")');
  const silentCases = [
    editTurn(
      "src/generated/client.ts",
      PRISMA_GENERATED_CLIENT,
      "export type UserEmail = string;",
      "export type UserEmail = number;",
      outputOps({ targetPath: "src/generated/client.ts" }).ops,
    ),
    editTurn(
      "src/generated/prisma-copy/client.ts",
      PRISMA_GENERATED_CLIENT,
      "export type UserEmail = string;",
      "export type UserEmail = number;",
      outputOps({ targetPath: "src/generated/prisma-copy/client.ts" }).ops,
    ),
    editTurn(
      "src/generated/prisma/client.d.ts",
      PRISMA_GENERATED_CLIENT,
      "export type UserEmail = string;",
      "export type UserEmail = number;",
      outputOps({ targetPath: "src/generated/prisma/client.d.ts" }).ops,
    ),
    editTurn(
      fixture.targetPath,
      fixture.targetText,
      "export type UserEmail = string;",
      "export type UserEmail = number;",
      outputOps({ schemaText: noOutput }).ops,
    ),
    editTurn(
      fixture.targetPath,
      fixture.targetText,
      "export type UserEmail = string;",
      "export type UserEmail = number;",
      outputOps({ schemaText: escaping }).ops,
    ),
    editTurn(
      fixture.targetPath,
      fixture.targetText,
      "export type UserEmail = string;",
      "export type UserEmail = number;",
      outputOps({ schemaText: envOutput }).ops,
    ),
    editTurn(
      fixture.targetPath,
      fixture.targetText,
      "export type UserEmail = string;",
      "export type UserEmail = number;",
      outputOps({ targetRead: false }).ops,
    ),
    editTurn(
      fixture.targetPath,
      fixture.targetText,
      "export type UserEmail = string;",
      "export type UserEmail = number;",
      outputOps({ targetText: "export type UserEmail = string;\n" }).ops,
    ),
    editTurn(
      fixture.targetPath,
      fixture.targetText,
      PRISMA_HEADER,
      "// handwritten header",
      outputOps().ops,
    ),
    editTurn(
      fixture.targetPath,
      fixture.targetText,
      "export type UserEmail = string;",
      "export type UserEmail = number;",
      outputOps({
        extraOps: [readOp("src/generated/prisma/package.json", JSON.stringify({ devDependencies: { prisma: "^6" } }))],
      }).ops,
    ),
  ];
  for (const turn of silentCases) assert.deepEqual(ruleIds(evaluateRules(turn)), []);
  const writeResult = writeTurn(fixture.targetPath, PRISMA_GENERATED_CLIENT, fixture.ops);
  assert.equal(evaluateRules(writeResult).some((item) => item.ruleId === "E24"), false);
});

function openApiBindingTurn(options = {}) {
  const fixture = openApiOps(options);
  const turn = editTurn(
    fixture.bindingPath,
    fixture.bindingText,
    "export interface Invoice { total?: number; }",
    "export interface Invoice { total?: string; }",
    fixture.ops,
  );
  return { turn, fixture };
}

test("E25 openapi-binding-edit: unique mapping, inventory listing, warning and local input corroborate a binding edit", () => {
  const { turn } = openApiBindingTurn();
  const [candidate] = evaluateRules(turn);
  assert.equal(candidate?.ruleId, "E25");
  assert.equal(candidate?.hint, e25Hint("client/models/Invoice.ts"));
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);

  const yaml = "openapi: 3.0.3\ninfo:\n  title: Invoices\n  version: \"1\"\npaths:\n  /invoices:\n    get: {}\n";
  const yamlConfig = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  yamlConfig["generator-cli"].generators.billing.inputSpec = "./spec/invoices.yaml";
  const yamlHit = openApiBindingTurn({ config: yamlConfig, specPath: "spec/invoices.yaml", specText: yaml });
  assert.deepEqual(ruleIds(evaluateRules(yamlHit.turn)), ["E25"]);
});

test("E25 openapi-binding-edit: ambiguous or disqualified mappings, inventories, warnings and ownership stay silent", () => {
  const multiple = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  multiple["generator-cli"].generators.other = { generatorName: "typescript-axios", inputSpec: "spec/other.json", output: "client" };
  const disabled = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  disabled["generator-cli"].generators.billing.disabled = true;
  const dryRun = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  dryRun["generator-cli"].generators.billing.dryRun = true;
  const oddDisabled = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  oddDisabled["generator-cli"].generators.billing.disabled = "yes";
  const glob = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  glob["generator-cli"].generators.billing.glob = "spec/*";
  const configKey = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  configKey["generator-cli"].generators.billing.config = "overrides.json";
  const templateDir = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  templateDir["generator-cli"].generators.billing.templateDir = "templates";
  const go = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  go["generator-cli"].generators.billing.generatorName = "go";
  const remote = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  remote["generator-cli"].generators.billing.inputSpec = "https://example.org/invoices.json";
  const parent = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  parent["generator-cli"].generators.billing.inputSpec = "../other/invoices.json";
  const templatedOutput = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  templatedOutput["generator-cli"].generators.billing.output = "client/#{name}";
  const ignoredOutput = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  ignoredOutput["generator-cli"].generators.billing.output = "tests";
  const invalidVersion = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  invalidVersion["generator-cli"].version = "7.14";

  const silentConfigs = [
    multiple,
    disabled,
    dryRun,
    oddDisabled,
    glob,
    configKey,
    templateDir,
    go,
    remote,
    parent,
    templatedOutput,
    ignoredOutput,
    invalidVersion,
  ];
  for (const config of silentConfigs) {
    assert.deepEqual(ruleIds(evaluateRules(openApiBindingTurn({ config }).turn)), []);
  }

  const noWarning = openApiClientBody().replace(
    /\/\*\*[\s\S]*?\*\/\n?/,
    "// handwritten client\n",
  );
  const warningBlock = "/**\n * NOTE: This class is auto generated by OpenAPI Generator (https://openapi-generator.tech).\n * Do not edit the class manually.\n */\n";
  const stringLiteralWarning = `const sample = ${JSON.stringify(warningBlock)};\n${openApiClientBody()}`;
  const silentFixtures = [
    openApiBindingTurn({ config: "not json" }),
    openApiBindingTurn({ packageText: JSON.stringify({ dependencies: {} }) }),
    openApiBindingTurn({ inventoryText: "models/Other.ts\n" }),
    openApiBindingTurn({ inventoryText: "other/Invoice.ts\n" }),
    openApiBindingTurn({ inventoryText: "models/index.ts\n" }),
    openApiBindingTurn({ inventoryRead: false }),
    openApiBindingTurn({ specRead: false }),
    openApiBindingTurn({ specText: '{"openapi":"3.0.3","info":{"title":"x","version":"1"}}' }),
    openApiBindingTurn({ bindingText: noWarning }),
    openApiBindingTurn({ bindingText: stringLiteralWarning }),
    openApiBindingTurn({ extraOps: [readOp("client/package.json", "{}")] }),
  ];
  for (const { turn } of silentFixtures) {
    assert.equal(evaluateRules(turn).some((item) => item.ruleId === "E25"), false);
  }
  const removeWarning = editTurn(
    "client/models/Invoice.ts",
    openApiClientBody(),
    " * Do not edit the class manually.",
    " * Do not change the class manually.",
    openApiOps().ops,
  );
  assert.equal(evaluateRules(removeWarning).some((item) => item.ruleId === "E25"), false);
  const writeBinding = buildTurn({
    toolName: "write",
    input: { path: "client/models/Invoice.ts", content: openApiClientBody() },
    contentBlocks: [{ type: "text", text: "Successfully wrote to client/models/Invoice.ts" }],
    operations: openApiOps().ops,
  });
  assert.equal(evaluateRules(writeBinding).some((item) => item.ruleId === "E25"), false);
});

function openApiInputTurn(options = {}) {
  const fixture = openApiOps(options);
  const turn = editTurn(
    fixture.specPath,
    fixture.specText,
    options.oldText ?? '"get": {}',
    options.newText ?? '"post": {}',
    options.ops ?? fixture.ops,
  );
  return { turn, fixture };
}

test("E26 openapi-input-edit: paths, components and webhooks structural changes hit", () => {
  const paths = openApiInputTurn();
  const [pathsCandidate] = evaluateRules(paths.turn);
  assert.equal(pathsCandidate?.ruleId, "E26");
  assert.equal(pathsCandidate?.hint, e26Hint("spec/invoices.json"));
  assert.ok(Buffer.byteLength(pathsCandidate.hint, "utf8") <= 256);

  const components = openApiInputTurn({
    oldText: '"total": { "type": "number" }',
    newText: '"total": { "type": "string" }',
  });
  assert.deepEqual(ruleIds(evaluateRules(components.turn)), ["E26"]);

  const compact = '{"openapi":"3.1.0","info":{"title":"Webhook service","version":"1"},"paths":{},"webhooks":{"/hook":{"post":{}}}}';
  const webhooks = openApiInputTurn({ specText: compact, oldText: '"/hook":{', newText: '"/hooks":{' });
  assert.deepEqual(ruleIds(evaluateRules(webhooks.turn)), ["E26"]);
});

test("E26 openapi-input-edit: metadata, formatting, invalid contracts, skipped names and missing corroboration stay silent", () => {
  const base = openApiInputTurn();
  const silentTurns = [
    openApiInputTurn({ oldText: '"version": "1"', newText: '"version": "2"' }).turn,
    openApiInputTurn({ oldText: '"total": { "type": "number" }', newText: '"total": {"type":"number"}' }).turn,
    openApiInputTurn({ oldText: '"openapi": "3.0.3"', newText: '"openapi": "3.1.0"' }).turn,
    openApiInputTurn({ oldText: '"openapi": "3.0.3"', newText: '"openapi": "2.0"', ops: base.fixture.ops }).turn,
    openApiInputTurn({
      specText: '{"openapi":"3.0.3","info":{"title":"x","version":"1"},"paths":{},"components":[]}',
      oldText: '"openapi":"3.0.3"',
      newText: '"openapi":"3.0.4"',
    }).turn,
    openApiInputTurn({ specPath: "spec/openapi.spec.json", oldText: '"get": {}', newText: '"post": {}' }).turn,
    openApiInputTurn({ specPath: "other/invoices.json", oldText: '"get": {}', newText: '"post": {}' }).turn,
    openApiInputTurn({ inventoryRead: false }).turn,
    openApiInputTurn({
      bindingText: openApiClientBody().replace(/\/\*\*[\s\S]*?\*\/\n?/, "// no warning\n"),
    }).turn,
    openApiInputTurn({ extraOps: [readOp("client/package.json", "{}")] }).turn,
    openApiInputTurn({ specRead: false }).turn,
  ];
  for (const turn of silentTurns) {
    assert.equal(evaluateRules(turn).some((item) => item.ruleId === "E26"), false);
  }

  const yamlConfig = JSON.parse(JSON.stringify(OPENAPI_CONFIG));
  yamlConfig["generator-cli"].generators.billing.inputSpec = "./spec/invoices.yaml";
  const yaml = "openapi: 3.0.3\ninfo:\n  title: Invoices\n  version: \"1\"\npaths:\n  /invoices:\n    get: {}\n";
  const yamlTurn = openApiInputTurn({
    config: yamlConfig,
    specPath: "spec/invoices.yaml",
    specText: yaml,
    oldText: "get: {}",
    newText: "post: {}",
  });
  assert.equal(evaluateRules(yamlTurn.turn).some((item) => item.ruleId === "E26"), false);

  const noEligible = openApiInputTurn({ inventoryText: "models/index.ts\n" });
  assert.equal(evaluateRules(noEligible.turn).some((item) => item.ruleId === "E26"), false);

  const writeSpec = buildTurn({
    toolName: "write",
    input: { path: "spec/invoices.json", content: base.fixture.specText },
    contentBlocks: [{ type: "text", text: "Successfully wrote to spec/invoices.json" }],
    operations: base.fixture.ops,
  });
  assert.equal(evaluateRules(writeSpec).some((item) => item.ruleId === "E26"), false);
});
