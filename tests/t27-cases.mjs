// T27 acceptance matrix: 79 upstream rule IDs, each with hit, adjacent-silent
// and evidence-invalid cases executed through the product entry harness.
// Expected outcomes are derived from docs/rules.md and the rule modules; actual
// results are asserted by tests/t27-acceptance.test.mjs.
// This file is a declarative fixture data table, not executable logic: the 79
// entries are kept in one file so each rule's hit/silent/invalid cases stay
// adjacent, which is why the 500-line source guideline is intentionally waived.

export const CWD = "/workspace/project";

export const read = (path, text, opts = {}) => ({ kind: "read", path, text, ...opts });
export const readError = (path, opts = {}) => ({
  kind: "read-error",
  path,
  text: opts.text ?? `ENOENT: no such file or directory, open '${CWD}/${path}'`,
  ...opts,
});
export const bash = (command, output, opts = {}) => ({
  kind: "bash",
  command,
  output,
  exitCode: opts.exitCode ?? 1,
  ...opts,
});
export const okBash = (command, output = "", opts = {}) => ({
  kind: "bash",
  command,
  output,
  exitCode: 0,
  isError: false,
  ...opts,
});
export const bashTimeout = (command, output, timeoutSeconds) => ({
  kind: "bash-timeout",
  command,
  output,
  timeoutSeconds,
});
export const edit = (path, before, after, opts = {}) => ({ kind: "edit", path, before, after, ...opts });
export const editFail = (path, oldText, newText, text, opts = {}) => ({
  kind: "edit-fail",
  path,
  oldText,
  newText,
  text,
  ...opts,
});
export const write = (path, content, opts = {}) => ({ kind: "write", path, content, ...opts });

export function readEdit(path, before, after, extraReads = [], opts = {}) {
  return [
    ...extraReads.map(([extraPath, text]) => read(extraPath, text)),
    read(path, before),
    edit(path, before, after, opts),
  ];
}

export function syntheticNodeReport({ pass = [], fail = [], padLines = 0, summaryFail } = {}) {
  const cases = [];
  for (const failure of fail) cases.push(failure);
  const lines = [];
  for (const name of pass) lines.push(`✔ ${name} (1ms)`);
  for (const failure of cases) lines.push(`✖ ${typeof failure === "string" ? failure : failure.name} (1ms)`);
  const total = pass.length + cases.length;
  const failCount = summaryFail ?? cases.length;
  lines.push(
    `ℹ tests ${total}`,
    "ℹ suites 0",
    `ℹ pass ${pass.length}`,
    `ℹ fail ${failCount}`,
    "ℹ cancelled 0",
    "ℹ skipped 0",
    "ℹ todo 0",
    "ℹ duration_ms 1",
  );
  if (cases.length > 0) {
    lines.push("", "✖ failing tests:", "");
    cases.forEach((failure, index) => {
      const item = typeof failure === "string" ? { name: failure, errorLine: "AssertionError [ERR_ASSERTION]: expected values" } : failure;
      const file = item.declaredPath ?? "tests/app.test.mjs";
      const block = [
        `test at ${file}:${index + 1}:1`,
        `✖ ${item.name} (1ms)`,
        `  ${item.errorLine ?? "AssertionError [ERR_ASSERTION]: expected values"}`,
      ];
      for (const frame of item.frames ?? []) {
        const source = frame.path.startsWith("/") ? `file://${frame.path}` : `file://${CWD}/${frame.path}`;
        block.push(`      at fn (${source}:${frame.line}:1)`);
      }
      for (let pad = 0; pad < padLines; pad += 1) block.push("  pad");
      block.push("");
      lines.push(...block);
    });
  }
  return `${lines.join("\n")}\n`;
}

const PYTEST_EMPTY = "collected 0 items\n\nno tests ran in 0.01s\n";
const PYTEST_FAILED = "FAILED tests/test_x.py::test_one - assert 1 == 2\n1 failed in 0.01s\n";
const PYTEST_FAIL_FULL = [
  "============================= test session starts ==============================",
  "collected 1 item",
  "",
  "tests/test_calc.py F                                                     [100%]",
  "",
  "=================================== FAILURES ===================================",
  "___________________________________ test_sum ___________________________________",
  "",
  "    def test_sum():",
  ">       assert sum(1, 2) == 4",
  "E       assert 3 == 4",
  "",
  "tests/test_calc.py:3: AssertionError",
  "=========================== short test summary info ============================",
  "FAILED tests/test_calc.py::test_sum - assert 3 == 4",
  "============================== 1 failed in 0.01s ===============================",
  "",
].join("\n");
const MYPY_UNTYPED = 'src/loader.py:8: error: Library stubs not installed for "yaml"  [import-untyped]\n';
const MYPY_NOT_FOUND = 'src/a.py:1: error: Cannot find implementation or library stub for module named "missing"  [import-not-found]\n';
const RUFF_INIT = "pkg/__init__.py:1:18: F401 `.api.Client` imported but unused\nFound 1 error.\n";
const RUFF_OTHER = "other.py:1:1: F401 `x` imported but unused\nFound 1 error.\n";
const UV_CHECK = "error: The lockfile at `uv.lock` needs to be updated, but `--check` was provided.\n";
const UV_LOCKED = "error: The lockfile at `uv.lock` needs to be updated, but `--locked` was provided.\n";
const PNPM_ROOT =
  "ERR_PNPM_ADDING_TO_ROOT Running this command will add the dependency to the workspace root, which might not be what you want - if you really meant it, make it explicit by running this command again with the -w flag (or --workspace-root).\n";
const PNPM_FROZEN =
  'ERR_PNPM_OUTDATED_LOCKFILE Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with package.json\n';
const GO_DRIFT = "go: updates to go.mod needed; to update it:\n\tgo mod tidy\n";
const GO_COMPILE = "# example.com/app\n./main.go:3:1: syntax error: unexpected EOF\n";
const CARGO_DRIFT = "error: cannot update the lock file /work/Cargo.lock because --locked was passed to prevent this\n";
const CARGO_MISSING_LOCK = "error: cannot create the lock file /work/Cargo.lock because --locked was passed to prevent this\n";
const MIX_MISMATCH =
  "Unchecked dependencies for environment test:\n* jason (Hex package)\n" +
  '  lock mismatch: the dependency is out of date. To fetch locked version run "mix deps.get"\n';
const MIX_NOT_DOWNLOADED = "Unchecked dependencies for environment test:\n* jason (Hex package)\n  the dependency is not available\n";
const ELIXIR_PATH = "apps/shop/test/export_test.exs";
const ELIXIR_PATH_MISSING = `Paths given to "mix test" did not match any directory/file: ${ELIXIR_PATH}\n`;
const PRISMA_SHADOW = "Error: P3006\nMigration failed to apply cleanly to the shadow database.\nError: P3018\nA migration failed to apply.\n";
const PRISMA_P3018 = "Error: P3018\nA migration failed to apply. New migrations cannot be applied before the error is recovered from.\n";
const PRISMA_P3009 = "Error: P3009\nmigrate found failed migrations in the target database, new migrations will not be applied.\n";
const PRISMA_P3006 = "Error: P3006\nshadow database replay failed\n";
const DJANGO_CONFLICT = "CommandError: Conflicting migrations detected; multiple leaf nodes in the migration graph: (0042_delivery, 0042_status in orders).\n";
const RAILS_PENDING =
  "ActiveRecord::PendingMigrationError: Migrations are pending. To resolve this issue, run:\n\tbin/rails db:migrate RAILS_ENV=test\n";
const RAILS_IRREVERSIBLE = "rails aborted!\nActiveRecord::IrreversibleMigration: original route labels cannot be recovered\n";
const NEXT_HOOK = "You're importing a component that needs `useState`. This React hook only works in a client component.\n";
const EXPO_MISMATCH = "The following packages should be updated for best compatibility with the installed expo version:\n  react-native@0.80.0 - expected version: 0.79.5\n";
const FLUTTER_ASYNC = "   info • Avoid using context across async gaps • lib/picker.dart:52:11 • use_build_context_synchronously\n";
const COMPOSE_STOPPED_WORKER = 'service "worker" is not running\n';
const COMPOSE_STOPPED_API = 'service "api" is not running\n';
const TERRAFORM_STALE = "\n╷\n│ Error: Saved plan is stale\n│ \n│ The given plan file can no longer be applied.\n╵\n";
const TERRAFORM_LOCK =
  "\n╷\n│ Error: Error acquiring the state lock\n│ \n│ Error message: resource temporarily unavailable\n│ Lock Info:\n│   ID: a204\n╵\n";
const GIT_PUSH_FETCH_FIRST =
  "To example\n ! [rejected]        topic -> topic (fetch first)\nerror: failed to push some refs to 'example'\n";

const TS_PACKAGE = JSON.stringify({ devDependencies: { typescript: "^5.9.0" } });
const CARGO_TOML = '[package]\nname = "demo"\nversion = "0.1.0"\n';
const RUST_RESULT_FN = 'fn decode(input: &str) -> Result<u32, Error> {\n    Ok(input.parse()?)\n}\n';
const REACT_PACKAGE = JSON.stringify({ dependencies: { react: "^19.0.0" } });
const REACT_HOOK_BEFORE = [
  "import React, { useEffect } from 'react';",
  "function Row({ item }) {",
  "  useEffect(() => { run(item); }, []);",
  "  return null;",
  "}",
  "",
].join("\n");
const NEXT_PACKAGE = JSON.stringify({ dependencies: { next: "^16.0.0" } });
const NEXT_PAGE_BEFORE = [
  "import { cookies } from 'next/headers';",
  "export default async function Orders() {",
  "  return cookies();",
  "}",
  "",
].join("\n");
const ANGULAR_PACKAGE = JSON.stringify({ dependencies: { "@angular/core": "^19.0.0" } });
const ANGULAR_PANEL = `import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";
@Component({
  standalone: false,
  selector: "app-panel",
  template: "<form></form>",
})
export class PanelComponent {}
`;
const ANGULAR_STANDALONE = `import { Component } from "@angular/core";
import { FormsModule } from "@angular/forms";
@Component({
  standalone: true,
  selector: "app-standalone",
  template: "<form></form>",
})
export class StandalonePanel {}
`;
const VUE_PACKAGE = JSON.stringify({ dependencies: { vue: "^3.5.0" } });
const vueComponent = (body) => `<script setup lang="ts">
const props = defineProps<{ rows: Row[] }>();
${body}
</script>
<template><div v-for="row in props.rows" :key="row.id">{{ row.id }}</div></template>
`;
const CONVEX_PACKAGE = JSON.stringify({ dependencies: { convex: "^1.20.0" } });
const CONVEX_ORDER = `import { v } from "convex/values";
import { query } from "./_generated/server";
export const order = query({ handler: async (ctx) => null });
`;
const VALDI_PACKAGE = JSON.stringify({ dependencies: { valdi_core: "*", react: "^19" } });
const VALDI_COUNTER = `import { Component } from "valdi_core/src/Component";
import { useState } from "react";
export class Badge extends Component {
  onRender() {}
}
export function Counter() {
  const count = 0;
  return <label>{count}</label>;
}
`;
const TAILWIND_V4_PACKAGE = JSON.stringify({
  devDependencies: { tailwindcss: "^4.1", "@tailwindcss/cli": "4.1.0" },
  scripts: { "build:css": "npx @tailwindcss/cli -i ./src/input.css -o public/app.css --minify" },
});
const TAILWIND_V3_PACKAGE = JSON.stringify({
  dependencies: { tailwindcss: "^3.4" },
  scripts: { watch: "npx tailwindcss -i ./src/input.css -o public/app.css --watch" },
});
const TAILWIND_V4_CSS = '@import "tailwindcss";\n@config "../theme.cjs";\n@theme { --color-wave: #123abc; }\n';
const EXPO_PKG_BEFORE = `${JSON.stringify(
  {
    name: "mobile",
    dependencies: { expo: "~55.0.0", "react-native": "0.83.1", "expo-camera": "~17.0.0" },
  },
  null,
  2,
)}\n`;
const COMPOSE_STATE_BEFORE = `package com.example.shop

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf

@Composable
fun CartScreen() {
    val title = "Cart"
}
`;
const SWIFT_BEFORE = `import SwiftUI

struct CartView: View {
    @StateObject private var model = CartModel()

    var body: some View {
        Text("Cart")
    }
}
`;
const FLUTTER_GENERATED_BASE =
  "// GENERATED CODE - DO NOT MODIFY BY HAND\npart of 'receipt.dart';\n\nReceipt _$ReceiptFromJson(Map<String, dynamic> json) =>\n    Receipt(json['code'] as String);\n";
const GO_GENERATED_FILE = [
  "// Code generated by wiregen. DO NOT EDIT.",
  "package api",
  "",
  "type Bill struct {",
  "\tCents int32",
  "}",
  "",
].join("\n");
const PRISMA_PACKAGE = JSON.stringify({ devDependencies: { prisma: "^6.0.0", "@prisma/client": "^6.0.0" } });
const PRISMA_SCHEMA = [
  "generator client {",
  '  provider = "prisma-client-js"',
  "}",
  "",
  "datasource db {",
  '  provider = "postgresql"',
  '  url      = env("DATABASE_URL")',
  "}",
  "",
  "model User {",
  "  id    Int    @id @default(autoincrement())",
  "  email String @unique",
  "  // owner note",
  "}",
  "",
].join("\n");
const PRISMA_OUTPUT_SCHEMA = [
  "generator client {",
  '  provider = "prisma-client-js"',
  '  output   = "../src/generated/prisma"',
  "}",
  "",
  "datasource db {",
  '  provider = "postgresql"',
  '  url      = env("DATABASE_URL")',
  "}",
  "",
  "model User {",
  "  id    Int    @id @default(autoincrement())",
  "  email String @unique",
  "}",
  "",
].join("\n");
const PRISMA_GENERATED = [
  "/* !!! This is code generated by Prisma. Do not edit directly. !!! */",
  "export type UserEmail = string;",
  'export const user = { email: "" };',
  "",
].join("\n");
const OPENAPI_PACKAGE = JSON.stringify({ devDependencies: { "@openapitools/openapi-generator-cli": "^7.14.0" } });
const OPENAPI_CONFIG = JSON.stringify({
  "generator-cli": {
    version: "7.14.0",
    generators: {
      billing: { generatorName: "typescript-fetch", inputSpec: "./spec/invoices.json", output: "client" },
    },
  },
});
const OPENAPI_SPEC = [
  "{",
  '  "openapi": "3.0.3",',
  '  "info": {',
  '    "title": "Invoice service",',
  '    "version": "1"',
  "  },",
  '  "paths": {',
  '    "/invoices": {',
  '      "get": {}',
  "    }",
  "  },",
  '  "components": {',
  '    "schemas": {',
  '      "Invoice": {',
  '        "type": "object",',
  '        "properties": {',
  '          "total": { "type": "number" }',
  "        }",
  "      }",
  "    }",
  "  }",
  "}",
  "",
].join("\n");
const OPENAPI_FILES = ".openapi-generator/VERSION\nmodels/Invoice.ts\nmodels/index.ts\n";
const OPENAPI_BINDING = [
  "/* tslint:disable */",
  "/* eslint-disable */",
  "/**",
  " * Invoice service",
  " * NOTE: This class is auto generated by OpenAPI Generator (https://openapi-generator.tech).",
  " * https://openapi-generator.tech",
  " * Do not edit the class manually.",
  " */",
  "export interface Invoice { total?: number; }",
  "",
].join("\n");
const GENERIC_PACKAGE = JSON.stringify({ name: "demo", type: "module", scripts: { codegen: "node scripts/gen-client.mjs" } });
const GENERIC_GENERATOR = [
  "import { readFileSync, writeFileSync } from 'node:fs';",
  "const schemaUrl = new URL('../schema/routes.json', import.meta.url);",
  "const outUrl = new URL('../src/generated/client.mjs', import.meta.url);",
  "const raw = readFileSync(schemaUrl, 'utf8');",
  "writeFileSync(outUrl, '// @generated DO NOT EDIT\\nexport const routes = ' + raw);",
].join("\n");
const GENERIC_TARGET = '// @generated DO NOT EDIT\nexport const routes = {"routes":["/health"]};\n';
const DJANGO_MANAGE = "from django.core.management import execute_from_command_line\n";
const DJANGO_MODELS = "from django.db import models\n\nclass Order(models.Model):\n    name = models.CharField(max_length=50)\n";
const DJANGO_MIGRATION = [
  "from django.db import migrations, models",
  "",
  "",
  "class Migration(migrations.Migration):",
  "",
  "    dependencies = [",
  '        ("shop", "0006_add"),',
  "    ]",
  "",
  "    operations = [",
  "    ]",
  "",
].join("\n");
const RAILS_GEMFILE = 'source "https://rubygems.org"\ngem "rails", "~> 7.1"\n';
const RAILS_MIGRATION_UP = "class Cleanup < ActiveRecord::Migration[7.1]\n  def up\n  end\nend\n";
const RAILS_SCHEMA = [
  "# This file is auto-generated from the current state of the database. Instead",
  "# of editing this file, please use the migrations feature of Active Record to",
  "# incrementally modify your database, and then regenerate this schema definition.",
  "",
  "ActiveRecord::Schema[7.1].define(version: 2024_0101_000000) do",
  '  create_table "items", force: :cascade do |t|',
  '    t.string "sku", null: false',
  '    t.datetime "created_at", null: false',
  "  end",
  "",
  '  add_index "items", ["sku"], unique: true',
  "end",
  "",
].join("\n");
const UV_PROJECT = '[project]\nname = "receipts"\nversion = "0.1.0"\ndependencies = ["taxcalc==2.7.1"]\n';
const UV_LOCK = [
  "version = 1",
  "revision = 2",
  "",
  "[[package]]",
  'name = "taxcalc"',
  'version = "2.7.0"',
  'source = { registry = "https://packages.example.org/simple" }',
  "",
].join("\n");
const PNPM_LOCK = "lockfileVersion: '9.0'\nimporters:\n  .: {}\n";
const PNPM_MANIFEST = '{"name":"app","packageManager":"pnpm@9.15.0"}\n';
const GRADLE_SHA_A = "a".repeat(64);
const GRADLE_SHA_B = "b".repeat(64);
const GRADLE_PATH = "shop/gradle/wrapper/gradle-wrapper.properties";
const gradleProperties = (archive, sum, host = "mirror.example:8443") => {
  const lines = [`distributionUrl=https\\://${host}/dists/${archive}`];
  if (sum !== undefined) lines.push(`distributionSha256Sum=${sum}`);
  return `${lines.join("\n")}\n`;
};
const composeYaml = (portLine) =>
  ["services:", "  api:", "    image: example/api:dev", "    ports:", `      - ${portLine}`, "  worker:", "    image: example/worker:dev", ""].join("\n");
const tfResource = (type, name) => `resource "${type}" "${name}" {\n  input = "batch"\n}\n`;
const ROUTE_BEFORE = [
  'router.get("/api/orders/:id", (req, res) => {',
  "  const id = req.params.id;",
  "  res.json({ id, total: 100 });",
  "});",
  "",
].join("\n");
const ROUTE_AFTER = ROUTE_BEFORE.replace("total: 100", "amount: 100");
const CLIENT_OLD = [
  "export async function loadOrder(id: string) {",
  "  const res = await fetch(`/api/orders/${id}`);",
  "  const data = await res.json();",
  "  return data.total;",
  "}",
  "",
].join("\n");
const CLIENT_SYNCED = CLIENT_OLD.replace("data.total", "data.amount");
const PUBLISH_BEFORE = [
  'import { bus } from "./bus";',
  "export function publishOrder(order: { id: string; total: number }) {",
  '  bus.emit("order.created", { id: order.id, total: order.total });',
  "}",
  "",
].join("\n");
const PUBLISH_AFTER = PUBLISH_BEFORE.replace("{ id: order.id, total: order.total }", "{ id: order.id, amount: order.total }");
const SUBSCRIBER_OLD = [
  'import { bus } from "../events/bus";',
  'bus.on("order.created", (event) => {',
  "  const total = event.total;",
  "  return total;",
  "});",
  "",
].join("\n");
const SUBSCRIBER_SYNCED = SUBSCRIBER_OLD.replace("event.total", "event.amount");
const SCHEMA_BEFORE = ["CREATE TABLE orders (", "  id INTEGER PRIMARY KEY,", "  total INTEGER NOT NULL,", "  status TEXT", ");", ""].join("\n");
const SCHEMA_AFTER = SCHEMA_BEFORE.replace("total INTEGER NOT NULL", "amount INTEGER NOT NULL");
const QUERY_OLD = [
  'import { db } from "./client";',
  "export async function loadOrder(id: number) {",
  '  const row = await db.query("SELECT total FROM orders WHERE id = ?", [id]);',
  "  return row;",
  "}",
  "",
].join("\n");
const QUERY_SYNCED = QUERY_OLD.replace("SELECT total", "SELECT amount");
const ERRORS_BEFORE = `export class QuotaError extends Error {
  constructor(message) {
    super(message);
    this.name = "QuotaError";
    this.code = "E_QUOTA";
  }
}

export class LimitError extends Error {
  constructor(message) {
    super(message);
    this.name = "LimitError";
    this.code = "E_LIMIT";
  }
}
`;
const QUOTA_BEFORE = `import { QuotaError } from "./errors.mjs";

export function consumeToken(n) {
  if (n <= 0) throw new QuotaError("empty");
  return n - 1;
}
`;
const QUOTA_AFTER = `import { LimitError } from "./errors.mjs";

export function consumeToken(n) {
  if (n <= 0) throw new LimitError("empty");
  return n - 1;
}
`;
const HANDLER = `import { consumeToken } from "./quota.mjs";
import { QuotaError } from "./errors.mjs";

export function handle(n) {
  try {
    return consumeToken(n);
  } catch (err) {
    if (err instanceof QuotaError && err.code === "E_QUOTA") return 429;
    throw err;
  }
}
`;
const SUMMARY_BEFORE = `export function buildSummary(items) {
  return { total: items.length, count: items.length };
}
`;
const SUMMARY_AFTER = `export function buildSummary(items) {
  return { count: items.length };
}
`;
const SUMMARY_ADD = `export function buildSummary(items) {
  return { total: items.length, count: items.length, currency: "USD" };
}
`;
const CART = `import { buildSummary } from "./summary.mjs";

export function totalOf(items) {
  const summary = buildSummary(items);
  return summary.total;
}
`;
const WIRE_BEFORE = `export function summarize(tags) {
  return { tags: [...tags], total: 10 };
}
`;
const WIRE_AFTER = `export function summarize(tags) {
  return { tags: new Set(tags), total: BigInt(10) };
}
`;
const WIRE_API = `import { summarize } from "./summary.mjs";

export function respond(tags) {
  return JSON.stringify(summarize(tags));
}
`;
const RETRY_BEFORE = ["export async function deliverOrder(db, order) {", "  await db.insert(order);", "}", ""].join("\n");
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
const LOCK_BEFORE = ["export async function withLock(lock, run) {", "  await lock.acquire();", "  await run();", "  await lock.release();", "}", ""].join("\n");
const LOCK_AFTER = [
  "export async function withLock(lock, run) {",
  "  await lock.acquire();",
  "  if (!run) return;",
  "  await run();",
  "  await lock.release();",
  "}",
  "",
].join("\n");
const LOCK_SAFE_AFTER = [
  "export async function withLock(lock, run) {",
  "  await lock.acquire();",
  "  await run();",
  "  await lock.release();",
  "  return;",
  "}",
  "",
].join("\n");
const DEFAULTS_FILE = "export const DEFAULT_POLICY = {\n  mode: 'strict',\n  tags: ['core'],\n};\nexport const SESSION_CACHE = new Map();\n";
const POLICY_BEFORE = `import { DEFAULT_POLICY } from '../config/defaults.mjs';

export function applyTenantPolicy(tag) {
  const cfg = { ...DEFAULT_POLICY };
  return cfg;
}
`;
const POLICY_AFTER = POLICY_BEFORE.replace("  return cfg;\n", "  cfg.tags.push(tag);\n  return cfg;\n");
const POLICY_COPY_AFTER = POLICY_BEFORE.replace(
  "  const cfg = { ...DEFAULT_POLICY };",
  "  const cfg = { ...DEFAULT_POLICY, tags: [...DEFAULT_POLICY.tags] };",
).replace("  return cfg;\n", "  cfg.tags.push(tag);\n  return cfg;\n");
const SPEND_BEFORE = `export async function spend(walletRepo, fraudClient, userId, amount) {
  const acct = await walletRepo.getAccount(userId);
  if (!acct || acct.balance < amount) throw new Error('insufficient');
  return acct;
}
`;
const SPEND_AFTER = SPEND_BEFORE.replace(
  "  return acct;\n",
  "  await fraudClient.verify(userId, amount);\n  await walletRepo.saveAccount(userId, { ...acct, balance: acct.balance - amount });\n  return acct;\n",
);
const SPEND_SYNC_AFTER = SPEND_BEFORE.replace(
  "  return acct;\n",
  "  walletRepo.saveAccountSync(userId, { ...acct, balance: acct.balance - amount });\n  return acct;\n",
);

export const T27_CASES = [
  // ---------------------------------------------------------------- F (24)
  {
    id: "F01", upstreamId: "missing-path", group: "F", module: "src/rules/missing-path.ts", ticket: "T03",
    hit: {
      input: "read src/pay.ts then read missing src/payy.ts",
      turns: [read("src/pay.ts", "export const price = (n) => n * 2;\n"), readError("src/payy.ts")],
      hintIncludes: ["src/pay.ts", "未重新检查", "不确认仍存在"],
    },
    silent: {
      input: "read src/pay.ts then read missing src/payy.mjs (different extension)",
      turns: [read("src/pay.ts", "export const price = (n) => n * 2;\n"), readError("src/payy.mjs")],
    },
    invalid: {
      input: "read src/pay.ts then read src/payy.ts with isError:false (no native failure)",
      turns: [read("src/pay.ts", "export const price = (n) => n * 2;\n"), readError("src/payy.ts", { isError: false })],
    },
  },
  {
    id: "F02", upstreamId: "shell-output-compact", group: "F", module: "src/rules/shell-output-compact.ts", ticket: "T04",
    hit: {
      input: "node --test many.test.mjs with 9 failures in two categories over 120 lines",
      turns: [
        bash("node --test many.test.mjs", syntheticNodeReport({
          fail: [
            ...Array.from({ length: 8 }, (_, i) => ({ name: `assert ${i}`, errorLine: "AssertionError [ERR_ASSERTION]: expected values" })),
            { name: "parse", errorLine: "Error: boom" },
          ],
          padLines: 10,
        })),
      ],
      hintIncludes: ["输出内 9 处失败", "AssertionError ×8", "Error ×1"],
    },
    silent: {
      input: "node --test single.test.mjs with one failure category only",
      turns: [
        bash("node --test single.test.mjs", syntheticNodeReport({
          fail: Array.from({ length: 8 }, (_, i) => ({ name: `assert ${i}`, errorLine: "AssertionError [ERR_ASSERTION]: expected values" })),
          padLines: 10,
        })),
      ],
    },
    invalid: {
      input: "node --test many.test.mjs with detail count 9 but summary fail 8 (inconsistent report)",
      turns: [
        bash("node --test many.test.mjs", syntheticNodeReport({
          fail: [
            ...Array.from({ length: 8 }, (_, i) => ({ name: `assert ${i}`, errorLine: "AssertionError [ERR_ASSERTION]: expected values" })),
            { name: "parse", errorLine: "Error: boom" },
          ],
          padLines: 10,
          summaryFail: 8,
        })),
      ],
    },
  },
  {
    id: "F03", upstreamId: "pytest-empty-selection", group: "F", module: "src/rules/pytest-empty-selection.ts", ticket: "T01",
    hit: {
      input: "pytest exit 5 with collected 0 items",
      turns: [bash("pytest", PYTEST_EMPTY, { exitCode: 5 })],
      hintIncludes: ["pytest 退出码 5", "零选中"],
    },
    silent: {
      input: "pytest exit 1 with assertion failure",
      turns: [bash("pytest fail", PYTEST_FAILED, { exitCode: 1 })],
    },
    invalid: {
      input: "pytest empty-selection output but exit code 0",
      turns: [bash("pytest", PYTEST_EMPTY, { exitCode: 0, isError: false })],
    },
  },
  {
    id: "F04", upstreamId: "mypy-untyped-import", group: "F", module: "src/rules/mypy-untyped-import.ts", ticket: "T05",
    hit: {
      input: "mypy src reporting [import-untyped]",
      turns: [bash("mypy src", MYPY_UNTYPED, { exitCode: 1 })],
      hintIncludes: ["mypy 报告 import-untyped"],
    },
    silent: {
      input: "mypy missing module [import-not-found]",
      turns: [bash("mypy missing", MYPY_NOT_FOUND, { exitCode: 1 })],
    },
    invalid: {
      input: "mypy src inside compound shell command",
      turns: [bash("mypy src && echo done", MYPY_UNTYPED, { exitCode: 1 })],
    },
  },
  {
    id: "F05", upstreamId: "ruff-package-export", group: "F", module: "src/rules/ruff-package-export.ts", ticket: "T05",
    hit: {
      input: "ruff check pkg reporting F401 in pkg/__init__.py",
      turns: [bash("ruff check pkg", RUFF_INIT, { exitCode: 1 })],
      hintIncludes: ["ruff 检查退出 1", "__init__.py"],
    },
    silent: {
      input: "ruff check other reporting F401 in other.py",
      turns: [bash("ruff check other", RUFF_OTHER, { exitCode: 1 })],
    },
    invalid: {
      input: "ruff check --fix pkg (write mode is not pure read)",
      turns: [bash("ruff check --fix pkg", RUFF_INIT, { exitCode: 1 })],
    },
  },
  {
    id: "F06", upstreamId: "uv-lock-stale", group: "F", module: "src/rules/uv-lock-stale.ts", ticket: "T05",
    hit: {
      input: "uv lock --check with --check lockfile diagnostic",
      turns: [bash("uv lock --check", UV_CHECK, { exitCode: 1 })],
      hintIncludes: ["uv.lock 已过期", "--check"],
    },
    silent: {
      input: "uv sync --offline with --locked diagnostic (flag mismatch)",
      turns: [bash("uv sync --offline", UV_LOCKED, { exitCode: 1 })],
    },
    invalid: {
      input: "uv lock --check --help with same diagnostic",
      turns: [bash("uv lock --check --help", UV_CHECK, { exitCode: 1 })],
    },
  },
  {
    id: "F07", upstreamId: "pnpm-workspace-root", group: "F", module: "src/rules/pnpm-workspace-root.ts", ticket: "T05",
    hit: {
      input: "pnpm add yaml reporting ERR_PNPM_ADDING_TO_ROOT",
      turns: [bash("pnpm add yaml", PNPM_ROOT, { exitCode: 1 })],
      hintIncludes: ["ERR_PNPM_ADDING_TO_ROOT", "工作区根"],
    },
    silent: {
      input: "pnpm add network failing with ERR_PNPM_FETCH_404",
      turns: [bash("pnpm add network", "Error: ERR_PNPM_FETCH_404 GET https://registry.example/yaml: Not Found - 404\n", { exitCode: 1 })],
    },
    invalid: {
      input: "pnpm add -w yaml (explicit workspace-root flag)",
      turns: [bash("pnpm add -w yaml", PNPM_ROOT, { exitCode: 1 })],
    },
  },
  {
    id: "F08", upstreamId: "pnpm-frozen-install", group: "F", module: "src/rules/pnpm-frozen-install.ts", ticket: "T05",
    hit: {
      input: "pnpm install --frozen-lockfile reporting ERR_PNPM_OUTDATED_LOCKFILE",
      turns: [bash("pnpm install --frozen-lockfile", PNPM_FROZEN, { exitCode: 1 })],
      hintIncludes: ["ERR_PNPM_OUTDATED_LOCKFILE", "锁文件"],
    },
    silent: {
      input: "pnpm install network failure (ERR_PNPM_NETWORK_REQUEST_FAILED)",
      turns: [bash("pnpm install networkfailed", "Error: ERR_PNPM_NETWORK_REQUEST_FAILED request to https://registry.example failed\n", { exitCode: 1 })],
    },
    invalid: {
      input: "pnpm install --no-frozen-lockfile (lock check disabled)",
      turns: [bash("pnpm install --no-frozen-lockfile", PNPM_FROZEN, { exitCode: 1 })],
    },
  },
  {
    id: "F09", upstreamId: "go-module-drift", group: "F", module: "src/rules/go-module-drift.ts", ticket: "T06",
    hit: {
      input: "go test ./... reporting updates to go.mod needed",
      turns: [bash("go test ./...", GO_DRIFT, { exitCode: 1 })],
      hintIncludes: ["go.mod", "更新"],
    },
    silent: {
      input: "go build ./... reporting ordinary compile error",
      turns: [bash("go build ./...", GO_COMPILE, { exitCode: 1 })],
    },
    invalid: {
      input: "go test ./... piped through cat",
      turns: [bash("set -o pipefail; go test ./... | cat", GO_DRIFT, { exitCode: 1 })],
    },
  },
  {
    id: "F10", upstreamId: "rust-lock-drift", group: "F", module: "src/rules/rust-lock-drift.ts", ticket: "T06",
    hit: {
      input: "cargo test --workspace --locked refusing to update existing Cargo.lock",
      turns: [bash("cargo test --workspace --locked", CARGO_DRIFT, { exitCode: 101 })],
      hintIncludes: ["Cargo.lock", "--locked"],
    },
    silent: {
      input: "cargo build --locked with missing lock file",
      turns: [bash("cargo build --locked", CARGO_MISSING_LOCK, { exitCode: 101 })],
    },
    invalid: {
      input: "cargo test --locked piped through cat",
      turns: [bash("set -o pipefail; cargo test --locked | cat", CARGO_DRIFT, { exitCode: 101 })],
    },
  },
  {
    id: "F11", upstreamId: "elixir-lock-mismatch", group: "F", module: "src/rules/elixir-lock-mismatch.ts", ticket: "T06",
    hit: {
      input: "mix test with dependency lock mismatch entry",
      turns: [bash("mix test", MIX_MISMATCH, { exitCode: 1 })],
      hintIncludes: ["Mix", "mix.lock 不一致"],
    },
    silent: {
      input: "mix test with dependency not available (not lock mismatch)",
      turns: [bash("mix test --only slow", MIX_NOT_DOWNLOADED, { exitCode: 1 })],
    },
    invalid: {
      input: "mix test lock mismatch inside compound command",
      turns: [bash("mix test && echo done", MIX_MISMATCH, { exitCode: 1 })],
    },
  },
  {
    id: "F12", upstreamId: "elixir-test-path", group: "F", module: "src/rules/elixir-test-path.ts", ticket: "T06",
    hit: {
      input: "mix test with one literal path matching unmatched-path error",
      turns: [bash(`mix test ${ELIXIR_PATH}`, ELIXIR_PATH_MISSING, { exitCode: 1 })],
      hintIncludes: ["唯一字面路径", "未匹配路径"],
    },
    silent: {
      input: "mix test --only slow (tag filter, no literal path)",
      turns: [bash("mix test --only slow", ELIXIR_PATH_MISSING, { exitCode: 1 })],
    },
    invalid: {
      input: "mix test ../test/export_test.exs (path traversal outside project)",
      turns: [bash("mix test ../test/export_test.exs", `Paths given to "mix test" did not match any directory/file: ../test/export_test.exs\n`, { exitCode: 1 })],
    },
  },
  {
    id: "F13", upstreamId: "prisma-shadow-database", group: "F", module: "src/rules/prisma-shadow-database.ts", ticket: "T07",
    hit: {
      input: "npx --no-install prisma migrate dev with P3006 (nested P3018)",
      turns: [bash("npx --no-install prisma migrate dev", PRISMA_SHADOW, { exitCode: 1 })],
      hintIncludes: ["P3006", "影子库"],
    },
    silent: {
      input: "prisma migrate deploy with P3006 only (not dev migrate)",
      turns: [bash("prisma migrate deploy", PRISMA_P3006, { exitCode: 1 })],
    },
    invalid: {
      input: "prisma migrate dev P3006 with exit code 0",
      turns: [bash("prisma migrate dev", PRISMA_SHADOW, { exitCode: 0, isError: false })],
    },
  },
  {
    id: "F14", upstreamId: "prisma-failed-migration", group: "F", module: "src/rules/prisma-failed-migration.ts", ticket: "T07",
    hit: {
      input: "prisma migrate deploy reporting P3018",
      turns: [bash("prisma migrate deploy", PRISMA_P3018, { exitCode: 1 })],
      hintIncludes: ["P3018", "迁移"],
    },
    silent: {
      input: "prisma migrate deploy reporting P3006 only (excluded)",
      turns: [bash("prisma migrate deploy", PRISMA_P3006, { exitCode: 1 })],
    },
    invalid: {
      input: "prisma migrate status --help with P3009 diagnostic",
      turns: [bash("prisma migrate status --help", PRISMA_P3009, { exitCode: 1 })],
    },
  },
  {
    id: "F15", upstreamId: "django-migration-conflict", group: "F", module: "src/rules/django-migration-conflict.ts", ticket: "T07",
    hit: {
      input: "python3 manage.py makemigrations reporting multiple leaf nodes",
      turns: [bash("python3 manage.py makemigrations", DJANGO_CONFLICT, { exitCode: 1 })],
      hintIncludes: ["多个叶节点", "迁移图"],
    },
    silent: {
      input: "python manage.py runserver with same text",
      turns: [bash("python manage.py runserver", DJANGO_CONFLICT, { exitCode: 1 })],
    },
    invalid: {
      input: "python manage.py makemigrations --help with same text",
      turns: [bash("python manage.py makemigrations --help", DJANGO_CONFLICT, { exitCode: 1 })],
    },
  },
  {
    id: "F16", upstreamId: "rails-pending-migration", group: "F", module: "src/rules/rails-pending-migration.ts", ticket: "T07",
    hit: {
      input: "bin/rails test blocked by pending migrations",
      turns: [bash("bin/rails test", RAILS_PENDING, { exitCode: 1 })],
      hintIncludes: ["待处理迁移", "Rails"],
    },
    silent: {
      input: "rails db:migrate with pending migration text",
      turns: [bash("rails db:migrate", RAILS_PENDING, { exitCode: 1 })],
    },
    invalid: {
      input: "rails test --help with pending migration text",
      turns: [bash("rails test --help", RAILS_PENDING, { exitCode: 1 })],
    },
  },
  {
    id: "F17", upstreamId: "rails-irreversible", group: "F", module: "src/rules/rails-irreversible.ts", ticket: "T07",
    hit: {
      input: "rails db:rollback reporting ActiveRecord::IrreversibleMigration",
      turns: [bash("rails db:rollback", RAILS_IRREVERSIBLE, { exitCode: 1 })],
      hintIncludes: ["IrreversibleMigration", "不可逆"],
    },
    silent: {
      input: "rails db:migrate with IrreversibleMigration text",
      turns: [bash("rails db:migrate", RAILS_IRREVERSIBLE, { exitCode: 1 })],
    },
    invalid: {
      input: "rails db:rollback --help with same text",
      turns: [bash("rails db:rollback --help", RAILS_IRREVERSIBLE, { exitCode: 1 })],
    },
  },
  {
    id: "F18", upstreamId: "next-client-hook", group: "F", module: "src/rules/next-client-hook.ts", ticket: "T08",
    hit: {
      input: "next build reporting client hook in server component",
      turns: [bash("next build", NEXT_HOOK, { exitCode: 1 })],
      hintIncludes: ["Next.js", "客户端 Hook"],
    },
    silent: {
      input: "next build plain-hook ordinary mention",
      turns: [bash("next build plain-hook", "Detected useState in a server component but no Next client hook error.\n", { exitCode: 1 })],
    },
    invalid: {
      input: "next build --help with same diagnostic",
      turns: [bash("next build --help", NEXT_HOOK, { exitCode: 1 })],
    },
  },
  {
    id: "F19", upstreamId: "expo-dependency-mismatch", group: "F", module: "src/rules/expo-dependency-mismatch.ts", ticket: "T08",
    hit: {
      input: "expo install --check reporting react-native version mismatch",
      turns: [bash("expo install --check", EXPO_MISMATCH, { exitCode: 1 })],
      hintIncludes: ["Expo", "版本"],
    },
    silent: {
      input: "expo install ordinary ERESOLVE failure",
      turns: [bash("expo install", "npm ERR! code ERESOLVE\nnpm ERR! unable to resolve dependency tree\n", { exitCode: 1 })],
    },
    invalid: {
      input: "expo install --help with mismatch text",
      turns: [bash("expo install --help", EXPO_MISMATCH, { exitCode: 1 })],
    },
  },
  {
    id: "F20", upstreamId: "flutter-async-context", group: "F", module: "src/rules/flutter-async-context.ts", ticket: "T08",
    hit: {
      input: "flutter analyze reporting use_build_context_synchronously with location",
      turns: [bash("flutter analyze", FLUTTER_ASYNC, { exitCode: 1 })],
      hintIncludes: ["use_build_context_synchronously"],
    },
    silent: {
      input: "flutter analyze ordinary mention without location",
      turns: [bash("flutter analyze --ordinary-mention", "Discussion of use_build_context_synchronously\n", { exitCode: 1 })],
    },
    invalid: {
      input: "flutter analyze --help with same diagnostic",
      turns: [bash("flutter analyze --help", FLUTTER_ASYNC, { exitCode: 1 })],
    },
  },
  {
    id: "F21", upstreamId: "compose-stopped-service", group: "F", module: "src/rules/compose-stopped-service.ts", ticket: "T09",
    hit: {
      input: "docker compose exec target worker matches stopped service worker",
      turns: [bash("docker compose -f compose.yml -p shop exec -T worker ls /tmp", COMPOSE_STOPPED_WORKER, { exitCode: 1 })],
      hintIncludes: ["worker", "未运行"],
    },
    silent: {
      input: "docker compose exec web but error names api (different service)",
      turns: [bash("docker compose exec web ls", COMPOSE_STOPPED_API, { exitCode: 1 })],
    },
    invalid: {
      input: "docker compose exec api inside compound command",
      turns: [bash("docker compose exec api ls && echo done", COMPOSE_STOPPED_API, { exitCode: 1 })],
    },
  },
  {
    id: "F22", upstreamId: "terraform-stale-plan", group: "F", module: "src/rules/terraform-stale-plan.ts", ticket: "T09",
    hit: {
      input: "terraform apply saved.tfplan reporting Saved plan is stale",
      turns: [bash("terraform apply approved.tfplan", TERRAFORM_STALE, { exitCode: 1 })],
      hintIncludes: ["保存的计划已过期", "Terraform"],
    },
    silent: {
      input: "terraform apply corrupt.tfplan reporting corrupt plan",
      turns: [bash("terraform apply -input=false corrupt.tfplan", "Error: Saved plan file is corrupt\n", { exitCode: 1 })],
    },
    invalid: {
      input: "terraform apply approved.tfplan --help with stale text",
      turns: [bash("terraform apply approved.tfplan --help", TERRAFORM_STALE, { exitCode: 1 })],
    },
  },
  {
    id: "F23", upstreamId: "terraform-state-lock", group: "F", module: "src/rules/terraform-state-lock.ts", ticket: "T09",
    hit: {
      input: "terraform -chdir=infra/eu plan -out=preview acquiring state lock failure",
      turns: [bash("terraform -chdir=infra/eu plan -out=preview", TERRAFORM_LOCK, { exitCode: 1 })],
      hintIncludes: ["状态锁", "Terraform"],
    },
    silent: {
      input: "terraform validate with state lock failure (unsupported operation)",
      turns: [bash("terraform validate", TERRAFORM_LOCK, { exitCode: 1 })],
    },
    invalid: {
      input: "terraform plan --help with state lock text",
      turns: [bash("terraform plan --help", TERRAFORM_LOCK, { exitCode: 1 })],
    },
  },
  {
    id: "F24", upstreamId: "git-push-rejected", group: "F", module: "src/rules/git-push-rejected.ts", ticket: "T09",
    hit: {
      input: "git push -u origin topic rejected fetch first",
      turns: [bash("git push -u origin topic", GIT_PUSH_FETCH_FIRST, { exitCode: 1 })],
      hintIncludes: ["需先获取", "git push"],
    },
    silent: {
      input: "git push auth-remote main failing authentication",
      turns: [bash("git push auth-remote main", "fatal: Authentication failed for 'https://example.invalid/repo.git'\n", { exitCode: 1 })],
    },
    invalid: {
      input: "git push --dry-run dry-remote main with rejection text",
      turns: [bash("git push --dry-run dry-remote main", GIT_PUSH_FETCH_FIRST, { exitCode: 1 })],
    },
  },

  // ---------------------------------------------------------------- R (9)
  {
    id: "R01", upstreamId: "edit-mismatch", group: "R", module: "src/rules/edit-mismatch.ts", ticket: "T03",
    hit: {
      input: "read src/pay.ts then failed edit with oldText uniquely located on line 2",
      turns: [
        read("src/pay.ts", "const a = 1;\nconst b = 2;\n"),
        editFail("src/pay.ts", "const b = 2;", "const b = 4;", "Could not find the exact text in src/pay.ts. The old text must match exactly."),
      ],
      hintIncludes: ["src/pay.ts", "第 2 行", "未重新检查"],
    },
    silent: {
      input: "read duplicated content then failed edit matching multiple lines",
      turns: [
        read("src/pay.ts", "const dup = 1;\nconst dup = 1;\n"),
        editFail("src/pay.ts", "const dup = 1;", "const dup = 2;", "Could not find the exact text in src/pay.ts. The old text must match exactly."),
      ],
    },
    invalid: {
      input: "failed edit error already carries a line clue (equivalent diagnostic)",
      turns: [
        read("src/pay.ts", "const a = 1;\nconst b = 2;\n"),
        editFail("src/pay.ts", "const b = 2;", "const b = 4;", "Could not find the exact text in src/pay.ts at line 2."),
      ],
    },
  },
  {
    id: "R02", upstreamId: "green-checkpoint", group: "R", module: "src/rules/green-checkpoint.ts", ticket: "T13",
    hit: {
      input: "passing node --test, production edit, then same test failing twice",
      turns: [
        okBash("node --test tests/app.test.mjs", syntheticNodeReport({ pass: ["alpha", "beta"] })),
        read("src/app.mjs", "export const a = 1;\nexport const b = 2;\n"),
        edit("src/app.mjs", "export const a = 1;\nexport const b = 2;\n", "export const a = 1;\nexport const b = 3;\n"),
        bash("node --test tests/app.test.mjs", syntheticNodeReport({ fail: ["alpha", "beta"] }), { exitCode: 1 }),
        bash("node --test tests/app.test.mjs", syntheticNodeReport({ fail: ["alpha", "beta"] }), { exitCode: 1 }),
      ],
      hintIncludes: ["连续第 2 次失败", "2 个既有用例"],
    },
    silent: {
      input: "same sequence but only one failure (first failure)",
      turns: [
        okBash("node --test tests/app.test.mjs", syntheticNodeReport({ pass: ["alpha", "beta"] })),
        read("src/app.mjs", "export const a = 1;\nexport const b = 2;\n"),
        edit("src/app.mjs", "export const a = 1;\nexport const b = 2;\n", "export const a = 1;\nexport const b = 3;\n"),
        bash("node --test tests/app.test.mjs", syntheticNodeReport({ fail: ["alpha", "beta"] }), { exitCode: 1 }),
      ],
    },
    invalid: {
      input: "pass then two failures without a verified production edit between",
      turns: [
        okBash("node --test tests/app.test.mjs", syntheticNodeReport({ pass: ["alpha", "beta"] })),
        bash("node --test tests/app.test.mjs", syntheticNodeReport({ fail: ["alpha", "beta"] }), { exitCode: 1 }),
        bash("node --test tests/app.test.mjs", syntheticNodeReport({ fail: ["alpha", "beta"] }), { exitCode: 1 }),
      ],
    },
  },
  {
    id: "R03", upstreamId: "ts-node-esm-import-extension", group: "R", module: "src/rules/ts-node-esm-import-extension.ts", ticket: "T12",
    hit: {
      input: "Node ESM relative import missing extension with seen package.json and target src/b.mjs",
      turns: [
        read("package.json", '{"type":"module"}\n'),
        read("src/b.mjs", "export const b = 1;\n"),
        bash("node src/a.mjs", `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${CWD}/src/b' imported from ${CWD}/src/a.mjs\n`, { exitCode: 1 }),
      ],
      hintIncludes: ["./b", "src/b.mjs", "缺少显式扩展"],
    },
    silent: {
      input: "same error but target src/b.mjs was never seen",
      turns: [
        read("package.json", '{"type":"module"}\n'),
        bash("node src/a.mjs", `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${CWD}/src/b' imported from ${CWD}/src/a.mjs\n`, { exitCode: 1 }),
      ],
    },
    invalid: {
      input: "same error from compound command (not direct node invocation)",
      turns: [
        read("package.json", '{"type":"module"}\n'),
        read("src/b.mjs", "export const b = 1;\n"),
        bash("node src/a.mjs && echo done", `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${CWD}/src/b' imported from ${CWD}/src/a.mjs\n`, { exitCode: 1 }),
      ],
    },
  },
  {
    id: "R04", upstreamId: "esm-linker-facts", group: "R", module: "src/rules/esm-linker-facts.ts", ticket: "T12",
    hit: {
      input: "Node ESM named export missing against seen src/util.mjs",
      turns: [
        read("package.json", '{"type":"module"}\n'),
        read("src/util.mjs", "export const util = 1;\nexport function helper() {\n  return util;\n}\n"),
        bash("node src/esm.mjs", `file://${CWD}/src/esm.mjs:1\nSyntaxError: The requested module './util.mjs' does not provide an export named 'nope'\n`, { exitCode: 1 }),
      ],
      hintIncludes: ["src/util.mjs", "nope", "util"],
    },
    silent: {
      input: "target module already exports nope",
      turns: [
        read("package.json", '{"type":"module"}\n'),
        read("src/util.mjs", "export const nope = 1;\nexport const util = 1;\n"),
        bash("node src/esm.mjs", `file://${CWD}/src/esm.mjs:1\nSyntaxError: The requested module './util.mjs' does not provide an export named 'nope'\n`, { exitCode: 1 }),
      ],
    },
    invalid: {
      input: "linker error without seen target module",
      turns: [
        read("package.json", '{"type":"module"}\n'),
        bash("node src/esm.mjs", `file://${CWD}/src/esm.mjs:1\nSyntaxError: The requested module './util.mjs' does not provide an export named 'nope'\n`, { exitCode: 1 }),
      ],
    },
  },
  {
    id: "R05", upstreamId: "zero-hit-search-fallback", group: "R", module: "src/rules/zero-hit-search-fallback.ts", ticket: "T03",
    hit: {
      input: "rg literal zero-hit exit 1 with unique seen symbol computePrice",
      turns: [
        read("src/pay.ts", "export function computePrice(n: number) {\n  return n * 2;\n}\n"),
        bash("rg -n 'computePrices' src", "", { exitCode: 1 }),
      ],
      hintIncludes: ["src/pay.ts:1", "computePrice"],
    },
    silent: {
      input: "rg zero-hit for unrelated pattern",
      turns: [
        read("src/pay.ts", "export function computePrice(n: number) {\n  return n * 2;\n}\n"),
        bash("rg -n 'unrelatedThing' src", "", { exitCode: 1 }),
      ],
    },
    invalid: {
      input: "rg zero-hit inside compound command",
      turns: [
        read("src/pay.ts", "export function computePrice(n: number) {\n  return n * 2;\n}\n"),
        bash("rg -n 'computePrices' src && echo done", "", { exitCode: 1 }),
      ],
    },
  },
  {
    id: "R06", upstreamId: "ochiai-failing-test-triage", group: "R", module: "src/rules/ochiai-failing-test-triage.ts", ticket: "T13",
    hit: {
      input: "two failing tests whose stack lines intersect the verified edit range",
      turns: [
        okBash("node --test tests/math.test.mjs", syntheticNodeReport({ pass: ["parses integer", "parses decimal"] })),
        read("src/math.mjs", "export function parseInput(value) {\n  return Number(value);\n}\n"),
        edit("src/math.mjs", "export function parseInput(value) {\n  return Number(value);\n}\n", 'export function parseInput(value) {\n  throw new Error("parse failed");\n}\n'),
        bash("node --test tests/math.test.mjs", syntheticNodeReport({
          fail: [
            { name: "parses integer", frames: [{ path: "src/math.mjs", line: 2 }] },
            { name: "parses decimal", frames: [{ path: "src/math.mjs", line: 2 }] },
          ],
        }), { exitCode: 1 }),
      ],
      hintIncludes: ["src/math.mjs:L2", "2 个失败"],
    },
    silent: {
      input: "two failing tests whose stack lines do not intersect edit range",
      turns: [
        okBash("node --test tests/math.test.mjs", syntheticNodeReport({ pass: ["parses integer", "parses decimal"] })),
        read("src/math.mjs", "export function parseInput(value) {\n  return Number(value);\n}\n"),
        edit("src/math.mjs", "export function parseInput(value) {\n  return Number(value);\n}\n", 'export function parseInput(value) {\n  throw new Error("parse failed");\n}\n'),
        bash("node --test tests/math.test.mjs", syntheticNodeReport({
          fail: [
            { name: "parses integer", frames: [{ path: "src/math.mjs", line: 10 }] },
            { name: "parses decimal", frames: [{ path: "src/math.mjs", line: 10 }] },
          ],
        }), { exitCode: 1 }),
      ],
    },
    invalid: {
      input: "two failing tests but no previously passing history",
      turns: [
        read("src/math.mjs", "export function parseInput(value) {\n  return Number(value);\n}\n"),
        edit("src/math.mjs", "export function parseInput(value) {\n  return Number(value);\n}\n", 'export function parseInput(value) {\n  throw new Error("parse failed");\n}\n'),
        bash("node --test tests/math.test.mjs", syntheticNodeReport({
          fail: [
            { name: "parses integer", frames: [{ path: "src/math.mjs", line: 2 }] },
            { name: "parses decimal", frames: [{ path: "src/math.mjs", line: 2 }] },
          ],
        }), { exitCode: 1 }),
      ],
    },
  },
  {
    id: "R07", upstreamId: "timeout-liveness-triage", group: "R", module: "src/rules/timeout-liveness-triage.ts", ticket: "T04",
    hit: {
      input: "host timeout after 2s with two completed node --test items",
      turns: [bashTimeout("node --test hang.mjs", "✔ quick one (1ms)\n✔ quick two (1ms)\n", 2)],
      hintIncludes: ["2 秒时限", "已完成 2 项"],
    },
    silent: {
      input: "host timeout with unrecognizable progress output",
      turns: [bashTimeout("node --test hang.mjs", "random log line\n", 2)],
    },
    invalid: {
      input: "ordinary exit 1 whose output merely claims timeout (no host timeout evidence)",
      turns: [bash("node --test hang.mjs", "Command timed out after 2 seconds", { exitCode: 1 })],
    },
  },
  {
    id: "R08", upstreamId: "stuck-repair-tabu-ledger", group: "R", module: "src/rules/stuck-repair-tabu-ledger.ts", ticket: "T14",
    hit: {
      input: "pytest failure after two distinct edits (repair attempt 2)",
      turns: [
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
        read("src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n"),
        edit("src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n", "export function sum(a, b) {\n  return a + b + 0;\n}\n"),
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
        edit("src/calc.mjs", "export function sum(a, b) {\n  return a + b + 0;\n}\n", "export function sum(a, b) {\n  return a + b + 1;\n}\n"),
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
      ],
      hintIncludes: ["修复尝试 2 次", "仍重复出现"],
    },
    silent: {
      input: "same failure rerun twice without any modification (no repair attempt)",
      turns: [
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
      ],
    },
    invalid: {
      input: "same failure repeated but with different output feature (not same failure)",
      turns: [
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
        read("src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n"),
        edit("src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n", "export function sum(a, b) {\n  return a + b + 0;\n}\n"),
        bash("pytest tests", "tests/test_calc.py:9: KeyError\nFAILED tests/test_calc.py::test_other\n1 failed in 0.01s\n", { exitCode: 1 }),
      ],
    },
  },
  {
    id: "R09", upstreamId: "charnov-oscillation-reset", group: "R", module: "src/rules/charnov-oscillation-reset.ts", ticket: "T14",
    hit: {
      input: "R08 repeated failure plus edit that returns file to previous content (round trip)",
      turns: [
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
        read("src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n"),
        edit("src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n", "export function sum(a, b) {\n  return a + b;\n}\n"),
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
        edit("src/calc.mjs", "export function sum(a, b) {\n  return a + b;\n}\n", "export function sum(a, b) {\n  return a - b;\n}\n"),
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
      ],
      hintIncludes: ["往返 1 次", "回到此前状态"],
    },
    silent: {
      input: "same failure rerun without any modification (no oscillation evidence)",
      turns: [
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
      ],
    },
    invalid: {
      input: "failure after a failed edit (unverified modification cannot establish oscillation)",
      turns: [
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
        read("src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n"),
        edit("src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n", "export function sum(a, b) {\n  return a + b + 0;\n}\n", { isError: true }),
        bash("pytest tests", PYTEST_FAIL_FULL, { exitCode: 1 }),
      ],
    },
  },

  // ---------------------------------------------------------------- E (46)
  {
    id: "E01", upstreamId: "recover-truncated-write", group: "E", module: "src/rules/recover-truncated-write.ts", ticket: "T10",
    hit: {
      input: "write src/app.ts ending in an unclosed brace",
      turns: [write("src/app.ts", "export function run() {\n  return 1;\n")],
      hintIncludes: ["src/app.ts", "第 1 行", "花括号"],
    },
    silent: {
      input: "write src/app.ts with balanced braces",
      turns: [write("src/app.ts", "export function run() {\n  return 1;\n}\n")],
    },
    invalid: {
      input: "failed write with truncated content",
      turns: [write("src/app.ts", "export function run() {\n  return 1;\n", { isError: true })],
    },
  },
  {
    id: "E02", upstreamId: "diff-hygiene", group: "E", module: "src/rules/diff-hygiene.ts", ticket: "T10",
    hit: {
      input: "edit adding conflict marker line to src/app.ts",
      turns: readEdit(
        "src/app.ts",
        "const a = 1;\nconst c = 3;\n",
        "const a = 1;\n<<<<<<< HEAD\nconst b = 2;\nconst c = 3;\n",
      ),
      hintIncludes: ["src/app.ts", "第 2 行", "合并冲突标记"],
    },
    silent: {
      input: "edit test file adding ordinary skip",
      turns: readEdit("tests/app.test.ts", "const a = 1;\n", "it.skip('case', () => {});\n"),
    },
    invalid: {
      input: "edit that leaves existing conflict marker unchanged",
      turns: readEdit(
        "src/app.ts",
        "const a = 1;\n<<<<<<< HEAD\nconst b = 2;\n",
        "const a = 1;\n<<<<<<< HEAD\nconst b = 3;\n",
      ),
    },
  },
  {
    id: "E03", upstreamId: "git-unmerged", group: "E", module: "src/rules/git-unmerged.ts", ticket: "T11",
    hit: {
      input: "git status --short showing UU conflict path",
      turns: [okBash("git status --short", "UU conflict\nM  staged\n?? note\n")],
      hintIncludes: ["未合并路径 conflict", "不要直接暂存"],
    },
    silent: {
      input: "git status --short showing only unstaged change",
      turns: [okBash("git status --short", " M tracked.txt\n")],
    },
    invalid: {
      input: "git status --short failed (exit 1) with UU text",
      turns: [bash("git status --short", "UU conflict\n", { exitCode: 1 })],
    },
  },
  {
    id: "E04", upstreamId: "git-mixed-index", group: "E", module: "src/rules/git-mixed-index.ts", ticket: "T11",
    hit: {
      input: "git status --short showing staged and untracked entries",
      turns: [okBash("git status --short", "M  staged\n?? note\n")],
      hintIncludes: ["已暂存 1 项", "未暂存/未跟踪 1 项"],
    },
    silent: {
      input: "git status --short showing staged-only entry",
      turns: [okBash("git status --short", "M  staged\n")],
    },
    invalid: {
      input: "git status --short output with unknown malformed line",
      turns: [okBash("git status --short", "debug\nUU conflict\n")],
    },
  },
  {
    id: "E05", upstreamId: "git-stage-review", group: "E", module: "src/rules/git-stage-review.ts", ticket: "T11",
    hit: {
      input: "dirty git status then repository-wide git add -A success",
      turns: [okBash("git status --short", " M tracked.txt\n"), okBash("git add -A")],
      hintIncludes: ["git add -A/--all", "全仓范围暂存"],
    },
    silent: {
      input: "dirty status then path-limited git add -A tracked.txt",
      turns: [okBash("git status --short", " M tracked.txt\n"), okBash("git add -A tracked.txt")],
    },
    invalid: {
      input: "dirty status then failed git add -A (exit 1)",
      turns: [okBash("git status --short", " M tracked.txt\n"), bash("git add -A", "fatal: simulated failure\n", { exitCode: 1 })],
    },
  },
  {
    id: "E06", upstreamId: "git-clean-preview", group: "E", module: "src/rules/git-clean-preview.ts", ticket: "T11",
    hit: {
      input: "git clean -nd dry-run preview listing one target",
      turns: [okBash("git clean -nd", "Would remove scratch.txt\n")],
      hintIncludes: ["git clean 预览", "1 个将删除目标"],
    },
    silent: {
      input: "git clean -fd actual delete output",
      turns: [okBash("git clean -fd", "Would remove scratch.txt\n")],
    },
    invalid: {
      input: "git clean -nd with warning-prefixed unknown format",
      turns: [okBash("git clean -nd", "warning: Would remove scratch.txt\n")],
    },
  },
  {
    id: "E07", upstreamId: "diff3-conflict", group: "E", module: "src/rules/diff3-conflict.ts", ticket: "T11",
    hit: {
      input: "read diff3 markers then git status --short UU same path (merged into E03)",
      turns: [
        read("shared.txt", "line1\n<<<<<<< HEAD\nmain line\n||||||| base\nbase line\n=======\nside line\n>>>>>>> side\nline3\n"),
        okBash("git status --short", "UU shared.txt\n"),
      ],
      hintIncludes: ["未合并路径 shared.txt", "基线 L5", "当前侧 L3", "传入侧 L7"],
      mergedInto: "E03 git-unmerged (enhancement)",
    },
    silent: {
      input: "diff3 markers read then git status shows ordinary modified file (no unmerged)",
      turns: [
        read("shared.txt", "line1\n<<<<<<< HEAD\nmain line\n||||||| base\nbase line\n=======\nside line\n>>>>>>> side\nline3\n"),
        okBash("git status --short", "M  shared.txt\n"),
      ],
    },
    invalid: {
      input: "diff3 markers read then git status failed exit 1 with UU text",
      turns: [
        read("shared.txt", "line1\n<<<<<<< HEAD\nmain line\n||||||| base\nbase line\n=======\nside line\n>>>>>>> side\nline3\n"),
        bash("git status --short", "UU shared.txt\n", { exitCode: 1 }),
      ],
    },
  },
  {
    id: "E08", upstreamId: "typescript-safety", group: "E", module: "src/rules/typescript-safety.ts", ticket: "T15",
    hit: {
      input: "edit src/model.ts adding @ts-ignore with visible tsconfig.json",
      turns: readEdit(
        "src/model.ts",
        "const order = decode(value);\n",
        "// @ts-ignore\nconst order = decode(value);\n",
        [["tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } })]],
      ),
      hintIncludes: ["src/model.ts", "TypeScript 抑制指令"],
    },
    silent: {
      input: "edit adding @ts-expect-error (not a suppression directive)",
      turns: readEdit(
        "src/model.ts",
        "const order = decode(value);\n",
        "// @ts-expect-error\nconst order = decode(value);\n",
        [["tsconfig.json", JSON.stringify({ compilerOptions: { strict: true } })]],
      ),
    },
    invalid: {
      input: "same edit without visible TypeScript project evidence",
      turns: readEdit("src/model.ts", "const order = decode(value);\n", "// @ts-ignore\nconst order = decode(value);\n"),
    },
  },
  {
    id: "E09", upstreamId: "rust-error", group: "E", module: "src/rules/rust-error.ts", ticket: "T15",
    hit: {
      input: "edit src/lib.rs adding unwrap in Result-returning production function",
      turns: readEdit("src/lib.rs", RUST_RESULT_FN, RUST_RESULT_FN.replace("input.parse()?", "input.parse().unwrap()"), [["Cargo.toml", CARGO_TOML]]),
      hintIncludes: ["src/lib.rs", "unwrap"],
    },
    silent: {
      input: "edit adding unwrap inside #[test] function",
      turns: readEdit(
        "src/lib.rs",
        "#[test]\n" + RUST_RESULT_FN,
        "#[test]\n" + RUST_RESULT_FN.replace("input.parse()?", "input.parse().unwrap()"),
        [["Cargo.toml", CARGO_TOML]],
      ),
    },
    invalid: {
      input: "same production unwrap edit without visible Cargo.toml",
      turns: readEdit("src/lib.rs", RUST_RESULT_FN, RUST_RESULT_FN.replace("input.parse()?", "input.parse().unwrap()")),
    },
  },
  {
    id: "E10", upstreamId: "react-hook-order", group: "E", module: "src/rules/react-hook-order.ts", ticket: "T15",
    hit: {
      input: "edit src/Panel.jsx adding early return before useEffect",
      turns: readEdit("src/Panel.jsx", REACT_HOOK_BEFORE, REACT_HOOK_BEFORE.replace("  useEffect", "  if (!item) return null;\n  useEffect"), [["package.json", REACT_PACKAGE]]),
      hintIncludes: ["src/Panel.jsx", "Hook"],
    },
    silent: {
      input: "edit adding non-returning guard before useEffect",
      turns: readEdit("src/Panel.jsx", REACT_HOOK_BEFORE, REACT_HOOK_BEFORE.replace("  useEffect", "  if (!item) log(item);\n  useEffect"), [["package.json", REACT_PACKAGE]]),
    },
    invalid: {
      input: "same early return edit without visible React package",
      turns: readEdit("src/Panel.jsx", REACT_HOOK_BEFORE, REACT_HOOK_BEFORE.replace("  useEffect", "  if (!item) return null;\n  useEffect")),
    },
  },
  {
    id: "E11", upstreamId: "react-async-effect", group: "E", module: "src/rules/react-async-effect.ts", ticket: "T15",
    hit: {
      input: "edit src/Panel.jsx passing async callback directly to useEffect",
      turns: readEdit(
        "src/Panel.jsx",
        "import React, { useEffect } from 'react';\nfunction Row({ id }) {\n  useEffect(() => { load(id); }, [id]);\n  return null;\n}\n",
        "import React, { useEffect } from 'react';\nfunction Row({ id }) {\n  useEffect(async () => { await load(id); }, [id]);\n  return null;\n}\n",
        [["package.json", REACT_PACKAGE]],
      ),
      hintIncludes: ["src/Panel.jsx", "effect"],
    },
    silent: {
      input: "edit using sync wrapper with inner async function",
      turns: readEdit(
        "src/Panel.jsx",
        "import React, { useEffect } from 'react';\nfunction Row({ id }) {\n  useEffect(() => { load(id); }, [id]);\n  return null;\n}\n",
        "import React, { useEffect } from 'react';\nfunction Row({ id }) {\n  useEffect(() => { async function loadRow() { await load(id); } }, [id]);\n  return null;\n}\n",
        [["package.json", REACT_PACKAGE]],
      ),
    },
    invalid: {
      input: "same async effect edit without visible React package",
      turns: readEdit(
        "src/Panel.jsx",
        "import React, { useEffect } from 'react';\nfunction Row({ id }) {\n  useEffect(() => { load(id); }, [id]);\n  return null;\n}\n",
        "import React, { useEffect } from 'react';\nfunction Row({ id }) {\n  useEffect(async () => { await load(id); }, [id]);\n  return null;\n}\n",
      ),
    },
  },
  {
    id: "E12", upstreamId: "next-client-server", group: "E", module: "src/rules/next-client-server.ts", ticket: "T15",
    hit: {
      input: "edit app/orders/page.tsx adding use client directive to file importing next/headers",
      turns: readEdit("app/orders/page.tsx", NEXT_PAGE_BEFORE, '"use client";\n' + NEXT_PAGE_BEFORE, [["package.json", NEXT_PACKAGE]]),
      hintIncludes: ["app/orders/page.tsx", "客户端"],
    },
    silent: {
      input: "edit adding use client with only type import from next/headers",
      turns: readEdit(
        "app/orders/page.tsx",
        "export default function Orders() { return null; }\n",
        '"use client";\nimport type { Header } from "next/headers";\nexport default function Orders() { return null; }\n',
        [["package.json", NEXT_PACKAGE]],
      ),
    },
    invalid: {
      input: "same edit without visible Next.js package",
      turns: readEdit("app/orders/page.tsx", NEXT_PAGE_BEFORE, '"use client";\n' + NEXT_PAGE_BEFORE),
    },
  },
  {
    id: "E13", upstreamId: "angular-import-scope", group: "E", module: "src/rules/angular-import-scope.ts", ticket: "T16",
    hit: {
      input: "edit src/panel.ts adding component imports to standalone:false Angular component",
      turns: readEdit(
        "src/panel.ts",
        ANGULAR_PANEL,
        ANGULAR_PANEL.replace('  standalone: false,\n  selector: "app-panel",', '  standalone: false,\n  imports: [FormsModule],\n  selector: "app-panel",'),
        [["package.json", ANGULAR_PACKAGE]],
      ),
      hintIncludes: ["src/panel.ts", "standalone:false"],
    },
    silent: {
      input: "edit src/standalone.ts standalone:true adding component imports",
      turns: readEdit(
        "src/standalone.ts",
        ANGULAR_STANDALONE,
        ANGULAR_STANDALONE.replace('  selector: "app-standalone",', '  selector: "app-standalone",\n  imports: [FormsModule],'),
        [["package.json", ANGULAR_PACKAGE]],
      ),
    },
    invalid: {
      input: "same standalone:false edit without visible Angular package",
      turns: readEdit(
        "src/panel.ts",
        ANGULAR_PANEL,
        ANGULAR_PANEL.replace('  standalone: false,\n  selector: "app-panel",', '  standalone: false,\n  imports: [FormsModule],\n  selector: "app-panel",'),
      ),
    },
  },
  {
    id: "E14", upstreamId: "vue-prop-mutation", group: "E", module: "src/rules/vue-prop-mutation.ts", ticket: "T16",
    hit: {
      input: "edit src/Queue.vue mutating props.rows in place",
      turns: readEdit(
        "src/Queue.vue",
        vueComponent("function reverseOrder() {}"),
        vueComponent("function reverseOrder() { props.rows.reverse(); }"),
        [["package.json", VUE_PACKAGE]],
      ),
      hintIncludes: ["src/Queue.vue", "defineProps"],
    },
    silent: {
      input: "edit src/CopyQueue.vue mutating an independent slice copy",
      turns: readEdit(
        "src/CopyQueue.vue",
        vueComponent("function reorder() {}"),
        vueComponent("function reorder() { const copy = props.rows.slice(); copy.reverse(); }"),
        [["package.json", VUE_PACKAGE]],
      ),
    },
    invalid: {
      input: "same prop mutation without visible Vue package",
      turns: readEdit(
        "src/Queue.vue",
        vueComponent("function reverseOrder() {}"),
        vueComponent("function reverseOrder() { props.rows.reverse(); }"),
      ),
    },
  },
  {
    id: "E15", upstreamId: "convex-arguments", group: "E", module: "src/rules/convex-arguments.ts", ticket: "T16",
    hit: {
      input: "edit convex/orders.ts adding second argument to public handler without args validator",
      turns: readEdit(
        "convex/orders.ts",
        CONVEX_ORDER,
        'export const order = query({ handler: async (ctx, args) => args.key });\n'.replace(/^/, 'import { v } from "convex/values";\nimport { query } from "./_generated/server";\n'),
        [["package.json", CONVEX_PACKAGE]],
      ),
      hintIncludes: ["convex/orders.ts", "参数校验"],
    },
    silent: {
      input: "edit convex/internal.ts internalQuery handler gaining argument",
      turns: readEdit(
        "convex/internal.ts",
        'import { internalQuery } from "./_generated/server";\nexport const hidden = internalQuery({ handler: async (ctx) => null });\n',
        'import { internalQuery } from "./_generated/server";\nexport const hidden = internalQuery({ handler: async (ctx, args) => args.key });\n',
        [["package.json", CONVEX_PACKAGE]],
      ),
    },
    invalid: {
      input: "same public handler edit without visible convex package",
      turns: readEdit(
        "convex/orders.ts",
        CONVEX_ORDER,
        'import { v } from "convex/values";\nimport { query } from "./_generated/server";\nexport const order = query({ handler: async (ctx, args) => args.key });\n',
      ),
    },
  },
  {
    id: "E16", upstreamId: "valdi-react-hook", group: "E", module: "src/rules/valdi-react-hook.ts", ticket: "T16",
    hit: {
      input: "edit src/Counter.tsx Valdi class file adding useState call",
      turns: readEdit(
        "src/Counter.tsx",
        VALDI_COUNTER,
        VALDI_COUNTER.replace("  const count = 0;", "  const [count, setCount] = useState(0);"),
        [["package.json", VALDI_PACKAGE]],
      ),
      hintIncludes: ["src/Counter.tsx", "Valdi"],
    },
    silent: {
      input: "edit src/NoClass.tsx (no Valdi class) adding useState",
      turns: readEdit(
        "src/NoClass.tsx",
        'import { useState } from "react";\nexport function UtilityCounter() {\n  const count = 0;\n  return count;\n}\n',
        'import { useState } from "react";\nexport function UtilityCounter() {\n  const [count, setCount] = useState(0);\n  return count;\n}\n',
        [["package.json", VALDI_PACKAGE]],
      ),
    },
    invalid: {
      input: "same Valdi hook edit without visible valdi_core package",
      turns: readEdit(
        "src/Counter.tsx",
        VALDI_COUNTER,
        VALDI_COUNTER.replace("  const count = 0;", "  const [count, setCount] = useState(0);"),
      ),
    },
  },
  {
    id: "E17", upstreamId: "tailwind-config-removed", group: "E", module: "src/rules/tailwind-config-removed.ts", ticket: "T16",
    hit: {
      input: "edit v4 CLI input.css removing its only @config directive",
      turns: readEdit(
        "src/input.css",
        TAILWIND_V4_CSS,
        '@import "tailwindcss";\n@theme { --color-wave: #123abc; }\n',
        [["package.json", TAILWIND_V4_PACKAGE]],
      ),
      hintIncludes: ["src/input.css", "@config"],
    },
    silent: {
      input: "edit v3 Tailwind input removing @config (v3 project)",
      turns: readEdit(
        "old/src/input.css",
        '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n@config "../theme.cjs";\n',
        "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n",
        [["old/package.json", TAILWIND_V3_PACKAGE]],
      ),
    },
    invalid: {
      input: "same v4 input edit without visible package.json evidence",
      turns: readEdit("src/input.css", TAILWIND_V4_CSS, '@import "tailwindcss";\n@theme { --color-wave: #123abc; }\n'),
    },
  },
  {
    id: "E18", upstreamId: "expo-native-dependency", group: "E", module: "src/rules/expo-native-dependency.ts", ticket: "T17",
    hit: {
      input: "edit apps/mobile/package.json changing expo-camera version",
      turns: readEdit(
        "apps/mobile/package.json",
        EXPO_PKG_BEFORE,
        EXPO_PKG_BEFORE.replace('"expo-camera": "~17.0.0"', '"expo-camera": "~17.0.1"'),
      ),
      hintIncludes: ["apps/mobile/package.json", "expo-camera"],
    },
    silent: {
      input: "edit plain package.json without Expo dependency",
      turns: readEdit(
        "apps/plain/package.json",
        '{\n  "name": "plain",\n  "dependencies": {\n    "lodash": "^4.17.21"\n  }\n}\n',
        '{\n  "name": "plain",\n  "dependencies": {\n    "lodash": "^4.17.21",\n    "react-native": "0.83.1"\n  }\n}\n',
      ),
    },
    invalid: {
      input: "same Expo dependency edit without prior read of package.json",
      turns: [edit("apps/mobile/package.json", EXPO_PKG_BEFORE, EXPO_PKG_BEFORE.replace('"expo-camera": "~17.0.0"', '"expo-camera": "~17.0.1"'))],
    },
  },
  {
    id: "E19", upstreamId: "compose-state", group: "E", module: "src/rules/compose-state.ts", ticket: "T17",
    hit: {
      input: "edit CartScreen.kt adding direct mutableStateOf inside @Composable",
      turns: readEdit(
        "apps/android/src/main/java/com/example/shop/CartScreen.kt",
        COMPOSE_STATE_BEFORE,
        COMPOSE_STATE_BEFORE.replace('    val title = "Cart"', '    var expanded by mutableStateOf(false)\n    val title = "Cart"'),
      ),
      hintIncludes: ["CartScreen.kt", "mutableStateOf"],
    },
    silent: {
      input: "edit adding remember { mutableStateOf(false) }",
      turns: readEdit(
        "apps/android/src/main/java/com/example/shop/CartScreen.kt",
        COMPOSE_STATE_BEFORE,
        COMPOSE_STATE_BEFORE.replace('    val title = "Cart"', '    var expanded by remember { mutableStateOf(false) }\n    val title = "Cart"'),
      ),
    },
    invalid: {
      input: "same mutableStateOf edit without prior read of the file",
      turns: [
        edit(
          "apps/android/src/main/java/com/example/shop/CartScreen.kt",
          COMPOSE_STATE_BEFORE,
          COMPOSE_STATE_BEFORE.replace('    val title = "Cart"', '    var expanded by mutableStateOf(false)\n    val title = "Cart"'),
        ),
      ],
    },
  },
  {
    id: "E20", upstreamId: "swift-observed-object", group: "E", module: "src/rules/swift-observed-object.ts", ticket: "T17",
    hit: {
      input: "edit CartView.swift adding inline initialized @ObservedObject",
      turns: readEdit(
        "apps/ios/Sources/Store/CartView.swift",
        SWIFT_BEFORE,
        SWIFT_BEFORE.replace("    @StateObject private var model = CartModel()", "    @StateObject private var model = CartModel()\n    @ObservedObject private var viewModel = CartViewModel()"),
      ),
      hintIncludes: ["CartView.swift", "ObservedObject"],
    },
    silent: {
      input: "edit adding injected @ObservedObject without inline init",
      turns: readEdit(
        "apps/ios/Sources/Store/CartView.swift",
        SWIFT_BEFORE,
        SWIFT_BEFORE.replace("    @StateObject private var model = CartModel()", "    @StateObject private var model = CartModel()\n    @ObservedObject var viewModel: CartViewModel"),
      ),
    },
    invalid: {
      input: "same inline ObservedObject edit without prior read",
      turns: [
        edit(
          "apps/ios/Sources/Store/CartView.swift",
          SWIFT_BEFORE,
          SWIFT_BEFORE.replace("    @StateObject private var model = CartModel()", "    @StateObject private var model = CartModel()\n    @ObservedObject private var viewModel = CartViewModel()"),
        ),
      ],
    },
  },
  {
    id: "E21", upstreamId: "flutter-generated", group: "E", module: "src/rules/flutter-generated.ts", ticket: "T18",
    hit: {
      input: "edit lib/receipt.g.dart with generated header on first line",
      turns: readEdit("lib/receipt.g.dart", FLUTTER_GENERATED_BASE, FLUTTER_GENERATED_BASE.replace("json['code']", "json['receipt_code']")),
      hintIncludes: ["lib/receipt.g.dart", "生成 Dart 文件"],
    },
    silent: {
      input: "edit lib/plain.dart (no generated suffix)",
      turns: readEdit("lib/plain.dart", "// GENERATED CODE - DO NOT MODIFY BY HAND\nconst value = 1;\n", "// GENERATED CODE - DO NOT MODIFY BY HAND\nconst value = 2;\n"),
    },
    invalid: {
      input: "edit lib/no_header.g.dart missing generator declaration",
      turns: readEdit("lib/no_header.g.dart", "part of 'no_header.dart';\n\nThing _$ThingFromJson(Map<String, dynamic> json) => Thing(json['id']);\n", "part of 'no_header.dart';\n\nThing _$ThingFromJson(Map<String, dynamic> json) => Thing(json['id_v2']);\n"),
    },
  },
  {
    id: "E22", upstreamId: "go-generated-edit", group: "E", module: "src/rules/go-generated-edit.ts", ticket: "T18",
    hit: {
      input: "edit api/wire.go effective code change with generated headers and visible go.mod",
      turns: readEdit("api/wire.go", GO_GENERATED_FILE, GO_GENERATED_FILE.replace("Cents int32", "Cents int64"), [["go.mod", "module example.org/pay\n\ngo 1.22\n"]]),
      hintIncludes: ["api/wire.go", "生成 Go 文件"],
    },
    silent: {
      input: "edit only the generated header comment",
      turns: readEdit("api/wire.go", GO_GENERATED_FILE, GO_GENERATED_FILE.replace("wiregen", "wiregen2"), [["go.mod", "module example.org/pay\n\ngo 1.22\n"]]),
    },
    invalid: {
      input: "same effective code edit without visible go.mod",
      turns: readEdit("api/wire.go", GO_GENERATED_FILE, GO_GENERATED_FILE.replace("Cents int32", "Cents int64")),
    },
  },
  {
    id: "E23", upstreamId: "prisma-client", group: "E", module: "src/rules/prisma-client.ts", ticket: "T19",
    hit: {
      input: "edit prisma/schema.prisma model field with visible Prisma package and client generator",
      turns: readEdit("prisma/schema.prisma", PRISMA_SCHEMA, PRISMA_SCHEMA.replace("email String @unique", "email String? @unique"), [["package.json", PRISMA_PACKAGE]]),
      hintIncludes: ["prisma/schema.prisma", "Prisma schema"],
    },
    silent: {
      input: "comment-only edit in prisma/schema.prisma",
      turns: readEdit("prisma/schema.prisma", PRISMA_SCHEMA, PRISMA_SCHEMA.replace("// owner note", "// owner note revised"), [["package.json", PRISMA_PACKAGE]]),
    },
    invalid: {
      input: "same field edit without visible Prisma package evidence",
      turns: readEdit("prisma/schema.prisma", PRISMA_SCHEMA, PRISMA_SCHEMA.replace("email String @unique", "email String? @unique")),
    },
  },
  {
    id: "E24", upstreamId: "prisma-output-edit", group: "E", module: "src/rules/prisma-output-edit.ts", ticket: "T19",
    hit: {
      input: "edit generated file inside explicit Prisma output directory",
      turns: readEdit(
        "src/generated/prisma/client.ts",
        PRISMA_GENERATED,
        PRISMA_GENERATED.replace("export type UserEmail = string;", "export type UserEmail = number;"),
        [["package.json", PRISMA_PACKAGE], ["prisma/schema.prisma", PRISMA_OUTPUT_SCHEMA]],
      ),
      hintIncludes: ["src/generated/prisma/client.ts", "Prisma 生成目录"],
    },
    silent: {
      input: "edit look-alike directory src/generated/client.ts not in output directory",
      turns: readEdit(
        "src/generated/client.ts",
        PRISMA_GENERATED,
        PRISMA_GENERATED.replace("export type UserEmail = string;", "export type UserEmail = number;"),
        [["package.json", PRISMA_PACKAGE], ["prisma/schema.prisma", PRISMA_OUTPUT_SCHEMA]],
      ),
    },
    invalid: {
      input: "same output file edit without visible schema output mapping",
      turns: readEdit(
        "src/generated/prisma/client.ts",
        PRISMA_GENERATED,
        PRISMA_GENERATED.replace("export type UserEmail = string;", "export type UserEmail = number;"),
        [["package.json", PRISMA_PACKAGE]],
      ),
    },
  },
  {
    id: "E25", upstreamId: "openapi-binding-edit", group: "E", module: "src/rules/openapi-binding-edit.ts", ticket: "T19",
    hit: {
      input: "edit generated OpenAPI binding listed in FILES with warning header",
      turns: readEdit(
        "client/models/Invoice.ts",
        OPENAPI_BINDING,
        OPENAPI_BINDING.replace("total?: number", "total?: string"),
        [
          ["package.json", OPENAPI_PACKAGE],
          ["openapitools.json", OPENAPI_CONFIG],
          ["spec/invoices.json", OPENAPI_SPEC],
          ["client/.openapi-generator/FILES", OPENAPI_FILES],
        ],
      ),
      hintIncludes: ["client/models/Invoice.ts", "OpenAPI"],
    },
    silent: {
      input: "edit manual unlisted client file client/models/Manual.ts",
      turns: readEdit(
        "client/models/Manual.ts",
        "export interface Manual { total?: number; }\n",
        "export interface Manual { total?: string; }\n",
        [
          ["package.json", OPENAPI_PACKAGE],
          ["openapitools.json", OPENAPI_CONFIG],
          ["spec/invoices.json", OPENAPI_SPEC],
          ["client/.openapi-generator/FILES", OPENAPI_FILES],
          ["client/models/Invoice.ts", OPENAPI_BINDING],
        ],
      ),
    },
    invalid: {
      input: "same binding edit without visible FILES output list",
      turns: readEdit(
        "client/models/Invoice.ts",
        OPENAPI_BINDING,
        OPENAPI_BINDING.replace("total?: number", "total?: string"),
        [
          ["package.json", OPENAPI_PACKAGE],
          ["openapitools.json", OPENAPI_CONFIG],
          ["spec/invoices.json", OPENAPI_SPEC],
        ],
      ),
    },
  },
  {
    id: "E26", upstreamId: "openapi-input-edit", group: "E", module: "src/rules/openapi-input-edit.ts", ticket: "T19",
    hit: {
      input: "edit OpenAPI 3 JSON schema property type in mapped input",
      turns: readEdit(
        "spec/invoices.json",
        OPENAPI_SPEC,
        OPENAPI_SPEC.replace('"total": { "type": "number" }', '"total": {"type":"string"}'),
        [
          ["package.json", OPENAPI_PACKAGE],
          ["openapitools.json", OPENAPI_CONFIG],
          ["client/.openapi-generator/FILES", OPENAPI_FILES],
          ["client/models/Invoice.ts", OPENAPI_BINDING],
        ],
      ),
      hintIncludes: ["spec/invoices.json", "paths/components/webhooks"],
    },
    silent: {
      input: "edit OpenAPI metadata version only",
      turns: readEdit(
        "spec/invoices.json",
        OPENAPI_SPEC,
        OPENAPI_SPEC.replace('"version": "1"', '"version": "2"'),
        [
          ["package.json", OPENAPI_PACKAGE],
          ["openapitools.json", OPENAPI_CONFIG],
          ["client/.openapi-generator/FILES", OPENAPI_FILES],
          ["client/models/Invoice.ts", OPENAPI_BINDING],
        ],
      ),
    },
    invalid: {
      input: "same structure edit without warned generated client corroboration",
      turns: readEdit(
        "spec/invoices.json",
        OPENAPI_SPEC,
        OPENAPI_SPEC.replace('"total": { "type": "number" }', '"total": {"type":"string"}'),
        [
          ["package.json", OPENAPI_PACKAGE],
          ["openapitools.json", OPENAPI_CONFIG],
          ["client/.openapi-generator/FILES", OPENAPI_FILES],
        ],
      ),
    },
  },
  {
    id: "E27", upstreamId: "codegen-provenance", group: "E", module: "src/rules/codegen-provenance.ts", ticket: "T18",
    hit: {
      input: "edit generated file with visible package script, generator and input schema",
      turns: readEdit(
        "src/generated/client.mjs",
        GENERIC_TARGET,
        GENERIC_TARGET.replace('"/health"', '"/healthz"'),
        [
          ["package.json", GENERIC_PACKAGE],
          ["schema/routes.json", '{"routes":["/health"]}\n'],
          ["scripts/gen-client.mjs", GENERIC_GENERATOR],
        ],
      ),
      hintIncludes: ["src/generated/client.mjs", "schema/routes.json", "scripts/gen-client.mjs"],
    },
    silent: {
      input: "edit generated file without visible generator script",
      turns: readEdit(
        "src/generated/client.mjs",
        GENERIC_TARGET,
        GENERIC_TARGET.replace('"/health"', '"/healthz"'),
        [["package.json", GENERIC_PACKAGE], ["schema/routes.json", '{"routes":["/health"]}\n']],
      ),
    },
    invalid: {
      input: "edit non-generated file with same mapping",
      turns: readEdit(
        "src/plain.mjs",
        "export const routes = ['/health'];\n",
        "export const routes = ['/healthz'];\n",
        [
          ["package.json", GENERIC_PACKAGE],
          ["schema/routes.json", '{"routes":["/health"]}\n'],
          ["scripts/gen-client.mjs", GENERIC_GENERATOR],
          ["src/generated/client.mjs", GENERIC_TARGET],
        ],
      ),
    },
  },
  {
    id: "E28", upstreamId: "django-schema", group: "E", module: "src/rules/django-schema.ts", ticket: "T20",
    hit: {
      input: "edit Django model adding field with visible manage.py",
      turns: readEdit(
        "api/orders/models.py",
        DJANGO_MODELS,
        DJANGO_MODELS.replace("    name = models.CharField(max_length=50)\n", "    name = models.CharField(max_length=50)\n    total = models.DecimalField(max_digits=8, decimal_places=2)\n"),
        [["manage.py", DJANGO_MANAGE]],
      ),
      hintIncludes: ["api/orders/models.py", "Django"],
    },
    silent: {
      input: "edit Django model adding only a method",
      turns: readEdit(
        "api/orders/models.py",
        DJANGO_MODELS,
        DJANGO_MODELS.replace("    name = models.CharField(max_length=50)\n", "    name = models.CharField(max_length=50)\n\n    def __str__(self):\n        return self.name\n"),
        [["manage.py", DJANGO_MANAGE]],
      ),
    },
    invalid: {
      input: "same model field edit failed (isError:true)",
      turns: readEdit(
        "api/orders/models.py",
        DJANGO_MODELS,
        DJANGO_MODELS.replace("    name = models.CharField(max_length=50)\n", "    name = models.CharField(max_length=50)\n    total = models.DecimalField(max_digits=8, decimal_places=2)\n"),
        [["manage.py", DJANGO_MANAGE]],
        { isError: true },
      ),
    },
  },
  {
    id: "E29", upstreamId: "django-removal", group: "E", module: "src/rules/django-removal.ts", ticket: "T20",
    hit: {
      input: "edit numbered Django migration adding RemoveField",
      turns: readEdit(
        "api/shop/migrations/0007_cleanup.py",
        DJANGO_MIGRATION,
        DJANGO_MIGRATION.replace("    operations = [\n", '    operations = [\n        migrations.RemoveField(model_name="item", name="tax"),\n'),
        [["manage.py", DJANGO_MANAGE]],
      ),
      hintIncludes: ["0007_cleanup.py", "移除"],
    },
    silent: {
      input: "edit migration adding only RenameField (rename is excluded)",
      turns: readEdit(
        "api/shop/migrations/0007_cleanup.py",
        DJANGO_MIGRATION,
        DJANGO_MIGRATION.replace("    operations = [\n", '    operations = [\n        migrations.RenameField(model_name="item", old_name="tax", new_name="fee"),\n'),
        [["manage.py", DJANGO_MANAGE]],
      ),
    },
    invalid: {
      input: "same migration removal edit failed (isError:true)",
      turns: readEdit(
        "api/shop/migrations/0007_cleanup.py",
        DJANGO_MIGRATION,
        DJANGO_MIGRATION.replace("    operations = [\n", '    operations = [\n        migrations.RemoveField(model_name="item", name="tax"),\n'),
        [["manage.py", DJANGO_MANAGE]],
        { isError: true },
      ),
    },
  },
  {
    id: "E30", upstreamId: "rails-removal", group: "E", module: "src/rules/rails-removal.ts", ticket: "T20",
    hit: {
      input: "edit Rails up migration adding remove_column",
      turns: readEdit(
        "db/migrate/20261224090000_cleanup.rb",
        RAILS_MIGRATION_UP,
        "class Cleanup < ActiveRecord::Migration[7.1]\n  def up\n    remove_column :items, :tax, :decimal\n  end\nend\n",
        [["Gemfile", RAILS_GEMFILE]],
      ),
      hintIncludes: ["20261224090000_cleanup.rb", "删列或删表"],
    },
    silent: {
      input: "edit Rails down migration adding remove_column (excluded)",
      turns: readEdit(
        "db/migrate/20261224090000_cleanup.rb",
        "class Cleanup < ActiveRecord::Migration[7.1]\n  def down\n  end\nend\n",
        "class Cleanup < ActiveRecord::Migration[7.1]\n  def down\n    remove_column :items, :tax, :decimal\n  end\nend\n",
        [["Gemfile", RAILS_GEMFILE]],
      ),
    },
    invalid: {
      input: "same Rails removal edit failed (isError:true)",
      turns: readEdit(
        "db/migrate/20261224090000_cleanup.rb",
        RAILS_MIGRATION_UP,
        "class Cleanup < ActiveRecord::Migration[7.1]\n  def up\n    remove_column :items, :tax, :decimal\n  end\nend\n",
        [["Gemfile", RAILS_GEMFILE]],
        { isError: true },
      ),
    },
  },
  {
    id: "E31", upstreamId: "rails-snapshot-edit", group: "E", module: "src/rules/rails-snapshot-edit.ts", ticket: "T20",
    hit: {
      input: "edit db/schema.rb structural directive with generated header",
      turns: readEdit("db/schema.rb", RAILS_SCHEMA, RAILS_SCHEMA.replace('t.string "sku", null: false', 't.string "sku"'), [["Gemfile", RAILS_GEMFILE]]),
      hintIncludes: ["db/schema.rb", "结构"],
    },
    silent: {
      input: "edit db/schema.rb version number only",
      turns: readEdit("db/schema.rb", RAILS_SCHEMA, RAILS_SCHEMA.replace("version: 2024_0101_000000", "version: 2024_0102_000000"), [["Gemfile", RAILS_GEMFILE]]),
    },
    invalid: {
      input: "same schema structural edit failed (isError:true)",
      turns: readEdit("db/schema.rb", RAILS_SCHEMA, RAILS_SCHEMA.replace('t.string "sku", null: false', 't.string "sku"'), [["Gemfile", RAILS_GEMFILE]], { isError: true }),
    },
  },
  {
    id: "E32", upstreamId: "uv-lock-edit", group: "E", module: "src/rules/uv-lock-edit.ts", ticket: "T21",
    hit: {
      input: "edit uv.lock beside visible pyproject.toml",
      turns: readEdit("uv.lock", UV_LOCK, UV_LOCK.replace('version = "2.7.0"', 'version = "2.7.1"'), [["pyproject.toml", UV_PROJECT]]),
      hintIncludes: ["uv.lock", "锁记录"],
    },
    silent: {
      input: "edit uv.lock without visible pyproject.toml",
      turns: readEdit("uv.lock", UV_LOCK, UV_LOCK.replace('version = "2.7.0"', 'version = "2.7.1"')),
    },
    invalid: {
      input: "edit uv.lock beside uv manifest with managed = false",
      turns: readEdit("uv.lock", UV_LOCK, UV_LOCK.replace('version = "2.7.0"', 'version = "2.7.1"'), [["pyproject.toml", `[tool.uv]\nmanaged = false\n${UV_PROJECT}`]]),
    },
  },
  {
    id: "E33", upstreamId: "pnpm-manager-change", group: "E", module: "src/rules/pnpm-manager-change.ts", ticket: "T21",
    hit: {
      input: "edit package.json packageManager from pnpm@9.15.0 to bun@1.2.3 with visible pnpm-lock.yaml",
      turns: readEdit("apps/web/package.json", PNPM_MANIFEST, PNPM_MANIFEST.replace('"pnpm@9.15.0"', '"bun@1.2.3"'), [["apps/web/pnpm-lock.yaml", PNPM_LOCK]]),
      hintIncludes: ["bun@1.2.3", "packageManager", "pnpm-lock.yaml"],
    },
    silent: {
      input: "same packageManager edit without visible pnpm-lock.yaml",
      turns: readEdit("apps/web/package.json", PNPM_MANIFEST, PNPM_MANIFEST.replace('"pnpm@9.15.0"', '"bun@1.2.3"')),
    },
    invalid: {
      input: "prior packageManager was unversioned pnpm (insufficient evidence)",
      turns: readEdit("package.json", '{"name":"app","packageManager":"pnpm"}\n', '{"name":"app","packageManager":"npm@10.9.0"}\n', [["pnpm-lock.yaml", PNPM_LOCK]]),
    },
  },
  {
    id: "E34", upstreamId: "gradle-wrapper-checksum", group: "E", module: "src/rules/gradle-wrapper-checksum.ts", ticket: "T21",
    hit: {
      input: "edit gradle-wrapper.properties archive name while old checksum field is reused",
      turns: readEdit(GRADLE_PATH, gradleProperties("gradle-8.10.1-bin.zip", GRADLE_SHA_A), gradleProperties("gradle-8.10.2-all.zip", GRADLE_SHA_A)),
      hintIncludes: ["gradle-8.10.2-all.zip", "被复用"],
    },
    silent: {
      input: "edit checksum value together with archive (checksum updated)",
      turns: readEdit(GRADLE_PATH, gradleProperties("gradle-8.10.1-bin.zip", GRADLE_SHA_A), gradleProperties("gradle-8.10.1-bin.zip", GRADLE_SHA_B)),
    },
    invalid: {
      input: "edit mirror host only",
      turns: readEdit(GRADLE_PATH, gradleProperties("gradle-8.10.2-bin.zip", GRADLE_SHA_A, "mirror.invalid"), gradleProperties("gradle-8.10.2-bin.zip", GRADLE_SHA_A, "alt.invalid")),
    },
  },
  {
    id: "E35", upstreamId: "compose-port-binding", group: "E", module: "src/rules/compose-port-binding.ts", ticket: "T21",
    hit: {
      input: "edit ops/compose.yaml short port mapping losing explicit loopback binding",
      turns: readEdit("ops/compose.yaml", composeYaml('"127.0.0.1:8080:80"'), composeYaml('"8080:80/tcp"')),
      hintIncludes: ["ops/compose.yaml", "8080:80/tcp", "省略地址"],
    },
    silent: {
      input: "edit port mapping to long syntax target (different shape)",
      turns: readEdit("compose.yaml", composeYaml('"127.0.0.1:8080:80"'), composeYaml("target: 80")),
    },
    invalid: {
      input: "same loopback removal edit in compose.override.yml (override ignored)",
      turns: readEdit("compose.override.yml", composeYaml('"127.0.0.1:8080:80"'), composeYaml('"8080:80"')),
    },
  },
  {
    id: "E36", upstreamId: "terraform-address", group: "E", module: "src/rules/terraform-address.ts", ticket: "T21",
    hit: {
      input: "edit main.tf renaming resource address without moved/removed declaration",
      turns: readEdit("main.tf", tfResource("terraform_data", "legacy"), tfResource("terraform_data", "billing")),
      hintIncludes: ["terraform_data.legacy", "不推断必然销毁"],
    },
    silent: {
      input: "rename with matching moved block",
      turns: readEdit(
        "main.tf",
        tfResource("terraform_data", "legacy"),
        `${tfResource("terraform_data", "billing")}\nmoved {\n  to   = terraform_data.billing\n  from = terraform_data.legacy\n}\n`,
      ),
    },
    invalid: {
      input: "same address removal edit failed (isError:true)",
      turns: readEdit("main.tf", tfResource("terraform_data", "legacy"), tfResource("terraform_data", "billing"), [], { isError: true }),
    },
  },
  {
    id: "E37", upstreamId: "http-route-guard", group: "E", module: "src/rules/http-route-guard.ts", ticket: "T22",
    hit: {
      input: "edit route response removing total while seen client still reads total",
      turns: readEdit("src/server/routes.ts", ROUTE_BEFORE, ROUTE_AFTER, [["src/client/orders.ts", CLIENT_OLD]]),
      hintIncludes: ["GET /api/orders/:id", "total", "src/client/orders.ts:4"],
    },
    silent: {
      input: "same route change with already synced client",
      turns: readEdit("src/server/routes.ts", ROUTE_BEFORE, ROUTE_AFTER, [["src/client/orders.ts", CLIENT_SYNCED]]),
    },
    invalid: {
      input: "same route change without seen client",
      turns: readEdit("src/server/routes.ts", ROUTE_BEFORE, ROUTE_AFTER),
    },
  },
  {
    id: "E38", upstreamId: "pubsub-contract-guard", group: "E", module: "src/rules/pubsub-contract-guard.ts", ticket: "T22",
    hit: {
      input: "edit publisher payload removing total while seen subscriber reads total",
      turns: readEdit("src/events/orders.ts", PUBLISH_BEFORE, PUBLISH_AFTER, [["src/projections/summary.ts", SUBSCRIBER_OLD]]),
      hintIncludes: ["order.created", "total", "src/projections/summary.ts:3"],
    },
    silent: {
      input: "same payload change with already synced subscriber",
      turns: readEdit("src/events/orders.ts", PUBLISH_BEFORE, PUBLISH_AFTER, [["src/projections/summary.ts", SUBSCRIBER_SYNCED]]),
    },
    invalid: {
      input: "same payload change without seen subscriber",
      turns: readEdit("src/events/orders.ts", PUBLISH_BEFORE, PUBLISH_AFTER),
    },
  },
  {
    id: "E39", upstreamId: "schema-query-guard", group: "E", module: "src/rules/schema-query-guard.ts", ticket: "T22",
    hit: {
      input: "edit SQL schema removing total while seen query still selects total",
      turns: readEdit("db/schema.sql", SCHEMA_BEFORE, SCHEMA_AFTER, [["src/db/orders.ts", QUERY_OLD]]),
      hintIncludes: ["orders", "total", "src/db/orders.ts:3"],
    },
    silent: {
      input: "same schema change with already synced query",
      turns: readEdit("db/schema.sql", SCHEMA_BEFORE, SCHEMA_AFTER, [["src/db/orders.ts", QUERY_SYNCED]]),
    },
    invalid: {
      input: "same schema change without seen query",
      turns: readEdit("db/schema.sql", SCHEMA_BEFORE, SCHEMA_AFTER),
    },
  },
  {
    id: "E40", upstreamId: "exception-contract-guard", group: "E", module: "src/rules/exception-contract-guard.ts", ticket: "T23",
    hit: {
      input: "edit quota.mjs changing thrown class QuotaError to LimitError while seen handler checks QuotaError",
      turns: readEdit("src/quota.mjs", QUOTA_BEFORE, QUOTA_AFTER, [["src/errors.mjs", ERRORS_BEFORE], ["src/handler.mjs", HANDLER]]),
      hintIncludes: ["src/quota.mjs", "src/handler.mjs", "判别值"],
    },
    silent: {
      input: "edit handler to accept both errors (already synced)",
      turns: readEdit(
        "src/handler.mjs",
        HANDLER,
        HANDLER.replace('if (err instanceof QuotaError && err.code === "E_QUOTA") return 429;', 'if ((err instanceof QuotaError || err instanceof LimitError) && err.code !== "E_OTHER") return 429;'),
        [["src/errors.mjs", ERRORS_BEFORE], ["src/quota.mjs", QUOTA_AFTER]],
      ),
    },
    invalid: {
      input: "same quota class change without seen handler",
      turns: readEdit("src/quota.mjs", QUOTA_BEFORE, QUOTA_AFTER, [["src/errors.mjs", ERRORS_BEFORE]]),
    },
  },
  {
    id: "E41", upstreamId: "return-shape-guard", group: "E", module: "src/rules/return-shape-guard.ts", ticket: "T23",
    hit: {
      input: "edit summary.mjs removing top-level total while seen cart reads summary.total",
      turns: readEdit("src/summary.mjs", SUMMARY_BEFORE, SUMMARY_AFTER, [["src/cart.mjs", CART]]),
      hintIncludes: ["src/summary.mjs", "buildSummary", "total", "src/cart.mjs:5"],
    },
    silent: {
      input: "edit adding currency field only (additive change)",
      turns: readEdit("src/summary.mjs", SUMMARY_BEFORE, SUMMARY_ADD, [["src/cart.mjs", CART]]),
    },
    invalid: {
      input: "same key removal without seen caller",
      turns: readEdit("src/summary.mjs", SUMMARY_BEFORE, SUMMARY_AFTER),
    },
  },
  {
    id: "E42", upstreamId: "json-wire-guard", group: "E", module: "src/rules/json-wire-guard.ts", ticket: "T23",
    hit: {
      input: "edit summary.mjs returning Set/BigInt while seen api calls plain JSON.stringify",
      turns: readEdit("src/summary.mjs", WIRE_BEFORE, WIRE_AFTER, [["src/api.mjs", WIRE_API]]),
      hintIncludes: ["src/summary.mjs", "summarize", "BigInt", "Set", "src/api.mjs:4"],
    },
    silent: {
      input: "edit same non-JSON values with custom replacer in API (excluded)",
      turns: readEdit("src/summary.mjs", WIRE_BEFORE, WIRE_AFTER, [
        ["src/api.mjs", 'import { summarize } from "./summary.mjs";\nconst replacer = (_key, value) => (value instanceof Set ? [...value] : value);\nexport function respond(tags) {\n  return JSON.stringify(summarize(tags), replacer);\n}\n'],
      ]),
    },
    invalid: {
      input: "same non-JSON change without seen JSON serialization boundary",
      turns: readEdit("src/summary.mjs", WIRE_BEFORE, WIRE_AFTER),
    },
  },
  {
    id: "E43", upstreamId: "retry-idempotency-guard", group: "E", module: "src/rules/retry-idempotency-guard.ts", ticket: "T24",
    hit: {
      input: "edit src/retry.js wrapping db.insert in a new retry loop",
      turns: readEdit("src/retry.js", RETRY_BEFORE, RETRY_AFTER),
      hintIncludes: ["src/retry.js", "deliverOrder", "db.insert", "幂等"],
    },
    silent: {
      input: "edit wrapping read-only db.find in a retry loop",
      turns: readEdit(
        "src/retry.js",
        "export async function findOrder(db, id) {\n  await db.find(id);\n}\n",
        "export async function findOrder(db, id) {\n  for (let attempt = 0; attempt < 3; attempt += 1) {\n    try {\n      await db.find(id);\n      return;\n    } catch (error) {\n      if (attempt === 2) throw error;\n    }\n  }\n}\n",
      ),
    },
    invalid: {
      input: "same retry wrapping edit without prior read of src/retry.js",
      turns: [edit("src/retry.js", RETRY_BEFORE, RETRY_AFTER)],
    },
  },
  {
    id: "E44", upstreamId: "acquire-release-guard", group: "E", module: "src/rules/acquire-release-guard.ts", ticket: "T24",
    hit: {
      input: "edit src/lock.js adding early return between lock.acquire and lock.release",
      turns: readEdit("src/lock.js", LOCK_BEFORE, LOCK_AFTER),
      hintIncludes: ["src/lock.js", "withLock", "lock.acquire", "lock.release"],
    },
    silent: {
      input: "edit adding a return after lock.release (protected exit)",
      turns: readEdit("src/lock.js", LOCK_BEFORE, LOCK_SAFE_AFTER),
    },
    invalid: {
      input: "same early return edit without prior read of src/lock.js",
      turns: [edit("src/lock.js", LOCK_BEFORE, LOCK_AFTER)],
    },
  },
  {
    id: "E45", upstreamId: "hoare-shared-guard", group: "E", module: "src/rules/hoare-shared-guard.ts", ticket: "T25",
    hit: {
      input: "edit policy.mjs mutating shallow copy nested tags of seen DEFAULT_POLICY",
      turns: readEdit("src/services/policy.mjs", POLICY_BEFORE, POLICY_AFTER, [["src/config/defaults.mjs", DEFAULTS_FILE]]),
      hintIncludes: ["src/services/policy.mjs", "DEFAULT_POLICY", "tags"],
    },
    silent: {
      input: "edit policy.mjs mutating an independent deep copy of tags",
      turns: readEdit("src/services/policy.mjs", POLICY_BEFORE, POLICY_COPY_AFTER, [["src/config/defaults.mjs", DEFAULTS_FILE]]),
    },
    invalid: {
      input: "same shallow mutation edit without seen defaults module",
      turns: readEdit("src/services/policy.mjs", POLICY_BEFORE, POLICY_AFTER),
    },
  },
  {
    id: "E46", upstreamId: "gray-async-toctou-guard", group: "E", module: "src/rules/gray-async-toctou-guard.ts", ticket: "T25",
    hit: {
      input: "edit spend.mjs adding await between balance check and write",
      turns: readEdit("src/services/spend.mjs", SPEND_BEFORE, SPEND_AFTER),
      hintIncludes: ["src/services/spend.mjs", "walletRepo"],
    },
    silent: {
      input: "edit spend.mjs performing synchronous update without new await",
      turns: readEdit("src/services/spend.mjs", SPEND_BEFORE, SPEND_SYNC_AFTER),
    },
    invalid: {
      input: "same await window edit without prior read of spend.mjs",
      turns: [edit("src/services/spend.mjs", SPEND_BEFORE, SPEND_AFTER)],
    },
  },
];
