import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { editTurn, makeTurn, projectRecords, readRecords, ruleIds } from "./e08-e12-helpers.mjs";

const ROUTE_BEFORE = [
  'router.get("/api/orders/:id", (req, res) => {',
  "  const id = req.params.id;",
  "  res.json({ id, total: 100 });",
  "});",
  "",
].join("\n");

const ROUTE_RENAMED_FIELD = [
  'router.get("/api/orders/:id", (req, res) => {',
  "  const id = req.params.id;",
  "  res.json({ id, amount: 100 });",
  "});",
  "",
].join("\n");

const CLIENT_OLD_FIELD = [
  "export async function loadOrder(id: string) {",
  "  const res = await fetch(`/api/orders/${id}`);",
  "  const data = await res.json();",
  "  return data.total;",
  "}",
  "",
].join("\n");

const CLIENT_SYNCED_FIELD = CLIENT_OLD_FIELD.replace("data.total", "data.amount");

function routeEdit({ path = "src/server/routes.ts", before = ROUTE_BEFORE, after = ROUTE_RENAMED_FIELD, reads = [], ...overrides } = {}) {
  return editTurn({ path, before, after, reads, ...overrides });
}

test("E37 http-route-guard: a removed response field paired with a previously read client field access hits", () => {
  const [candidate, ...rest] = evaluateRules(
    routeEdit({ reads: [{ path: "src/client/orders.ts", text: CLIENT_OLD_FIELD }] }),
  );
  assert.ok(candidate, "expected E37 candidate");
  assert.equal(rest.length, 0);
  assert.equal(candidate.ruleId, "E37");
  assert.equal(candidate.upstreamId, "http-route-guard");
  assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
  assert.match(candidate.hint, /GET \/api\/orders\/:id/);
  assert.match(candidate.hint, /total/);
  assert.match(candidate.hint, /src\/client\/orders\.ts:4/);
  assert.match(candidate.hint, /未重新检查/);
  assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
  assert.ok(candidate.factKey.length > 0);
});

test("E37 http-route-guard: status change and newly required request fields pair with matching client dependence", () => {
  const statusBefore = 'app.post("/api/cart", (req, res) => {\n  res.status(200).json({ items: [] });\n});\n';
  const statusAfter = 'app.post("/api/cart", (req, res) => {\n  res.status(201).json({ items: [] });\n});\n';
  const statusClient = [
    "export async function saveCart(body: unknown) {",
    '  const res = await fetch("/api/cart", { method: "POST", body: JSON.stringify(body) });',
    "  if (res.status !== 200) throw new Error('failed');",
    "  return res.json();",
    "}",
    "",
  ].join("\n");
  const statusCandidates = evaluateRules(
    routeEdit({
      path: "src/server/cart.ts",
      before: statusBefore,
      after: statusAfter,
      reads: [{ path: "src/client/cart.ts", text: statusClient }],
    }),
  );
  assert.deepEqual(ruleIds(statusCandidates), ["E37"]);
  assert.match(statusCandidates[0].hint, /200/);
  assert.match(statusCandidates[0].hint, /201/);
  assert.match(statusCandidates[0].hint, /src\/client\/cart\.ts:3/);

  const statusSyncedClient = statusClient.replace("!== 200", "!== 201");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        routeEdit({
          path: "src/server/cart.ts",
          before: statusBefore,
          after: statusAfter,
          reads: [{ path: "src/client/cart.ts", text: statusSyncedClient }],
        }),
      ),
    ),
    [],
  );
  const statusNoCheckClient = statusClient.replace("  if (res.status !== 200) throw new Error('failed');\n", "");
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        routeEdit({
          path: "src/server/cart.ts",
          before: statusBefore,
          after: statusAfter,
          reads: [{ path: "src/client/cart.ts", text: statusNoCheckClient }],
        }),
      ),
    ),
    [],
  );

  const requestBefore = [
    'router.post("/api/checkout", (req, res) => {',
    "  const total = req.body.total;",
    "  res.json({ ok: true });",
    "});",
    "",
  ].join("\n");
  const requestAfter = requestBefore.replace(
    "  const total = req.body.total;",
    "  const total = req.body.total;\n  const currency = req.body.currency;",
  );
  const requestClientOld = [
    "export async function checkout(total: number) {",
    '  const res = await fetch("/api/checkout", { method: "POST", body: JSON.stringify({ total }) });',
    "  return res.json();",
    "}",
    "",
  ].join("\n");
  const requestClientSynced = requestClientOld.replace("{ total }", "{ total, currency: 'USD' }");
  const requestHit = evaluateRules(
    routeEdit({
      path: "src/server/checkout.ts",
      before: requestBefore,
      after: requestAfter,
      reads: [{ path: "src/client/checkout.ts", text: requestClientOld }],
    }),
  );
  assert.deepEqual(ruleIds(requestHit), ["E37"]);
  assert.match(requestHit[0].hint, /currency/);
  assert.match(requestHit[0].hint, /src\/client\/checkout\.ts:2/);
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        routeEdit({
          path: "src/server/checkout.ts",
          before: requestBefore,
          after: requestAfter,
          reads: [{ path: "src/client/checkout.ts", text: requestClientSynced }],
        }),
      ),
    ),
    [],
  );

  const queryBefore = [
    'router.get("/api/search", (req, res) => {',
    "  const q = req.query.q;",
    "  res.json({ hits: [] });",
    "});",
    "",
  ].join("\n");
  const queryAfter = queryBefore.replace("const q = req.query.q;", "const q = req.query.q;\n  const limit = req.query.limit;");
  const queryClientOld = 'export const search = () => fetch("/api/search?q=shoes").then((r) => r.json());\n';
  const queryClientSynced = 'export const search = () => fetch("/api/search?q=shoes&limit=10").then((r) => r.json());\n';
  const queryHit = evaluateRules(
    routeEdit({
      path: "src/server/search.ts",
      before: queryBefore,
      after: queryAfter,
      reads: [{ path: "src/client/search.ts", text: queryClientOld }],
    }),
  );
  assert.deepEqual(ruleIds(queryHit), ["E37"]);
  assert.match(queryHit[0].hint, /limit/);
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        routeEdit({
          path: "src/server/search.ts",
          before: queryBefore,
          after: queryAfter,
          reads: [{ path: "src/client/search.ts", text: queryClientSynced }],
        }),
      ),
    ),
    [],
  );
});

test("E37 http-route-guard: adjacent contracts, dynamic routes, same-name other interfaces and different projects stay silent", () => {
  const clientReads = [{ path: "src/client/orders.ts", text: CLIENT_OLD_FIELD }];
  const silentCases = [
    routeEdit({ reads: [] }),
    routeEdit({ reads: clientReads, after: ROUTE_BEFORE }),
    routeEdit({
      reads: [{ path: "src/client/orders.ts", text: CLIENT_SYNCED_FIELD }],
    }),
    routeEdit({
      reads: [{ path: "src/client/orders.ts", text: CLIENT_OLD_FIELD.replace("/api/orders/${id}", "/api/items/${id}") }],
    }),
    routeEdit({
      reads: [{ path: "src/client/orders.ts", text: CLIENT_OLD_FIELD.replace("fetch(`/api/orders/${id}`)", 'fetch("/api/orders/42")') }],
      after: ROUTE_RENAMED_FIELD.replace("router.get", "router.post"),
    }),
    routeEdit({
      reads: [
        {
          path: "src/client/orders.ts",
          text: [
            "export async function loadOrder(url: string) {",
            "  const res = await fetch(url);",
            "  const data = await res.json();",
            "  return data.total;",
            "}",
            "",
          ].join("\n"),
        },
      ],
    }),
    routeEdit({
      reads: [
        {
          path: "src/client/orders.ts",
          text: [
            "export async function loadOrder(id: string) {",
            "  const res = await fetch(`/api/orders/${id}`);",
            "  const data = await res.json();",
            "  return other.total;",
            "}",
            "",
          ].join("\n"),
        },
      ],
    }),
    routeEdit({
      reads: [
        { path: "packages/api/package.json", text: '{"name":"api"}\n' },
        { path: "packages/web/package.json", text: '{"name":"web"}\n' },
        { path: "packages/web/src/client/orders.ts", text: CLIENT_OLD_FIELD },
      ],
      path: "packages/api/src/server/routes.ts",
    }),
    routeEdit({
      reads: [{ path: "src/client/orders.ts", text: CLIENT_OLD_FIELD }],
      before: ROUTE_BEFORE.replace("router.get(", "router.post("),
      after: ROUTE_RENAMED_FIELD.replace("router.get(", "router.post("),
    }),
    routeEdit({
      reads: [{ path: "src/client/orders.ts", text: CLIENT_OLD_FIELD }],
      before: ROUTE_BEFORE.replace('router.get("/api/orders/:id"', "router.get(routePath"),
      after: ROUTE_RENAMED_FIELD.replace('router.get("/api/orders/:id"', "router.get(routePath"),
    }),
  ];
  silentCases.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `silent case ${index}`);
  });
});

test("E37 http-route-guard: invalid, failed, partial or later-overwritten evidence stays silent", () => {
  const reads = [{ path: "src/client/orders.ts", text: CLIENT_OLD_FIELD }];
  const valid = routeEdit({ reads });
  assert.deepEqual(ruleIds(evaluateRules(valid)), ["E37"]);
  const writeTurn = {
    ...valid,
    toolName: "write",
    input: { path: "src/server/routes.ts", content: ROUTE_RENAMED_FIELD },
    contentBlocks: [{ type: "text", text: "Successfully wrote to src/server/routes.ts" }],
  };
  assert.deepEqual(ruleIds(evaluateRules(writeTurn)), ["E37"]);

  const silentTurns = [
    { ...valid, isError: true },
    {
      ...valid,
      contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/other.ts." }],
    },
    { ...valid, details: undefined },
    routeEdit({
      reads: [{ path: "src/client/orders.ts", text: `${CLIENT_OLD_FIELD}\n[1 more lines in file. Use offset=6 to continue.]\n` }],
    }),
    routeEdit({
      reads: [
        {
          path: "src/client/orders.ts",
          text: `export const token = "ghp_${'a'.repeat(24)}";\n${CLIENT_OLD_FIELD}`,
        },
      ],
    }),
  ];
  silentTurns.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `invalid case ${index}`);
  });

  const producerRead = readRecords([{ path: "src/server/routes.ts", text: ROUTE_BEFORE }])[0];
  const clientRead = readRecords([{ path: "src/client/orders.ts", text: CLIENT_OLD_FIELD }])[0];
  const clientEdit = {
    entryId: "edit-client-entry",
    toolCallId: "edit-client-call",
    toolName: "edit",
    isError: false,
    targetPath: "src/client/orders.ts",
    args: { path: "src/client/orders.ts", edits: [] },
    text: "Successfully replaced 1 block(s) in src/client/orders.ts.",
  };
  const records = [clientRead, clientEdit, producerRead];
  const invalidated = makeTurn({
    toolName: "edit",
    input: { path: "src/server/routes.ts", edits: [{ oldText: "total: 100", newText: "amount: 100" }] },
    contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/server/routes.ts." }],
    details: valid.details,
    ...projectRecords(records),
  });
  assert.deepEqual(ruleIds(evaluateRules(invalidated)), []);
});
