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
import { QUESTION, runPairedWithReset, SENTINEL, writeProjectFile } from "./t11-helpers.mjs";

const DJANGO_MANAGE = "from django.core.management import execute_from_command_line\n";
const DJANGO_MODELS = "from django.db import models\n\nclass Order(models.Model):\n    name = models.CharField(max_length=50)\n";
const DJANGO_MODELS_UPDATED =
  "from django.db import models\n\nclass Order(models.Model):\n" +
  "    name = models.CharField(max_length=50)\n" +
  "    total = models.DecimalField(max_digits=8, decimal_places=2)\n";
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
const DJANGO_MIGRATION_UPDATED = DJANGO_MIGRATION.replace(
  "    operations = [\n",
  "    operations = [\n        migrations.RemoveField(\n            model_name=\"item\",\n            name=\"tax\",\n        ),\n",
);
const RAILS_GEMFILE = 'source "https://rubygems.org"\ngem "rails", "~> 7.1"\n';
const RAILS_MIGRATION = "class Cleanup < ActiveRecord::Migration[7.1]\n  def up\n  end\nend\n";
const RAILS_MIGRATION_UPDATED = RAILS_MIGRATION.replace(
  "  def up\n",
  "  def up\n    remove_column :items, :tax, :decimal\n",
);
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

function e28Hint(path, count) {
  return `${SOURCE_LABEL} 本次编辑改变 Django 模型文件 ${path} 的字段结构（${count} 处）；不授权生成或应用迁移，请核对迁移归属与项目流程。`;
}

function e28WriteHint(path, count) {
  return `${SOURCE_LABEL} 本次写入确认 Django 模型文件 ${path} 的字段结构（${count} 个字段声明）；不授权生成或应用迁移，请核对迁移归属与项目流程。`;
}

function e29Hint(path, delta) {
  return `${SOURCE_LABEL} 本次编辑在 Django 迁移 ${path} 的 operations 新增 ${delta} 个直接移除操作（RemoveField/DeleteModel）；不推断改名，不授权迁移，请核对数据保留。`;
}

function e30Hint(path, delta) {
  return `${SOURCE_LABEL} 本次编辑在 Rails 迁移 ${path} 的 up/change 新增 ${delta} 个明确删列或删表操作；不授权迁移，请核对旧数据依赖与迁移归属。`;
}

function e31Hint(path) {
  return `${SOURCE_LABEL} 本次编辑直接修改 Rails 结构快照 ${path} 的结构指令；仅改快照不会更新既有数据库，不授权迁移，请与对应迁移核对。`;
}

function toolCalls(name, args) {
  return { kind: "toolCalls", calls: [{ name, args }] };
}

function readCall(path) {
  return toolCalls("read", { path });
}

function editCall(path, oldText, newText) {
  return toolCalls("edit", { path, edits: [{ oldText, newText }] });
}

function toolTurns(run) {
  return run.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
}

test("T20 Django E28/E29 real Pi 1.12.0 session delivers source-labeled hints only for structural model and direct migration changes", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = (target) => {
      const cwd = target.projectDir;
      writeProjectFile(target, cwd, "manage.py", DJANGO_MANAGE);
      writeProjectFile(target, cwd, "api/orders/models.py", DJANGO_MODELS);
      writeProjectFile(target, cwd, "api/shop/migrations/0007_cleanup.py", DJANGO_MIGRATION);
    };
    const responses = [
      readCall("manage.py"),
      readCall("api/orders/models.py"),
      editCall(
        "api/orders/models.py",
        "    name = models.CharField(max_length=50)\n",
        "    name = models.CharField(max_length=50)\n    total = models.DecimalField(max_digits=8, decimal_places=2)\n",
      ),
      readCall("api/orders/models.py"),
      editCall("api/orders/models.py", "class Order(models.Model):\n", "class Order(models.Model):\n    # note\n"),
      readCall("api/shop/migrations/0007_cleanup.py"),
      editCall(
        "api/shop/migrations/0007_cleanup.py",
        "    operations = [\n",
        "    operations = [\n        migrations.RemoveField(\n            model_name=\"item\",\n            name=\"tax\",\n        ),\n",
      ),
      readCall("api/shop/migrations/0007_cleanup.py"),
      editCall(
        "api/shop/migrations/0007_cleanup.py",
        "    operations = [\n",
        "    operations = [\n        migrations.SeparateDatabaseAndState(\n            state_operations=[migrations.DeleteModel(name=\"Order\")],\n        ),\n",
      ),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, setup, { responses });
    const expectedE28 = e28Hint("api/orders/models.py", 1);
    const expectedE29 = e29Hint("api/shop/migrations/0007_cleanup.py", 1);
    assert.ok(Buffer.byteLength(expectedE28, "utf8") <= 256);
    assert.ok(Buffer.byteLength(expectedE29, "utf8") <= 256);
    const edits = assertHintDeliveries(baseline, loaded, [expectedE28, expectedE29]);
    assert.equal(edits.length, 2);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);

    const turns = toolTurns(loaded);
    assert.equal(turns.length, 9);
    assert.equal(edits[0].targetId, turns[2].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turns[6].toolResultEntryIds[0]);
    assert.equal(turns[2].toolResults[0].toolName, "edit");
    assert.equal(turns[3].toolResults[0].toolName, "read");
    assert.equal(turns[4].toolResults[0].toolName, "edit");
    assert.ok(!edits.some((edit) => edit.targetId === turns[4].toolResultEntryIds[0]), "comment-only model edit must stay silent");
    assert.ok(!edits.some((edit) => edit.targetId === turns[8].toolResultEntryIds[0]), "state-only migration edit must stay silent");
    assert.equal(edits[0].replacement.content.length, 2);
    assert.equal(edits[0].replacement.content[0].text, "Successfully replaced 1 block(s) in api/orders/models.py.");
    assert.deepEqual(edits[0].replacement.content[1], { type: "text", text: expectedE28 });
    assert.equal(edits[1].replacement.content[0].text, "Successfully replaced 1 block(s) in api/shop/migrations/0007_cleanup.py.");
    assert.deepEqual(edits[1].replacement.content[1], { type: "text", text: expectedE29 });
    assert.equal(expectedE28.includes("total"), false);
    assert.equal(expectedE29.includes("tax"), false);

    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 6).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 7).length, 2);
    assert.equal(findHintBlocksInRequest(loaded, 9).length, 2);
    for (const index of [3, 4, 5, 6]) {
      const hints = findHintBlocksInRequest(loaded, index);
      assert.ok(hints.every((item) => item.toolName === "edit" && item.isError === false), `request ${index} must not attach to read`);
    }
  } finally {
    project.cleanup();
  }
});

test("T20 Rails E30/E31 real Pi 1.12.0 session delivers source-labeled hints for forward removals and direct snapshot edits", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = (target) => {
      const cwd = target.projectDir;
      writeProjectFile(target, cwd, "Gemfile", RAILS_GEMFILE);
      writeProjectFile(target, cwd, "db/migrate/20261224090000_cleanup.rb", RAILS_MIGRATION);
      writeProjectFile(target, cwd, "db/schema.rb", RAILS_SCHEMA);
    };
    const responses = [
      readCall("Gemfile"),
      readCall("db/migrate/20261224090000_cleanup.rb"),
      editCall(
        "db/migrate/20261224090000_cleanup.rb",
        "  def up\n",
        "  def up\n    remove_column :items, :tax, :decimal\n",
      ),
      readCall("db/migrate/20261224090000_cleanup.rb"),
      editCall(
        "db/migrate/20261224090000_cleanup.rb",
        "  end\nend\n",
        "  end\n\n  def down\n    remove_column :items, :tax\n  end\nend\n",
      ),
      readCall("db/schema.rb"),
      editCall("db/schema.rb", '    t.string "sku", null: false\n', '    t.string "sku"\n'),
      readCall("db/schema.rb"),
      editCall(
        "db/schema.rb",
        "ActiveRecord::Schema[7.1].define(version: 2024_0101_000000) do",
        "ActiveRecord::Schema[7.1].define(version: 2024_0102_000000) do",
      ),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, setup, { responses });
    const expectedE30 = e30Hint("db/migrate/20261224090000_cleanup.rb", 1);
    const expectedE31 = e31Hint("db/schema.rb");
    assert.ok(Buffer.byteLength(expectedE30, "utf8") <= 256);
    assert.ok(Buffer.byteLength(expectedE31, "utf8") <= 256);
    const edits = assertHintDeliveries(baseline, loaded, [expectedE30, expectedE31]);
    assert.equal(edits.length, 2);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(finalAssistantText(loaded), QUESTION);

    const turns = toolTurns(loaded);
    assert.equal(turns.length, 9);
    assert.equal(edits[0].targetId, turns[2].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turns[6].toolResultEntryIds[0]);
    assert.ok(!edits.some((edit) => edit.targetId === turns[4].toolResultEntryIds[0]), "down-only migration edit must stay silent");
    assert.ok(!edits.some((edit) => edit.targetId === turns[8].toolResultEntryIds[0]), "version bump must stay silent");
    assert.equal(edits[0].replacement.content.length, 2);
    assert.deepEqual(edits[0].replacement.content[1], { type: "text", text: expectedE30 });
    assert.deepEqual(edits[1].replacement.content[1], { type: "text", text: expectedE31 });
    assert.equal(expectedE30.includes("items"), false);
    assert.equal(expectedE31.includes("sku"), false);

    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 6).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 7).length, 2);
    assert.equal(findHintBlocksInRequest(loaded, 9).length, 2);
    for (const index of [3, 4, 5, 6]) {
      const hints = findHintBlocksInRequest(loaded, index);
      assert.ok(hints.every((item) => item.toolName === "edit" && item.isError === false), `request ${index} must not attach to read`);
    }
  } finally {
    project.cleanup();
  }
});

test("T20 real Pi 1.12.0 session stays silent without replayable prior reads, after unknown writes and handles writes without prior model reads", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = (target) => {
      const cwd = target.projectDir;
      writeProjectFile(target, cwd, "manage.py", DJANGO_MANAGE);
      writeProjectFile(target, cwd, "api/orders/models.py", DJANGO_MODELS);
      writeProjectFile(target, cwd, "api/shop/migrations/0007_cleanup.py", DJANGO_MIGRATION);
    };
    const responses = [
      readCall("manage.py"),
      editCall(
        "api/orders/models.py",
        "    name = models.CharField(max_length=50)\n",
        "    name = models.CharField(max_length=50)\n    total = models.DecimalField(max_digits=8, decimal_places=2)\n",
      ),
      readCall("api/shop/migrations/0007_cleanup.py"),
      toolCalls("bash", { command: "printf 'note\\n' > note.txt" }),
      readCall("manage.py"),
      editCall(
        "api/shop/migrations/0007_cleanup.py",
        "    operations = [\n",
        "    operations = [\n        migrations.DeleteModel(name=\"Order\"),\n",
      ),
      toolCalls("write", { path: "api/orders/models.py", content: DJANGO_MODELS_UPDATED }),
      toolCalls("write", {
        path: "api/orders/models.py",
        content: "from dataclasses import dataclass\n\n@dataclass\nclass Order:\n    name: str\n",
      }),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairedWithReset(project, setup, { responses });
    const expected = e28WriteHint("api/orders/models.py", 2);
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    const turns = toolTurns(loaded);
    assert.equal(turns.length, 8);
    assert.ok(!edits.some((edit) => edit.targetId === turns[1].toolResultEntryIds[0]), "edit without prior model read must stay silent");
    assert.ok(!edits.some((edit) => edit.targetId === turns[5].toolResultEntryIds[0]), "edit invalidated by unknown bash write must stay silent");
    assert.equal(edits[0].targetId, turns[6].toolResultEntryIds[0]);
    assert.equal(turns[6].toolResults[0].toolName, "write");
    assert.ok(!edits.some((edit) => edit.targetId === turns[7].toolResultEntryIds[0]), "dataclass write must stay silent");
    assert.deepEqual(edits[0].replacement.content[1], { type: "text", text: expected });
    assert.equal(findHintBlocksInRequest(loaded, 5).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 6).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 7).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 8).length, 1);

    const untrustedProject = createProject();
    try {
      const setupUntrusted = (target) => {
        writeProjectFile(target, target.projectDir, "manage.py", DJANGO_MANAGE);
        writeProjectFile(target, target.projectDir, "api/orders/models.py", DJANGO_MODELS);
      };
      const untrustedResponses = [
        readCall("manage.py"),
        readCall("api/orders/models.py"),
        editCall(
          "api/orders/models.py",
          "    name = models.CharField(max_length=50)\n",
          "    name = models.CharField(max_length=50)\n    total = models.DecimalField(max_digits=8, decimal_places=2)\n",
        ),
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ];
      const untrusted = runPairedWithReset(untrustedProject, setupUntrusted, {
        responses: untrustedResponses,
        untrusted: true,
      });
      assertSilentRun(untrusted.baseline, untrusted.loaded);
      assert.equal(untrusted.loaded.probeRecords.find((record) => record.kind === "tool_result")?.trusted, false);
    } finally {
      untrustedProject.cleanup();
    }
  } finally {
    project.cleanup();
  }
});
