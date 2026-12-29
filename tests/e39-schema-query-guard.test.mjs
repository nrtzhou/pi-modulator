import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { editTurn, makeTurn, projectRecords, readRecords, ruleIds } from "./e08-e12-helpers.mjs";

const SCHEMA_BEFORE = [
  "CREATE TABLE orders (",
  "  id INTEGER PRIMARY KEY,",
  "  total INTEGER NOT NULL,",
  "  status TEXT",
  ");",
  "",
].join("\n");

const SCHEMA_COLUMN_REMOVED = [
  "CREATE TABLE orders (",
  "  id INTEGER PRIMARY KEY,",
  "  amount INTEGER NOT NULL,",
  "  status TEXT",
  ");",
  "",
].join("\n");

const QUERY_OLD_COLUMN = [
  'import { db } from "./client";',
  "export async function loadOrder(id: number) {",
  '  const row = await db.query("SELECT total FROM orders WHERE id = ?", [id]);',
  "  return row;",
  "}",
  "",
].join("\n");

const QUERY_SYNCED_COLUMN = QUERY_OLD_COLUMN.replace("SELECT total", "SELECT amount");

function schemaEdit({ path = "db/schema.sql", before = SCHEMA_BEFORE, after = SCHEMA_COLUMN_REMOVED, reads = [], ...overrides } = {}) {
  return editTurn({ path, before, after, reads, ...overrides });
}

test("E39 schema-query-guard: a removed column paired with a previously read SQL query hits", () => {
  const [candidate, ...rest] = evaluateRules(
    schemaEdit({ reads: [{ path: "src/db/orders.ts", text: QUERY_OLD_COLUMN }] }),
  );
  assert.ok(candidate, "expected E39 candidate");
  assert.equal(rest.length, 0);
  assert.equal(candidate.ruleId, "E39");
  assert.equal(candidate.upstreamId, "schema-query-guard");
  assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
  assert.match(candidate.hint, /orders/);
  assert.match(candidate.hint, /total/);
  assert.match(candidate.hint, /src\/db\/orders\.ts:3/);
  assert.match(candidate.hint, /未重新检查/);
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);

  const sqlFileHit = evaluateRules(
    schemaEdit({
      reads: [{ path: "db/queries.sql", text: "SELECT total FROM orders WHERE id = 1;\n" }],
    }),
  );
  assert.deepEqual(ruleIds(sqlFileHit), ["E39"]);
  assert.match(sqlFileHit[0].hint, /db\/queries\.sql:1/);

  const alterHit = evaluateRules(
    schemaEdit({
      path: "db/migrations/0002_order_amount.sql",
      before: "ALTER TABLE orders ADD COLUMN total INTEGER;\n",
      after: "ALTER TABLE orders ADD COLUMN amount INTEGER;\n",
      reads: [{ path: "src/db/orders.ts", text: QUERY_OLD_COLUMN }],
    }),
  );
  assert.deepEqual(ruleIds(alterHit), ["E39"]);
  assert.match(alterHit[0].hint, /移除列 total/);
});

test("E39 schema-query-guard: newly added required columns pair with stale INSERT writers, while synced, qualified and mixed-table queries stay precise", () => {
  const schemaWithRequired = [
    "CREATE TABLE orders (",
    "  id INTEGER PRIMARY KEY,",
    "  total INTEGER NOT NULL,",
    "  status TEXT,",
    "  currency TEXT NOT NULL",
    ");",
    "",
  ].join("\n");
  const insertOld = [
    "export async function insertOrder(db: any, id: number, total: number) {",
    '  return db.query("INSERT INTO orders (id, total, status) VALUES (?, ?, ?)", [id, total, "new"]);',
    "}",
    "",
  ].join("\n");
  const insertSynced = insertOld.replace("(id, total, status)", "(id, total, status, currency)");
  const insertHit = evaluateRules(
    schemaEdit({
      before: SCHEMA_BEFORE,
      after: schemaWithRequired,
      reads: [{ path: "src/db/insert.ts", text: insertOld }],
    }),
  );
  assert.deepEqual(ruleIds(insertHit), ["E39"]);
  assert.match(insertHit[0].hint, /currency/);
  assert.match(insertHit[0].hint, /src\/db\/insert\.ts:2/);
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        schemaEdit({
          before: SCHEMA_BEFORE,
          after: schemaWithRequired,
          reads: [{ path: "src/db/insert.ts", text: insertSynced }],
        }),
      ),
    ),
    [],
  );

  const qualifiedSchema = [
    "CREATE TABLE app.users (",
    "  id INTEGER PRIMARY KEY,",
    "  email TEXT",
    ");",
    "",
  ].join("\n");
  const qualifiedAfter = "CREATE TABLE app.users (\n  id INTEGER PRIMARY KEY,\n  name TEXT\n);\n";
  const qualifiedHit = evaluateRules(
    schemaEdit({
      path: "db/users.sql",
      before: qualifiedSchema,
      after: qualifiedAfter,
      reads: [
        {
          path: "src/db/users.ts",
          text: 'export const load = (db: any) => db.query("SELECT u.email FROM app.users u WHERE u.id = ?", [1]);\n',
        },
      ],
    }),
  );
  assert.deepEqual(ruleIds(qualifiedHit), ["E39"]);
  assert.match(qualifiedHit[0].hint, /app\.users/);

  const usersBefore = "CREATE TABLE users (\n  id INTEGER PRIMARY KEY,\n  email TEXT\n);\n";
  const usersAfter = "CREATE TABLE users (\n  id INTEGER PRIMARY KEY,\n  name TEXT\n);\n";
  const joinedOld = [
    "export function stale(db: any) {",
    '  return db.query("SELECT u.email FROM users u JOIN teams t ON t.id = u.team_id");',
    "}",
    "export function otherTable(db: any) {",
    '  return db.query("SELECT t.email FROM users u JOIN teams t ON t.id = u.team_id");',
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        schemaEdit({ path: "db/users.sql", before: usersBefore, after: usersAfter, reads: [{ path: "src/db/joined.ts", text: joinedOld }] }),
      ),
    ),
    ["E39"],
  );
  const onlyOtherTable = [
    "export function otherTable(db: any) {",
    '  return db.query("SELECT t.total FROM orders o JOIN teams t ON t.id = o.id");',
    "}",
    "",
  ].join("\n");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        schemaEdit({ reads: [{ path: "src/db/other.ts", text: onlyOtherTable }] }),
      ),
    ),
    [],
  );
});

test("E39 schema-query-guard: same-name other databases, dynamic statements, same-name other projects and one-sided evidence stay silent", () => {
  const baseReads = [{ path: "src/db/orders.ts", text: QUERY_OLD_COLUMN }];
  const silentCases = [
    schemaEdit({ reads: [] }),
    schemaEdit({ reads: baseReads, after: SCHEMA_BEFORE }),
    schemaEdit({ reads: [{ path: "src/db/orders.ts", text: QUERY_SYNCED_COLUMN }] }),
    schemaEdit({
      reads: [
        {
          path: "src/db/dynamic.ts",
          text: [
            "export function load(db: any, column: string, sql: string) {",
            "  db.query(`SELECT ${column} FROM orders`);",
            '  db.query("SELECT " + column + " FROM orders");',
            "  db.query(sql);",
            "}",
            "",
          ].join("\n"),
        },
      ],
    }),
    schemaEdit({
      path: "db/app-schema.sql",
      before: "CREATE TABLE app.users (\n  id INTEGER PRIMARY KEY,\n  email TEXT\n);\n",
      after: "CREATE TABLE app.users (\n  id INTEGER PRIMARY KEY,\n  name TEXT\n);\n",
      reads: [
        {
          path: "src/db/other-db.ts",
          text: 'export const load = (db: any) => db.query("SELECT auth.users.email FROM auth.users WHERE id = ?", [1]);\n',
        },
      ],
    }),
    schemaEdit({
      path: "packages/orders/schema.sql",
      before: SCHEMA_BEFORE,
      after: SCHEMA_COLUMN_REMOVED,
      reads: [
        { path: "packages/orders/package.json", text: '{"name":"orders"}\n' },
        { path: "packages/billing/package.json", text: '{"name":"billing"}\n' },
        { path: "packages/billing/src/query.ts", text: QUERY_OLD_COLUMN },
      ],
    }),
  ];
  silentCases.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `silent case ${index}`);
  });
});

test("E39 schema-query-guard: dropped tables, invalid evidence and later-overwritten query reads behave conservatively", () => {
  const dropped = "DROP TABLE orders;\n";
  const droppedHit = evaluateRules(
    schemaEdit({
      after: dropped,
      reads: [{ path: "src/db/orders.ts", text: QUERY_OLD_COLUMN }],
    }),
  );
  assert.deepEqual(ruleIds(droppedHit), ["E39"]);
  assert.match(droppedHit[0].hint, /移除表 orders/);

  const reads = [{ path: "src/db/orders.ts", text: QUERY_OLD_COLUMN }];
  const valid = schemaEdit({ reads });
  assert.deepEqual(ruleIds(evaluateRules(valid)), ["E39"]);
  const silentTurns = [
    { ...valid, isError: true },
    { ...valid, details: undefined },
    schemaEdit({
      reads: [{ path: "src/db/orders.ts", text: `${QUERY_OLD_COLUMN}\n[1 more lines in file. Use offset=6 to continue.]\n` }],
    }),
    schemaEdit({
      reads: [{ path: "src/db/orders.ts", text: `export const token = "ghp_${"a".repeat(24)}";\n${QUERY_OLD_COLUMN}` }],
    }),
  ];
  silentTurns.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `invalid case ${index}`);
  });

  const producerRead = readRecords([{ path: "db/schema.sql", text: SCHEMA_BEFORE }])[0];
  const queryRead = readRecords([{ path: "src/db/orders.ts", text: QUERY_OLD_COLUMN }])[0];
  const queryEdit = {
    entryId: "edit-query-entry",
    toolCallId: "edit-query-call",
    toolName: "edit",
    isError: false,
    targetPath: "src/db/orders.ts",
    args: { path: "src/db/orders.ts", edits: [] },
    text: "Successfully replaced 1 block(s) in src/db/orders.ts.",
  };
  const invalidated = makeTurn({
    toolName: "edit",
    input: { path: "db/schema.sql", edits: [{ oldText: "total INTEGER NOT NULL", newText: "amount INTEGER NOT NULL" }] },
    contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in db/schema.sql." }],
    details: valid.details,
    ...projectRecords([queryRead, queryEdit, producerRead]),
  });
  assert.deepEqual(ruleIds(evaluateRules(invalidated)), []);
});
