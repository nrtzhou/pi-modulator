import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { bashRecord, editTurn, readRecord, writeTurn } from "./t20-helpers.mjs";

const DJANGO_MANAGE = "from django.core.management import execute_from_command_line\n";
const DJANGO_MODELS = "from django.db import models\n\nclass Order(models.Model):\n    name = models.CharField(max_length=50)\n";

function ruleIds(candidates) {
  return candidates.map((candidate) => candidate.ruleId);
}

test("E28 django-schema: edit or write changing confirmed Django model fields reports the model file once", () => {
  const records = [readRecord("manage.py", DJANGO_MANAGE), readRecord("api/orders/models.py", DJANGO_MODELS)];
  const addField = [
    {
      oldText: "    name = models.CharField(max_length=50)\n",
      newText: "    name = models.CharField(max_length=50)\n    total = models.DecimalField(max_digits=8, decimal_places=2)\n",
    },
  ];
  const hit = evaluateRules(editTurn({ path: "api/orders/models.py", before: DJANGO_MODELS, edits: addField, records }));
  assert.deepEqual(ruleIds(hit), ["E28"]);
  assert.equal(hit[0].upstreamId, "django-schema");
  assert.ok(hit[0].hint.startsWith(SOURCE_LABEL));
  assert.match(hit[0].hint, /api\/orders\/models\.py/);
  assert.match(hit[0].hint, /1/);
  assert.ok(Buffer.byteLength(hit[0].hint, "utf8") <= 256);
  assert.ok(!hit[0].hint.includes("DecimalField"));
  assert.ok(!hit[0].hint.includes("total"));
  assert.ok(!hit[0].hint.includes("max_length"));

  const optionChange = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: [
        {
          oldText: "    name = models.CharField(max_length=50)\n",
          newText: "    name = models.CharField(max_length=120)\n",
        },
      ],
      records,
    }),
  );
  assert.deepEqual(ruleIds(optionChange), ["E28"]);
  assert.ok(Buffer.byteLength(optionChange[0].hint, "utf8") <= 256);

  const removal = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: [{ oldText: "    name = models.CharField(max_length=50)\n", newText: "" }],
      records,
    }),
  );
  assert.deepEqual(ruleIds(removal), ["E28"]);

  const written = evaluateRules(
    writeTurn({
      path: "api/orders/models.py",
      content: DJANGO_MODELS,
      records: [readRecord("manage.py", DJANGO_MANAGE)],
    }),
  );
  assert.deepEqual(ruleIds(written), ["E28"]);
  assert.ok(written[0].hint.startsWith(SOURCE_LABEL));
  assert.match(written[0].hint, /api\/orders\/models\.py/);
  assert.ok(Buffer.byteLength(written[0].hint, "utf8") <= 256);

  const requirementsProject = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [
        readRecord("requirements.txt", "requests\nDjango>=4.2,<6\n"),
        readRecord("api/orders/models.py", DJANGO_MODELS),
      ],
    }),
  );
  assert.deepEqual(ruleIds(requirementsProject), ["E28"]);
});

test("E28 django-schema: dataclasses, non-field edits, foreign project evidence and nested boundaries stay silent while content-confirmed models need no visible manifest", () => {
  const dataclassText = "from dataclasses import dataclass\n\n@dataclass\nclass Order:\n    name: str\n";
  const dataclassEdit = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: dataclassText,
      edits: [{ oldText: "    name: str\n", newText: "    name: str\n    total: float\n" }],
      records: [readRecord("manage.py", DJANGO_MANAGE), readRecord("api/orders/models.py", dataclassText)],
    }),
  );
  assert.deepEqual(ruleIds(dataclassEdit), []);

  const methodOnly = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: [
        {
          oldText: "    name = models.CharField(max_length=50)\n",
          newText: "    name = models.CharField(max_length=50)\n\n    def __str__(self):\n        return self.name\n",
        },
      ],
      records: [readRecord("manage.py", DJANGO_MANAGE), readRecord("api/orders/models.py", DJANGO_MODELS)],
    }),
  );
  assert.deepEqual(ruleIds(methodOnly), []);

  const addField = [
    {
      oldText: "    name = models.CharField(max_length=50)\n",
      newText: "    name = models.CharField(max_length=50)\n    total = models.DecimalField(max_digits=8, decimal_places=2)\n",
    },
  ];
  const contentConfirmed = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [readRecord("api/orders/models.py", DJANGO_MODELS)],
    }),
  );
  assert.deepEqual(ruleIds(contentConfirmed), ["E28"]);

  const flaskProject = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [
        readRecord("pyproject.toml", '[project]\ndependencies = ["flask"]\n'),
        readRecord("api/orders/models.py", DJANGO_MODELS),
      ],
    }),
  );
  assert.deepEqual(ruleIds(flaskProject), []);

  const nestedBoundary = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [
        readRecord("manage.py", DJANGO_MANAGE),
        readRecord("api/orders/pyproject.toml", '[project]\ndependencies = ["flask"]\n'),
        readRecord("api/orders/models.py", DJANGO_MODELS),
      ],
    }),
  );
  assert.deepEqual(ruleIds(nestedBoundary), []);

  const ignoredPath = evaluateRules(
    editTurn({
      path: "examples/api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [
        readRecord("examples/api/manage.py", DJANGO_MANAGE),
        readRecord("examples/api/orders/models.py", DJANGO_MODELS),
      ],
    }),
  );
  assert.deepEqual(ruleIds(ignoredPath), []);
});

test("E28 django-schema: missing, hidden, partial or invalidated prior reads and invalid edit evidence stay silent", () => {
  const addField = [
    {
      oldText: "    name = models.CharField(max_length=50)\n",
      newText: "    name = models.CharField(max_length=50)\n    total = models.DecimalField(max_digits=8, decimal_places=2)\n",
    },
  ];
  const manage = readRecord("manage.py", DJANGO_MANAGE);
  const noModelRead = evaluateRules(
    editTurn({ path: "api/orders/models.py", before: DJANGO_MODELS, edits: addField, records: [manage] }),
  );
  assert.deepEqual(ruleIds(noModelRead), []);

  const hiddenRead = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [manage, readRecord("api/orders/models.py", DJANGO_MODELS, { visible: false })],
    }),
  );
  assert.deepEqual(ruleIds(hiddenRead), []);

  const partialRead = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [manage, readRecord("api/orders/models.py", DJANGO_MODELS, { offset: 2 })],
    }),
  );
  assert.deepEqual(ruleIds(partialRead), []);

  const unknownBash = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [
        manage,
        readRecord("api/orders/models.py", DJANGO_MODELS),
        bashRecord("printf 'x' > api/orders/models.py"),
      ],
    }),
  );
  assert.deepEqual(ruleIds(unknownBash), []);

  const readonlyGit = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [manage, readRecord("api/orders/models.py", DJANGO_MODELS), bashRecord("git status --short")],
    }),
  );
  assert.deepEqual(ruleIds(readonlyGit), ["E28"]);

  const failed = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [manage, readRecord("api/orders/models.py", DJANGO_MODELS)],
      overrides: { isError: true },
    }),
  );
  assert.deepEqual(ruleIds(failed), []);

  const badPatch = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: DJANGO_MODELS,
      edits: addField,
      records: [manage, readRecord("api/orders/models.py", DJANGO_MODELS)],
      overrides: { details: { patch: "--- api/orders/models.py\n+++ api/orders/models.py\n@@ -1,1 +1,1 @@\n-x\n+y\n", diff: "+ 1 y", firstChangedLine: 1 } },
    }),
  );
  assert.deepEqual(ruleIds(badPatch), []);

  const longPath = `${"a".repeat(130)}/models.py`;
  const tooLong = evaluateRules(
    editTurn({
      path: longPath,
      before: DJANGO_MODELS,
      edits: addField,
      records: [manage, readRecord(longPath, DJANGO_MODELS)],
    }),
  );
  assert.deepEqual(ruleIds(tooLong), []);
});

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

function djangoMigrationTurn({ path = "api/shop/migrations/0007_cleanup.py", before = DJANGO_MIGRATION, edits, records, overrides } = {}) {
  const baseRecords = records ?? [
    readRecord("manage.py", DJANGO_MANAGE),
    readRecord(path, before),
  ];
  return editTurn({ path, before, edits, records: baseRecords, ...(overrides ? { overrides } : {}) });
}

test("E29 django-removal: edit adding direct RemoveField or DeleteModel to numbered migration operations reports the delta", () => {
  const removeField = [
    {
      oldText: "    operations = [\n",
      newText:
        "    operations = [\n" +
        "        migrations.RemoveField(\n" +
        '            model_name="item",\n' +
        '            name="tax",\n' +
        "        ),\n",
    },
  ];
  const hit = evaluateRules(djangoMigrationTurn({ edits: removeField }));
  assert.deepEqual(ruleIds(hit), ["E29"]);
  assert.equal(hit[0].upstreamId, "django-removal");
  assert.ok(hit[0].hint.startsWith(SOURCE_LABEL));
  assert.match(hit[0].hint, /api\/shop\/migrations\/0007_cleanup\.py/);
  assert.match(hit[0].hint, /1/);
  assert.ok(!hit[0].hint.includes("item"));
  assert.ok(!hit[0].hint.includes("tax"));
  assert.ok(Buffer.byteLength(hit[0].hint, "utf8") <= 256);

  const deleteModel = [
    {
      oldText: "    operations = [\n",
      newText:
        "    operations = [\n" +
        '        migrations.DeleteModel(name="Order"),\n',
    },
  ];
  const deleted = evaluateRules(djangoMigrationTurn({ edits: deleteModel }));
  assert.deepEqual(ruleIds(deleted), ["E29"]);

  const twoRemovals = [
    {
      oldText: "    operations = [\n",
      newText:
        "    operations = [\n" +
        '        migrations.RemoveField(model_name="item", name="tax"),\n' +
        '        migrations.DeleteModel(name="Order"),\n',
    },
  ];
  const doubled = evaluateRules(djangoMigrationTurn({ edits: twoRemovals }));
  assert.deepEqual(ruleIds(doubled), ["E29"]);
  assert.match(doubled[0].hint, /2/);

  const existingRemoval = DJANGO_MIGRATION.replace(
    "    operations = [\n",
    '    operations = [\n        migrations.RemoveField(model_name="item", name="tax"),\n',
  );
  const increment = evaluateRules(
    djangoMigrationTurn({
      before: existingRemoval,
      edits: [
        {
          oldText: '        migrations.RemoveField(model_name="item", name="tax"),\n',
          newText:
            '        migrations.RemoveField(model_name="item", name="tax"),\n' +
            '        migrations.DeleteModel(name="Order"),\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(increment), ["E29"]);
  assert.match(increment[0].hint, /1/);
});

test("E29 django-removal: state-only operations, renames, comments/SQL, nested calls and unchanged counts stay silent", () => {
  const stateOnly = [
    {
      oldText: "    operations = [\n",
      newText:
        "    operations = [\n" +
        "        migrations.SeparateDatabaseAndState(\n" +
        "            state_operations=[\n" +
        '                migrations.DeleteModel(name="Order"),\n' +
        "            ],\n" +
        "        ),\n",
    },
  ];
  assert.deepEqual(ruleIds(evaluateRules(djangoMigrationTurn({ edits: stateOnly }))), []);

  const rename = [
    {
      oldText: "    operations = [\n",
      newText:
        "    operations = [\n" +
        '        migrations.RenameField(model_name="item", old_name="tax", new_name="vat"),\n',
    },
  ];
  assert.deepEqual(ruleIds(evaluateRules(djangoMigrationTurn({ edits: rename }))), []);

  const commentAndSql = [
    {
      oldText: "    operations = [\n",
      newText:
        "    operations = [\n" +
        '        # migrations.DeleteModel(name="Order"),\n' +
        '        migrations.RunSQL("migrations.DeleteModel(name=\\"Order\\")"),\n',
    },
  ];
  assert.deepEqual(ruleIds(evaluateRules(djangoMigrationTurn({ edits: commentAndSql }))), []);

  const existingRemoval = DJANGO_MIGRATION.replace(
    "    operations = [\n",
    '    operations = [\n        migrations.RemoveField(model_name="item", name="tax"),\n',
  );
  const unchangedCount = evaluateRules(
    djangoMigrationTurn({
      before: existingRemoval,
      edits: [
        {
          oldText: '        migrations.RemoveField(model_name="item", name="tax"),\n',
          newText: '        migrations.RemoveField(model_name="item", name="vat"),\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(unchangedCount), []);

  const outsideList = evaluateRules(
    djangoMigrationTurn({
      edits: [
        {
          oldText: "    operations = [\n",
          newText:
            "    extra = migrations.DeleteModel(name=\"Order\")\n" +
            "    operations = [\n",
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(outsideList), []);

  const addRemove = [
    {
      oldText: "    operations = [\n",
      newText: "    operations = [\n        migrations.DeleteModel(name=\"Order\"),\n",
    },
  ];
  assert.deepEqual(
    ruleIds(evaluateRules(djangoMigrationTurn({ path: "api/shop/migrations/cleanup.py", edits: addRemove }))),
    [],
  );
  assert.deepEqual(
    ruleIds(evaluateRules(djangoMigrationTurn({ path: "api/shop/0007_cleanup.py", edits: addRemove }))),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        djangoMigrationTurn({
          edits: addRemove,
          records: [readRecord("pyproject.toml", '[project]\ndependencies = ["flask"]\n'), readRecord("api/shop/migrations/0007_cleanup.py", DJANGO_MIGRATION)],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(evaluateRules(djangoMigrationTurn({ edits: addRemove, records: [readRecord("api/shop/migrations/0007_cleanup.py", DJANGO_MIGRATION)] }))),
    ["E29"],
  );
});

test("E29 django-removal: missing, hidden, partial or invalidated prior reads and invalid edit evidence stay silent", () => {
  const addRemove = [
    {
      oldText: "    operations = [\n",
      newText: "    operations = [\n        migrations.DeleteModel(name=\"Order\"),\n",
    },
  ];
  const path = "api/shop/migrations/0007_cleanup.py";
  const manage = readRecord("manage.py", DJANGO_MANAGE);
  assert.deepEqual(ruleIds(evaluateRules(djangoMigrationTurn({ edits: addRemove, records: [manage] }))), []);
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        djangoMigrationTurn({
          edits: addRemove,
          records: [manage, readRecord(path, DJANGO_MIGRATION, { visible: false })],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        djangoMigrationTurn({
          edits: addRemove,
          records: [manage, readRecord(path, DJANGO_MIGRATION, { offset: 3 })],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        djangoMigrationTurn({
          edits: addRemove,
          records: [manage, readRecord(path, DJANGO_MIGRATION), bashRecord("sed -i s/a/b/ " + path)],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(evaluateRules(djangoMigrationTurn({ edits: addRemove, overrides: { isError: true } }))),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        djangoMigrationTurn({
          edits: addRemove,
          overrides: { details: { patch: "--- x\n+++ x\n@@ -1,1 +1,1 @@\n-a\n+b\n", diff: "+ 1 b", firstChangedLine: 1 } },
        }),
      ),
    ),
    [],
  );
  const longPath = `api/shop/migrations/0007_${"a".repeat(120)}.py`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(djangoMigrationTurn({ path: longPath, edits: addRemove, records: [manage, readRecord(longPath, DJANGO_MIGRATION)] })),
    ),
    [],
  );
});

const RAILS_GEMFILE = 'source "https://rubygems.org"\ngem "rails", "~> 7.1"\n';
const RAILS_MIGRATION_UP = "class Cleanup < ActiveRecord::Migration[7.1]\n  def up\n  end\nend\n";
const RAILS_MIGRATION_CHANGE = "class Cleanup < ActiveRecord::Migration[7.1]\n  def change\n  end\nend\n";
const RAILS_MIGRATION_PATH = "db/migrate/20261224090000_cleanup.rb";

function railsMigrationTurn({ path = RAILS_MIGRATION_PATH, before = RAILS_MIGRATION_UP, edits, records, overrides } = {}) {
  return editTurn({
    path,
    before,
    edits,
    records: records ?? [readRecord("Gemfile", RAILS_GEMFILE), readRecord(path, before)],
    ...(overrides ? { overrides } : {}),
  });
}

test("E30 rails-removal: forward or change migrations adding explicit column/table removals report the migration file", () => {
  const removeColumn = [
    {
      oldText: "  def up\n  end\n",
      newText: "  def up\n    remove_column :items, :tax, :decimal\n  end\n",
    },
  ];
  const hit = evaluateRules(railsMigrationTurn({ edits: removeColumn }));
  assert.deepEqual(ruleIds(hit), ["E30"]);
  assert.equal(hit[0].upstreamId, "rails-removal");
  assert.ok(hit[0].hint.startsWith(SOURCE_LABEL));
  assert.match(hit[0].hint, /db\/migrate\/20261224090000_cleanup\.rb/);
  assert.ok(!hit[0].hint.includes("items"));
  assert.ok(!hit[0].hint.includes("tax"));
  assert.ok(Buffer.byteLength(hit[0].hint, "utf8") <= 256);

  const dropTable = evaluateRules(
    railsMigrationTurn({
      before: RAILS_MIGRATION_CHANGE,
      edits: [
        {
          oldText: "  def change\n  end\n",
          newText: '  def change\n    drop_table("orders")\n  end\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(dropTable), ["E30"]);

  for (const statement of [
    "    remove_columns :items, :tax, :subtotal, type: :decimal\n",
    "    remove_column :items, :tax if column_exists?(:items, :tax)\n",
    "    drop_table :orders if table_exists?(:orders)\n",
    "    drop_table(:orders)\n",
  ]) {
    const candidates = evaluateRules(
      railsMigrationTurn({
        edits: [{ oldText: "  def up\n  end\n", newText: `  def up\n${statement}  end\n` }],
      }),
    );
    assert.deepEqual(ruleIds(candidates), ["E30"], statement);
  }

  const selfUp = evaluateRules(
    railsMigrationTurn({
      before: "class Cleanup < ActiveRecord::Migration[7.1]\n  def self.up\n  end\nend\n",
      edits: [
        {
          oldText: "  def self.up\n  end\n",
          newText: "  def self.up\n    drop_table :orders\n  end\n",
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(selfUp), ["E30"]);

  const existingRemoval = RAILS_MIGRATION_UP.replace(
    "  def up\n",
    "  def up\n    remove_column :items, :tax\n",
  );
  const increment = evaluateRules(
    railsMigrationTurn({
      before: existingRemoval,
      edits: [
        {
          oldText: "    remove_column :items, :tax\n",
          newText: "    remove_column :items, :tax\n    drop_table :orders\n",
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(increment), ["E30"]);
  assert.match(increment[0].hint, /新增 1 个/);
});

test("E30 rails-removal: down migrations, nested reversible branches, dynamic helpers, guards and comments/SQL stay silent", () => {
  const downEdit = [
    {
      oldText: "  def down\n  end\n",
      newText: "  def down\n    remove_column :items, :tax\n  end\n",
    },
  ];
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          before: "class Cleanup < ActiveRecord::Migration[7.1]\n  def down\n  end\nend\n",
          edits: downEdit,
        }),
      ),
    ),
    [],
  );

  const reversible = [
    {
      oldText: "  def change\n  end\n",
      newText:
        "  def change\n" +
        "    reversible do |dir|\n" +
        "      dir.down do\n" +
        "        remove_column :items, :tax\n" +
        "      end\n" +
        "    end\n" +
        "  end\n",
    },
  ];
  assert.deepEqual(
    ruleIds(evaluateRules(railsMigrationTurn({ before: RAILS_MIGRATION_CHANGE, edits: reversible }))),
    [],
  );

  const dynamicAndGuards = [
    {
      oldText: "  def up\n  end\n",
      newText:
        "  def up\n" +
        "    remove_column name, column\n" +
        "    remove_columns :items, *obsolete\n" +
        "    remove_columns :items, :tax, *obsolete\n" +
        '    drop_table "order_#{suffix}"\n' +
        "    drop_table :orders if false\n" +
        "    remove_column :items, :tax if reverting?\n" +
        "    drop_table :orders unless migrating_up?\n" +
        "  end\n",
    },
  ];
  assert.deepEqual(ruleIds(evaluateRules(railsMigrationTurn({ edits: dynamicAndGuards }))), []);

  const heredoc = [
    {
      oldText: "  def up\n  end\n",
      newText:
        "  def up\n" +
        "    execute <<~SQL\n" +
        "      ALTER TABLE items DROP COLUMN tax;\n" +
        "      remove_column :items, :tax\n" +
        "    SQL\n" +
        "  end\n",
    },
  ];
  assert.deepEqual(ruleIds(evaluateRules(railsMigrationTurn({ edits: heredoc }))), []);

  const commentsAndNonRemoval = [
    {
      oldText: "  def up\n  end\n",
      newText:
        "  def up\n" +
        "    # drop_table :orders\n" +
        "    add_index :items, :sku\n" +
        "  end\n",
    },
  ];
  assert.deepEqual(ruleIds(evaluateRules(railsMigrationTurn({ edits: commentsAndNonRemoval }))), []);

  const existingRemoval = RAILS_MIGRATION_UP.replace(
    "  def up\n",
    "  def up\n    remove_column :items, :tax\n",
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          before: existingRemoval,
          edits: [
            {
              oldText: "    remove_column :items, :tax\n",
              newText: "    remove_column :items, :vat\n",
            },
          ],
        }),
      ),
    ),
    [],
  );

  const drop = [
    {
      oldText: "  def up\n  end\n",
      newText: "  def up\n    drop_table :orders\n  end\n",
    },
  ];
  assert.deepEqual(ruleIds(evaluateRules(railsMigrationTurn({ path: "db/migrate/helper.rb", edits: drop }))), []);
  assert.deepEqual(ruleIds(evaluateRules(railsMigrationTurn({ path: "db/seeds.rb", edits: drop }))), []);
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          edits: drop,
          records: [readRecord("Gemfile", 'gem "sinatra"\n'), readRecord(RAILS_MIGRATION_PATH, RAILS_MIGRATION_UP)],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          edits: drop,
          records: [
            readRecord("Gemfile", 'puts <<~EXAMPLE\ngem "rails"\nEXAMPLE\ngem "sinatra"\n'),
            readRecord(RAILS_MIGRATION_PATH, RAILS_MIGRATION_UP),
          ],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          edits: drop,
          records: [
            readRecord("Gemfile", RAILS_GEMFILE),
            readRecord("db/Gemfile", 'gem "sinatra"\n'),
            readRecord(RAILS_MIGRATION_PATH, RAILS_MIGRATION_UP),
          ],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          edits: drop,
          records: [readRecord(RAILS_MIGRATION_PATH, RAILS_MIGRATION_UP)],
        }),
      ),
    ),
    ["E30"],
  );
});

test("E30 rails-removal: missing, hidden, partial or invalidated prior reads and invalid edit evidence stay silent", () => {
  const drop = [
    {
      oldText: "  def up\n  end\n",
      newText: "  def up\n    drop_table :orders\n  end\n",
    },
  ];
  const gemfile = readRecord("Gemfile", RAILS_GEMFILE);
  assert.deepEqual(ruleIds(evaluateRules(railsMigrationTurn({ edits: drop, records: [gemfile] }))), []);
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          edits: drop,
          records: [gemfile, readRecord(RAILS_MIGRATION_PATH, RAILS_MIGRATION_UP, { visible: false })],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          edits: drop,
          records: [gemfile, readRecord(RAILS_MIGRATION_PATH, RAILS_MIGRATION_UP, { offset: 2 })],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          edits: drop,
          records: [gemfile, readRecord(RAILS_MIGRATION_PATH, RAILS_MIGRATION_UP), bashRecord("sed -i s/a/b/ x")],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(evaluateRules(railsMigrationTurn({ edits: drop, overrides: { isError: true } }))),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          edits: drop,
          overrides: { details: { patch: "--- x\n+++ x\n@@ -1,1 +1,1 @@\n-a\n+b\n", diff: "+ 1 b", firstChangedLine: 1 } },
        }),
      ),
    ),
    [],
  );
  const longPath = `db/migrate/20261224090000_${"a".repeat(100)}.rb`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          path: longPath,
          edits: drop,
          records: [gemfile, readRecord(longPath, RAILS_MIGRATION_UP)],
        }),
      ),
    ),
    [],
  );
});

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
const RAILS_SCHEMA_PATH = "db/schema.rb";

function railsSchemaTurn({ path = RAILS_SCHEMA_PATH, before = RAILS_SCHEMA, edits, records, overrides } = {}) {
  return editTurn({
    path,
    before,
    edits,
    records: records ?? [readRecord("Gemfile", RAILS_GEMFILE), readRecord(path, before)],
    ...(overrides ? { overrides } : {}),
  });
}

test("E31 rails-snapshot-edit: direct structural directive changes in a generated Rails snapshot report the schema file", () => {
  const fieldChange = [
    {
      oldText: '    t.string "sku", null: false\n',
      newText: '    t.string "sku"\n',
    },
  ];
  const hit = evaluateRules(railsSchemaTurn({ edits: fieldChange }));
  assert.deepEqual(ruleIds(hit), ["E31"]);
  assert.equal(hit[0].upstreamId, "rails-snapshot-edit");
  assert.ok(hit[0].hint.startsWith(SOURCE_LABEL));
  assert.match(hit[0].hint, /db\/schema\.rb/);
  assert.ok(!hit[0].hint.includes("t.string"));
  assert.ok(!hit[0].hint.includes("sku"));
  assert.ok(Buffer.byteLength(hit[0].hint, "utf8") <= 256);

  const addIndex = evaluateRules(
    railsSchemaTurn({
      edits: [
        {
          oldText: '  add_index "items", ["sku"], unique: true\n',
          newText: '  add_index "items", ["sku"], unique: true\n  add_index "items", ["created_at"]\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(addIndex), ["E31"]);

  const addTable = evaluateRules(
    railsSchemaTurn({
      edits: [
        {
          oldText: "  end\n\n  add_index",
          newText:
            "  end\n\n" +
            '  create_table "orders", force: :cascade do |t|\n' +
            '    t.integer "total"\n' +
            "  end\n\n" +
            "  add_index",
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(addTable), ["E31"]);

  const defaultStringChange = evaluateRules(
    railsSchemaTurn({
      before: RAILS_SCHEMA.replace('t.string "sku", null: false', 't.string "sku", default: "a  b"'),
      edits: [
        {
          oldText: '    t.string "sku", default: "a  b"\n',
          newText: '    t.string "sku", default: "a b"\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(defaultStringChange), ["E31"]);

  const versionAndField = evaluateRules(
    railsSchemaTurn({
      edits: [
        {
          oldText: "ActiveRecord::Schema[7.1].define(version: 2024_0101_000000) do",
          newText: "ActiveRecord::Schema[7.1].define(version: 2024_0102_000000) do",
        },
        {
          oldText: '    t.string "sku", null: false\n',
          newText: '    t.string "sku"\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(versionAndField), ["E31"]);
});

test("E31 rails-snapshot-edit: version bumps, whitespace, comments, non-directive lines, missing headers and foreign projects stay silent", () => {
  const versionOnly = evaluateRules(
    railsSchemaTurn({
      edits: [
        {
          oldText: "ActiveRecord::Schema[7.1].define(version: 2024_0101_000000) do",
          newText: "ActiveRecord::Schema[7.1].define(version: 2024_0102_000000) do",
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(versionOnly), []);

  const whitespaceAndComment = evaluateRules(
    railsSchemaTurn({
      edits: [
        {
          oldText: '    t.string "sku", null: false\n',
          newText: '    t.string  "sku", null:   false # keep\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(whitespaceAndComment), []);

  const nonDirective = evaluateRules(
    railsSchemaTurn({
      edits: [
        {
          oldText: '  create_table "items", force: :cascade do |t|\n',
          newText: '  enable_extension "pgcrypto"\n  create_table "items", force: :cascade do |t|\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(nonDirective), []);

  const noHeaderSchema = RAILS_SCHEMA.replace(
    "# This file is auto-generated from the current state of the database. Instead\n",
    "",
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          before: noHeaderSchema,
          edits: [{ oldText: '    t.string "sku", null: false\n', newText: '    t.string "sku"\n' }],
        }),
      ),
    ),
    [],
  );

  const schemaHeaderRemoved = RAILS_SCHEMA.replace(
    "# This file is auto-generated from the current state of the database. Instead\n",
    "",
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          edits: [
            {
              oldText: "# This file is auto-generated from the current state of the database. Instead\n",
              newText: "",
            },
          ],
        }),
      ),
    ),
    [],
  );
  assert.ok(schemaHeaderRemoved.length > 0);

  const fieldEdit = [
    {
      oldText: '    t.string "sku", null: false\n',
      newText: '    t.string "sku"\n',
    },
  ];
  assert.deepEqual(ruleIds(evaluateRules(railsSchemaTurn({ path: "db/schema.rb.bak", edits: fieldEdit }))), []);
  assert.deepEqual(ruleIds(evaluateRules(railsSchemaTurn({ path: "db/migrate/schema.rb", edits: fieldEdit }))), []);
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          edits: fieldEdit,
          records: [readRecord("Gemfile", 'gem "sinatra"\n'), readRecord(RAILS_SCHEMA_PATH, RAILS_SCHEMA)],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          edits: fieldEdit,
          records: [readRecord(RAILS_SCHEMA_PATH, RAILS_SCHEMA)],
        }),
      ),
    ),
    ["E31"],
  );

  const noClosingEnd = RAILS_SCHEMA.replace(/\nend\n$/, "\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          before: noClosingEnd,
          edits: [{ oldText: '    t.string "sku", null: false\n', newText: '    t.string "sku"\n' }],
        }),
      ),
    ),
    [],
  );
});

test("E31 rails-snapshot-edit: missing, hidden, partial or invalidated prior reads and invalid edit evidence stay silent", () => {
  const fieldEdit = [
    {
      oldText: '    t.string "sku", null: false\n',
      newText: '    t.string "sku"\n',
    },
  ];
  const gemfile = readRecord("Gemfile", RAILS_GEMFILE);
  assert.deepEqual(
    ruleIds(evaluateRules(railsSchemaTurn({ edits: fieldEdit, records: [gemfile] }))),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          edits: fieldEdit,
          records: [gemfile, readRecord(RAILS_SCHEMA_PATH, RAILS_SCHEMA, { visible: false })],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          edits: fieldEdit,
          records: [gemfile, readRecord(RAILS_SCHEMA_PATH, RAILS_SCHEMA, { offset: 2 })],
        }),
      ),
    ),
    [],
  );
  const continuation = `${RAILS_SCHEMA}\n[24 more lines in file. Use offset=25 to continue.]\n`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          edits: fieldEdit,
          records: [gemfile, readRecord(RAILS_SCHEMA_PATH, continuation)],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          edits: fieldEdit,
          records: [gemfile, readRecord(RAILS_SCHEMA_PATH, RAILS_SCHEMA), bashRecord("sed -i s/a/b/ db/schema.rb")],
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(
    ruleIds(evaluateRules(railsSchemaTurn({ edits: fieldEdit, overrides: { isError: true } }))),
    [],
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          edits: fieldEdit,
          overrides: { details: { patch: "--- db/schema.rb\n+++ db/schema.rb\n@@ -1,1 +1,1 @@\n-a\n+b\n", diff: "+ 1 b", firstChangedLine: 1 } },
        }),
      ),
    ),
    [],
  );
  const duplicatedBefore = RAILS_SCHEMA.replace(
    '    t.datetime "created_at", null: false\n',
    '    t.string "sku", null: false\n',
  );
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          before: RAILS_SCHEMA,
          edits: fieldEdit,
          records: [gemfile, readRecord(RAILS_SCHEMA_PATH, duplicatedBefore)],
        }),
      ),
    ),
    [],
  );
  const longPath = `${"a".repeat(140)}/db/schema.rb`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsSchemaTurn({
          path: longPath,
          edits: fieldEdit,
          records: [gemfile, readRecord(longPath, RAILS_SCHEMA)],
        }),
      ),
    ),
    [],
  );
});

test("E28 django-schema: project manifests, Django import forms and formatting-only or unchanged writes follow evidence rules", () => {
  const addField = [
    {
      oldText: "    name = models.CharField(max_length=50)\n",
      newText: "    name = models.CharField(max_length=50)\n    total = models.DecimalField(max_digits=8, decimal_places=2)\n",
    },
  ];
  const withManifest = (manifestPath, text) =>
    evaluateRules(
      editTurn({
        path: "api/orders/models.py",
        before: DJANGO_MODELS,
        edits: addField,
        records: [readRecord(manifestPath, text), readRecord("api/orders/models.py", DJANGO_MODELS)],
      }),
    );

  assert.deepEqual(ruleIds(withManifest("pyproject.toml", '[project]\ndependencies = ["requests", "Django>=4.2,<6"]\n')), ["E28"]);
  assert.deepEqual(ruleIds(withManifest("pyproject.toml", '[tool.poetry.dependencies]\ndjango = "^5.0"\n')), ["E28"]);
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "api/orders/models.py",
          before: DJANGO_MODELS,
          edits: addField,
          records: [
            readRecord("pyproject.toml", "[tool.format]\n"),
            readRecord("requirements.txt", "Django~=5.0\n"),
            readRecord("api/orders/models.py", DJANGO_MODELS),
          ],
        }),
      ),
    ),
    ["E28"],
  );
  for (const text of [
    '[project]\ndependencies = ["django-stubs"]\n',
    '[project]\ndependencies = ["Django", unknown]\n',
    '[project.optional-dependencies]\ndocs = ["Django"]\n',
    "[project]broken\ndependencies = [\"Django\"]\n",
    '[project]\n# dependencies = ["Django"]\n',
  ]) {
    assert.deepEqual(ruleIds(withManifest("pyproject.toml", text)), [], text);
  }
  assert.deepEqual(withManifest("requirements.txt", "django-filter\n"), []);
  assert.deepEqual(withManifest("requirements.txt", "# Django\n"), []);

  const aliasModel = "from django.db.models import Model as Record, CharField\n\nclass Book(Record):\n    title = CharField(max_length=10)\n";
  const aliasEdit = evaluateRules(
    editTurn({
      path: "api/orders/models.py",
      before: aliasModel,
      edits: [{ oldText: "    title = CharField(max_length=10)\n", newText: "    title = CharField(max_length=20)\n" }],
      records: [readRecord("manage.py", DJANGO_MANAGE), readRecord("api/orders/models.py", aliasModel)],
    }),
  );
  assert.deepEqual(ruleIds(aliasEdit), ["E28"]);

  const moduleAliasModel = "import django.db.models as db\n\nclass Book(db.Model):\n    title = db.CharField(max_length=10)\n";
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "api/orders/models.py",
          before: moduleAliasModel,
          edits: [{ oldText: "    title = db.CharField(max_length=10)\n", newText: "    title = db.CharField(max_length=30)\n" }],
          records: [readRecord("manage.py", DJANGO_MANAGE), readRecord("api/orders/models.py", moduleAliasModel)],
        }),
      ),
    ),
    ["E28"],
  );

  const queryHelpers = "from django.db.models import Q, F\nfilters = Q(active=True)\n";
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "api/orders/models.py",
          before: queryHelpers,
          edits: [{ oldText: "filters = Q(active=True)\n", newText: "filters = Q(active=False)\n" }],
          records: [readRecord("manage.py", DJANGO_MANAGE), readRecord("api/orders/models.py", queryHelpers)],
        }),
      ),
    ),
    [],
  );

  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "api/orders/models.py",
          before: DJANGO_MODELS,
          edits: [
            {
              oldText: "    name = models.CharField(max_length=50)\n",
              newText: "    name =  models.CharField(max_length=50)  # keep\n",
            },
          ],
          records: [readRecord("manage.py", DJANGO_MANAGE), readRecord("api/orders/models.py", DJANGO_MODELS)],
        }),
      ),
    ),
    [],
  );

  const writeSame = evaluateRules(
    writeTurn({
      path: "api/orders/models.py",
      content: DJANGO_MODELS,
      records: [readRecord("manage.py", DJANGO_MANAGE), readRecord("api/orders/models.py", DJANGO_MODELS)],
    }),
  );
  assert.deepEqual(ruleIds(writeSame), []);
  const writeChanged = evaluateRules(
    writeTurn({
      path: "api/orders/models.py",
      content: DJANGO_MODELS.replace("max_length=50", "max_length=120"),
      records: [readRecord("manage.py", DJANGO_MANAGE), readRecord("api/orders/models.py", DJANGO_MODELS)],
    }),
  );
  assert.deepEqual(ruleIds(writeChanged), ["E28"]);
  const writeDataclass = evaluateRules(
    writeTurn({
      path: "api/orders/models.py",
      content: "from dataclasses import dataclass\n\n@dataclass\nclass Order:\n    name: str\n",
      records: [readRecord("manage.py", DJANGO_MANAGE)],
    }),
  );
  assert.deepEqual(ruleIds(writeDataclass), []);
});

test("E29 django-removal: migration class with extra members and parenthesized imports keeps direct operation detection", () => {
  const before = [
    "from django.db import (migrations, models)",
    "",
    "",
    "class Migration(migrations.Migration):",
    "    initial = False",
    "    dependencies = []",
    "    operations = []",
    "",
  ].join("\n");
  const candidates = evaluateRules(
    djangoMigrationTurn({
      before,
      edits: [
        {
          oldText: "    operations = []\n",
          newText:
            "    operations = [\n" +
            '        migrations.DeleteModel(name="Order"),\n' +
            "    ]\n",
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(candidates), ["E29"]);
});

test("E30 rails-removal: Gemfile declaration forms, comments, ignored paths and ignored directories follow evidence rules", () => {
  const drop = [
    {
      oldText: "  def up\n  end\n",
      newText: "  def up\n    drop_table :orders\n  end\n",
    },
  ];
  for (const gemfile of [
    'gem("rails", "~> 7.1")\n',
    "gem 'rails'\n",
    'gem "rails", ">= 7.0", "< 8"\n',
  ]) {
    const candidates = evaluateRules(
      railsMigrationTurn({
        edits: drop,
        records: [readRecord("Gemfile", gemfile), readRecord(RAILS_MIGRATION_PATH, RAILS_MIGRATION_UP)],
      }),
    );
    assert.deepEqual(ruleIds(candidates), ["E30"], gemfile);
  }
  for (const gemfile of ['# gem "rails"\n', 'gem "rails-admin"\n', 'gem "rails", require: false\n', 'gem "rails",\n']) {
    assert.deepEqual(
      ruleIds(
        evaluateRules(
          railsMigrationTurn({
            edits: drop,
            records: [readRecord("Gemfile", gemfile), readRecord(RAILS_MIGRATION_PATH, RAILS_MIGRATION_UP)],
          }),
        ),
      ),
      [],
      gemfile,
    );
  }
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        railsMigrationTurn({
          path: "examples/db/migrate/20261224090000_cleanup.rb",
          edits: drop,
          records: [readRecord("examples/Gemfile", RAILS_GEMFILE), readRecord("examples/db/migrate/20261224090000_cleanup.rb", RAILS_MIGRATION_UP)],
        }),
      ),
    ),
    [],
  );
});

test("E31 rails-snapshot-edit: removing or changing directives hits while comment/space changes on directive lines stay silent", () => {
  const removal = evaluateRules(
    railsSchemaTurn({
      edits: [{ oldText: '  add_index "items", ["sku"], unique: true\n', newText: "" }],
    }),
  );
  assert.deepEqual(ruleIds(removal), ["E31"]);

  const whitespaceOnTable = evaluateRules(
    railsSchemaTurn({
      edits: [
        {
          oldText: '  create_table "items", force: :cascade do |t|\n',
          newText: '  create_table  "items", force:   :cascade do |t| # table\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(whitespaceOnTable), []);

  const commentLine = evaluateRules(
    railsSchemaTurn({
      edits: [
        {
          oldText: '    t.datetime "created_at", null: false\n',
          newText: '    # note\n    t.datetime "created_at", null: false\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(commentLine), []);
});
