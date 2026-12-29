import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { isHintWithinLimit, utf8ByteLength } from "../src/limits.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { F13_HINT } from "../src/rules/prisma-shadow-database.ts";
import { F14_HINT } from "../src/rules/prisma-failed-migration.ts";
import { F15_HINT } from "../src/rules/django-migration-conflict.ts";
import { F16_HINT } from "../src/rules/rails-pending-migration.ts";
import { F17_HINT } from "../src/rules/rails-irreversible.ts";

function turn(overrides = {}) {
  return {
    targetEntryId: "target-1",
    messageEntryId: "message-1",
    toolCallId: "call-1",
    toolName: "bash",
    input: { command: "true" },
    inputKey: "{}",
    contentBlocks: [],
    details: undefined,
    structured: undefined,
    isError: true,
    durationMs: 1,
    exitCode: 1,
    bashOutput: "",
    branch: [],
    contextEntries: [],
    contextMessages: [],
    ...overrides,
  };
}

function bashTurn(command, output, overrides = {}) {
  return turn({ input: { command }, bashOutput: output, ...overrides });
}

function ruleIds(candidates) {
  return candidates.map((candidate) => candidate.ruleId);
}

const PRISMA_SHADOW_WITH_P3018 =
  "Error: P3006\nMigration `20240101000000_init` failed to apply cleanly to the shadow database.\nError: P3018\nA migration failed to apply.\n";
const PRISMA_P3018 =
  "Error: P3018\nA migration failed to apply. New migrations cannot be applied before the error is recovered from.\n";
const PRISMA_P3009 =
  "Error: P3009\nmigrate found failed migrations in the target database, new migrations will not be applied.\n";
const PRISMA_PLAIN_DB = "Error: P1001: Can't reach database server at `db:5432`\n";
const DJANGO_CONFLICT =
  "CommandError: Conflicting migrations detected; multiple leaf nodes in the migration graph: (0042_delivery, 0042_status in orders).\n";
const RAILS_PENDING =
  "ActiveRecord::PendingMigrationError: Migrations are pending. To resolve this issue, run:\n\tbin/rails db:migrate RAILS_ENV=test\n";
const RAILS_IRREVERSIBLE = "rails aborted!\nActiveRecord::IrreversibleMigration: original route labels cannot be recovered\n";

test("F13 prisma-shadow-database hits on dev P3006, takes precedence over nested P3018, and stays silent on adjacent evidence", () => {
  const hit = evaluateRules(bashTurn("npx --no-install prisma migrate dev", PRISMA_SHADOW_WITH_P3018));
  assert.equal(hit.length, 1);
  assert.equal(hit[0].ruleId, "F13");
  assert.equal(hit[0].upstreamId, "prisma-shadow-database");
  assert.equal(hit[0].hint, F13_HINT);
  assert.ok(hit[0].hint.startsWith(SOURCE_LABEL));
  assert.ok(hit[0].factKey.includes("prisma-shadow-database"));

  const directHit = evaluateRules(bashTurn("prisma migrate dev", "Error: P3006\nshadow database replay failed\n"));
  assert.deepEqual(ruleIds(directHit), ["F13"]);

  const f14 = evaluateRules(bashTurn("prisma migrate deploy", PRISMA_P3018));
  assert.deepEqual(ruleIds(f14), ["F14"]);
  assert.ok(hit[0].priority > f14[0].priority);

  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate deploy", "Error: P3006\nshadow database replay failed\n"))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", PRISMA_P3018))), ["F14"]);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", PRISMA_PLAIN_DB))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", PRISMA_SHADOW_WITH_P3018, { isError: false, exitCode: 0 }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", PRISMA_SHADOW_WITH_P3018, { exitCode: 0 }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", PRISMA_SHADOW_WITH_P3018, { exitCode: undefined }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", PRISMA_SHADOW_WITH_P3018, { bashOutput: undefined }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", PRISMA_SHADOW_WITH_P3018, { toolName: "read" }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev --help", PRISMA_SHADOW_WITH_P3018))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev | tee out.log", PRISMA_SHADOW_WITH_P3018))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("cd app && prisma migrate dev", PRISMA_SHADOW_WITH_P3018))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev $MIGRATION", PRISMA_SHADOW_WITH_P3018))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("DATABASE_URL=sqlite://dev.db prisma migrate dev", PRISMA_SHADOW_WITH_P3018))), []);
});

test("F14 prisma-failed-migration hits P3009/P3018/failure markers, excludes P3006, and ignores ordinary database errors", () => {
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("pnpm exec prisma migrate deploy", PRISMA_P3018))), ["F14"]);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate status", PRISMA_P3009))), ["F14"]);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", "Error: MIGRATION.EXECUTION_FAILED\n"))), ["F14"]);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", "A migration failed to apply. New migrations cannot be applied.\n"))), ["F14"]);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate deploy", "migrate found failed migrations in the target database\n"))), ["F14"]);

  const hit = evaluateRules(bashTurn("prisma migrate deploy", PRISMA_P3018));
  assert.equal(hit[0].hint, F14_HINT);
  assert.equal(hit[0].upstreamId, "prisma-failed-migration");
  assert.ok(hit[0].hint.startsWith(SOURCE_LABEL));

  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate dev", PRISMA_SHADOW_WITH_P3018))), ["F13"]);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate deploy", "Error: P3006\nshadow database replay failed\n"))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate reset", PRISMA_P3009))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma db push", PRISMA_P3009))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate deploy", PRISMA_PLAIN_DB))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate status --help", PRISMA_P3009))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate status; echo done", PRISMA_P3009))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("prisma migrate status", PRISMA_P3009, { isError: false, exitCode: 0 }))), []);
  assert.deepEqual(ruleIds(evaluateRules(turn({ input: { command: 42 }, bashOutput: PRISMA_P3009 }))), []);
  assert.deepEqual(ruleIds(evaluateRules(turn({ input: {}, bashOutput: PRISMA_P3009 }))), []);
});

test("F15 django-migration-conflict hits on multiple leaf nodes during migrate or makemigrations only", () => {
  for (const command of [
    "python3 manage.py makemigrations",
    "./manage.py migrate",
    "django-admin migrate",
    "poetry run python manage.py makemigrations",
    "python -m django migrate",
  ]) {
    const candidates = evaluateRules(bashTurn(command, DJANGO_CONFLICT));
    assert.deepEqual(ruleIds(candidates), ["F15"], command);
    assert.equal(candidates[0].upstreamId, "django-migration-conflict");
    assert.equal(candidates[0].hint, F15_HINT);
    assert.ok(candidates[0].hint.startsWith(SOURCE_LABEL));
  }

  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py migrate", "django.db.utils.OperationalError: no such table\n"))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py runserver", DJANGO_CONFLICT))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py makemigrations --help", DJANGO_CONFLICT))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py makemigrations | cat", DJANGO_CONFLICT))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py makemigrations && echo ok", DJANGO_CONFLICT))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py makemigrations $APP", DJANGO_CONFLICT))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py makemigrations", "migration graph is fine\n"))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py makemigrations", DJANGO_CONFLICT, { isError: false, exitCode: 0 }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py makemigrations", DJANGO_CONFLICT, { exitCode: undefined }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("python manage.py makemigrations", "", { exitCode: 1 }))), []);
});

test("F16 rails-pending-migration hits only when a Rails test run is blocked by pending migrations", () => {
  for (const command of ["bin/rails test", "rails test", "bundle exec rails test:system", "rake test"]) {
    const candidates = evaluateRules(bashTurn(command, RAILS_PENDING));
    assert.deepEqual(ruleIds(candidates), ["F16"], command);
    assert.equal(candidates[0].upstreamId, "rails-pending-migration");
    assert.equal(candidates[0].hint, F16_HINT);
    assert.ok(candidates[0].hint.startsWith(SOURCE_LABEL));
  }

  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test", "1 runs, 1 failures, 0 errors\n"))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:migrate", RAILS_PENDING))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test --help", RAILS_PENDING))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test | cat", RAILS_PENDING))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test && echo ok", RAILS_PENDING))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test $SPEC", RAILS_PENDING))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test", RAILS_PENDING, { isError: false, exitCode: 0 }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test", RAILS_PENDING, { exitCode: 0 }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test", RAILS_PENDING, { toolName: "read" }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test", RAILS_PENDING, { bashOutput: undefined }))), []);
});

test("F17 rails-irreversible hits only on rollback/down/redo reporting IrreversibleMigration", () => {
  for (const command of [
    "rails db:rollback",
    "bin/rails db:migrate:down VERSION=20240101000000",
    "bundle exec rake db:migrate:redo",
  ]) {
    const candidates = evaluateRules(bashTurn(command, RAILS_IRREVERSIBLE));
    assert.deepEqual(ruleIds(candidates), ["F17"], command);
    assert.equal(candidates[0].upstreamId, "rails-irreversible");
    assert.equal(candidates[0].hint, F17_HINT);
    assert.ok(candidates[0].hint.startsWith(SOURCE_LABEL));
  }
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:rollback", "ActiveRecord::IrreversibleMigration\n"))), ["F17"]);

  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:rollback", "StandardError: An error has occurred, this and all later migrations canceled\n"))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:migrate", RAILS_IRREVERSIBLE))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails test", RAILS_IRREVERSIBLE))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:rollback --help", RAILS_IRREVERSIBLE))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:rollback | cat", RAILS_IRREVERSIBLE))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:rollback && echo done", RAILS_IRREVERSIBLE))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:migrate:down $VERSION", RAILS_IRREVERSIBLE))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("RAILS_ENV=test rails db:rollback", RAILS_IRREVERSIBLE))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:rollback", RAILS_IRREVERSIBLE, { isError: false, exitCode: 0 }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:rollback", RAILS_IRREVERSIBLE, { exitCode: 0 }))), []);
  assert.deepEqual(ruleIds(evaluateRules(bashTurn("rails db:rollback", RAILS_IRREVERSIBLE, { toolName: "edit" }))), []);
});

test("F13-F17 hints are bounded fixed templates within 256 UTF-8 bytes", () => {
  for (const [id, hint] of [
    ["F13", F13_HINT],
    ["F14", F14_HINT],
    ["F15", F15_HINT],
    ["F16", F16_HINT],
    ["F17", F17_HINT],
  ]) {
    assert.ok(hint.startsWith(SOURCE_LABEL), id);
    assert.equal(isHintWithinLimit(hint), true, `${id} must fit 256 UTF-8 bytes`);
    assert.ok(utf8ByteLength(hint) <= 256, id);
  }
});
