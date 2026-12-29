import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { editTurn, makeTurn, ruleIds } from "./e08-e12-helpers.mjs";
import {
  e40ClassHint,
  e40FunctionFallbackHint,
  e40FunctionHint,
  e40NullableThrowHint,
  e41FallbackHint,
  e41Hint,
  e42FallbackHint,
  e42Hint,
} from "./e40-e42-helpers.mjs";

const QUOTA_BEFORE_INLINE = `export function pay(n) {
  if (n < 0) throw Object.assign(new Error("bad"), { code: "E_OLD" });
  return n;
}
`;

const HANDLER_CODE_OLD = `import { pay } from "./quota.mjs";
export function handle() {
  try { return pay(1); } catch (err) {
    if (err.code === "E_OLD") return 400;
    throw err;
  }
}
`;

test("E40 unit: inline thrown error code change hits a stale handler and describes old/new codes", () => {
  const after = QUOTA_BEFORE_INLINE.replace("E_OLD", "E_NEW");
  const turn = editTurn({
    path: "src/quota.mjs",
    before: QUOTA_BEFORE_INLINE,
    after,
    reads: [{ path: "src/handler.mjs", text: HANDLER_CODE_OLD }],
  });
  const candidates = evaluateRules(turn);
  assert.deepEqual(ruleIds(candidates), ["E40"]);
  assert.equal(
    candidates[0].hint,
    e40FunctionHint("src/quota.mjs", "pay", "E_OLD", "E_NEW", "src/handler.mjs:4"),
  );
  assert.ok(Buffer.byteLength(candidates[0].hint, "utf8") <= 256);
  assert.equal(candidates[0].upstreamId, "exception-contract-guard");
});

test("E40 unit: consumers already handling the new discriminator or using string samples stay silent", () => {
  const after = QUOTA_BEFORE_INLINE.replace("E_OLD", "E_NEW");
  const synced = `import { pay } from "./quota.mjs";
export function handle() {
  try { return pay(1); } catch (err) {
    if (err.code === "E_OLD" || err.code === "E_NEW") return 400;
    throw err;
  }
}
`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "src/quota.mjs",
          before: QUOTA_BEFORE_INLINE,
          after,
          reads: [{ path: "src/handler.mjs", text: synced }],
        }),
      ),
    ),
    [],
  );
  const sample = `import { pay } from "./quota.mjs";
// if (err.code === "E_OLD") return 400;
export function handle() {
  const sample = "err.code === 'E_OLD'";
  return sample;
}
`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "src/quota.mjs",
          before: QUOTA_BEFORE_INLINE,
          after,
          reads: [{ path: "src/handler.mjs", text: sample }],
        }),
      ),
    ),
    [],
  );
});

test("E40 unit: same-name symbols from another package or file, and sensitive reads, do not bind", () => {
  const after = QUOTA_BEFORE_INLINE.replace("E_OLD", "E_NEW");
  const barePackage = `import { pay } from "quota";
export function handle() {
  try { return pay(1); } catch (err) {
    if (err.code === "E_OLD") return 400;
    throw err;
  }
}
`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "src/quota.mjs",
          before: QUOTA_BEFORE_INLINE,
          after,
          reads: [{ path: "src/handler.mjs", text: barePackage }],
        }),
      ),
    ),
    [],
  );
  const otherFile = `import { pay } from "./other/quota.mjs";
export function handle() {
  try { return pay(1); } catch (err) {
    if (err.code === "E_OLD") return 400;
    throw err;
  }
}
`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "src/quota.mjs",
          before: QUOTA_BEFORE_INLINE,
          after,
          reads: [{ path: "src/handler.mjs", text: otherFile }],
        }),
      ),
    ),
    [],
  );
  const sensitive = `${HANDLER_CODE_OLD}\nconst leaked = "Bearer abcdefghijklmnopqrstuvwxyz012345";\n`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "src/quota.mjs",
          before: QUOTA_BEFORE_INLINE,
          after,
          reads: [{ path: "src/handler.mjs", text: sensitive }],
        }),
      ),
    ),
    [],
  );
});

test("E40 unit: class field code change and barrel re-export callers are linked", () => {
  const before = `export class OldError extends Error {
  code = "E_OLD";
}
`;
  const after = `export class OldError extends Error {
  code = "E_NEW";
}
`;
  const barrel = `export { OldError } from "./errors.mjs";\n`;
  const consumer = `import { OldError } from "./index.mjs";
export function handle(err) {
  return err instanceof OldError && err.code === "E_OLD";
}
`;
  const turn = editTurn({
    path: "src/errors.mjs",
    before,
    after,
    reads: [
      { path: "src/index.mjs", text: barrel },
      { path: "src/handler.mjs", text: consumer },
    ],
  });
  const candidates = evaluateRules(turn);
  assert.deepEqual(ruleIds(candidates), ["E40"]);
  assert.equal(
    candidates[0].hint,
    e40ClassHint("src/errors.mjs", "OldError", "E_OLD", "E_NEW", "src/handler.mjs:3"),
  );
});

test("E40 unit: nullable-to-throw inline branch hits, while callers without null branching stay silent", () => {
  const before = `export function lookup(t) {
  if (!t) return null;
  return { t };
}
`;
  const after = `export function lookup(t) {
  if (!t) throw new AuthError("invalid");
  return { t };
}
`;
  const inlineCaller = `import { lookup } from "./auth.mjs";
export function run(t) {
  if (!lookup(t)) return 401;
  return 200;
}
`;
  const hit = editTurn({
    path: "src/auth.mjs",
    before,
    after,
    reads: [{ path: "src/run.mjs", text: inlineCaller }],
  });
  const candidates = evaluateRules(hit);
  assert.deepEqual(ruleIds(candidates), ["E40"]);
  assert.equal(
    candidates[0].hint,
    e40NullableThrowHint("src/auth.mjs", "lookup", "src/run.mjs:3"),
  );
  const noBranch = `import { lookup } from "./auth.mjs";
export function run(t) {
  const session = lookup(t);
  return session;
}
`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "src/auth.mjs",
          before,
          after,
          reads: [{ path: "src/run.mjs", text: noBranch }],
        }),
      ),
    ),
    [],
  );
});

test("E40 unit: long discriminants fall back to a bounded hint and oversize hints stay silent", () => {
  const oldName = `Old${"Error".padEnd(30, "X")}`;
  const newName = `New${"Error".padEnd(30, "Y")}`;
  const before = `export function pay(n) {\n  if (n < 0) throw new ${oldName}("bad");\n  return n;\n}\n`;
  const after = `export function pay(n) {\n  if (n < 0) throw new ${newName}("bad");\n  return n;\n}\n`;
  const handler = `import { pay } from "./quota.mjs";
export function handle() {
  try { return pay(1); } catch (err) {
    if (err instanceof ${oldName}) return 400;
    throw err;
  }
}
`;
  const candidates = evaluateRules(
    editTurn({
      path: "src/quota.mjs",
      before,
      after,
      reads: [{ path: "src/handler.mjs", text: handler }],
    }),
  );
  assert.deepEqual(ruleIds(candidates), ["E40"]);
  assert.equal(candidates[0].hint, e40FunctionFallbackHint("src/quota.mjs", "pay", "src/handler.mjs:4"));

  const hugePath = `src/${"s".repeat(80)}/quota.mjs`;
  const hugeConsumer = `src/${"c".repeat(80)}/handler.mjs`;
  const hugeHandler = `import { pay } from "./quota.mjs";\nexport function handle() {\n  try { return pay(1); } catch (err) {\n    if (err.code === "E_OLD") return 400;\n    throw err;\n  }\n}\n`;
  const huge = editTurn({
    path: hugePath,
    before: QUOTA_BEFORE_INLINE,
    after: QUOTA_BEFORE_INLINE.replace("E_OLD", "E_NEW"),
    reads: [{ path: hugeConsumer, text: hugeHandler }],
  });
  assert.equal(ruleIds(evaluateRules(huge)).includes("E40"), false);
});

test("E40 unit: name discriminants and namespace-qualified thrown classes are linked", () => {
  const before = `export function pay(n) {\n  if (n < 0) throw new errors.QuotaError("bad");\n  return n;\n}\n`;
  const after = `export function pay(n) {\n  if (n < 0) throw new errors.LimitError("bad");\n  return n;\n}\n`;
  const consumer = `import { pay } from "./quota.mjs";
export function handle() {
  try { return pay(1); } catch (err) {
    if (err.name === "QuotaError") return 400;
    throw err;
  }
}
`;
  const candidates = evaluateRules(
    editTurn({
      path: "src/quota.mjs",
      before,
      after,
      reads: [{ path: "src/handler.mjs", text: consumer }],
    }),
  );
  assert.deepEqual(ruleIds(candidates), ["E40"]);
  assert.equal(
    candidates[0].hint,
    e40FunctionHint("src/quota.mjs", "pay", "QuotaError", "LimitError", "src/handler.mjs:4"),
  );
});

const SUMMARY_BEFORE = `export function buildSummary(items) {
  return { total: items.length, count: items.length };
}
`;

const SUMMARY_AFTER = `export function buildSummary(items) {
  return { count: items.length };
}
`;

test("E41 unit: destructuring, inline access, property access and optional chaining all hit", () => {
  const destructure = `import { buildSummary } from "./summary.mjs";
export function totalOf(items) {
  const { total: amount } = buildSummary(items);
  return amount;
}
`;
  const inline = `import { buildSummary } from "./summary.mjs";
export function totalOf(items) {
  return buildSummary(items).total;
}
`;
  const variableAccess = `import { buildSummary } from "./summary.mjs";
export function totalOf(items) {
  const summary = buildSummary(items);
  return summary?.total;
}
`;
  const destructureVar = `import { buildSummary } from "./summary.mjs";
export function totalOf(items) {
  const summary = buildSummary(items);
  const { total } = summary;
  return total;
}
`;
  const bracketAccess = `import { buildSummary } from "./summary.mjs";
export function totalOf(items) {
  return buildSummary(items)["total"];
}
`;
  for (const [text, line, property] of [
    [destructure, 3, "total"],
    [inline, 3, "total"],
    [variableAccess, 4, "total"],
    [destructureVar, 4, "total"],
    [bracketAccess, 3, "total"],
  ]) {
    const candidates = evaluateRules(
      editTurn({
        path: "src/summary.mjs",
        before: SUMMARY_BEFORE,
        after: SUMMARY_AFTER,
        reads: [{ path: "src/cart.mjs", text }],
      }),
    );
    assert.deepEqual(ruleIds(candidates), ["E41"], text);
    assert.equal(
      candidates[0].hint,
      e41Hint("src/summary.mjs", "buildSummary", property, `src/cart.mjs:${line}`),
    );
  }
});

test("E41 unit: arrow expression return, early null returns and write operations are supported", () => {
  const arrowBefore = "export const buildSummary = (items) => ({ total: items.length, count: items.length });\n";
  const arrowAfter = "export const buildSummary = (items) => ({ count: items.length });\n";
  const consumer = `import { buildSummary } from "./summary.mjs";
export function totalOf(items) {
  return buildSummary(items).total;
}
`;
  const arrowTurn = editTurn({
    path: "src/summary.mjs",
    before: arrowBefore,
    after: arrowAfter,
    reads: [{ path: "src/cart.mjs", text: consumer }],
  });
  assert.deepEqual(ruleIds(evaluateRules(arrowTurn)), ["E41"]);

  const earlyBefore = `export function buildSummary(items) {
  if (!items) return null;
  return { total: items.length, count: items.length };
}
`;
  const earlyAfter = `export function buildSummary(items) {
  if (!items) return null;
  return { count: items.length };
}
`;
  assert.deepEqual(
    ruleIds(
      evaluateRules(
        editTurn({
          path: "src/summary.mjs",
          before: earlyBefore,
          after: earlyAfter,
          reads: [{ path: "src/cart.mjs", text: consumer }],
        }),
      ),
    ),
    ["E41"],
  );

  const writeTurn = makeTurn({
    toolName: "write",
    input: { path: "src/summary.mjs", content: SUMMARY_AFTER },
    contentBlocks: [{ type: "text", text: "Successfully wrote to src/summary.mjs" }],
    reads: [
      { path: "src/cart.mjs", text: consumer },
      { path: "src/summary.mjs", text: SUMMARY_BEFORE },
    ],
  });
  assert.deepEqual(ruleIds(evaluateRules(writeTurn)), ["E41"]);
});

test("E41 unit: spread, computed keys, unknown return values and non-exported functions stay silent", () => {
  const consumer = `import { buildSummary } from "./summary.mjs";
export function totalOf(items) {
  const summary = buildSummary(items);
  return summary.total;
}
`;
  const cases = [
    [
      "  return { ...base, total: 1, count: 1 };\n",
      "  return { ...base, count: 1 };\n",
    ],
    [
      "  return { [key]: 1, total: 1, count: 1 };\n",
      "  return { [key]: 1, count: 1 };\n",
    ],
    [
      "  return { total: 1, count: 1 };\n",
      "  return buildResult();\n",
    ],
    [
      "function buildSummary(items) {\n  return { total: 1, count: 1 };\n}\n",
      "function buildSummary(items) {\n  return { count: 1 };\n}\n",
    ],
  ];
  for (const [beforeLine, afterLine] of cases) {
    const before = `export function buildSummary(items) {\n${beforeLine}}\n`;
    const after = `export function buildSummary(items) {\n${afterLine}}\n`;
    const turn = beforeLine.startsWith("function")
      ? editTurn({
          path: "src/summary.mjs",
          before: `${beforeLine}`,
          after: `${afterLine}`,
          reads: [{ path: "src/cart.mjs", text: consumer }],
        })
      : editTurn({
          path: "src/summary.mjs",
          before,
          after,
          reads: [{ path: "src/cart.mjs", text: consumer }],
        });
    assert.equal(ruleIds(evaluateRules(turn)).includes("E41"), false, beforeLine);
  }
});

test("E41 unit: long removed keys fall back or stay silent beyond the byte limit", () => {
  const longKey = `k${"x".repeat(59)}`;
  const before = `export function buildSummary(items) {\n  return { total: 1, ${longKey}: 1 };\n}\n`;
  const after = `export function buildSummary(items) {\n  return { total: 1 };\n}\n`;
  const consumer = `import { buildSummary } from "./summary.mjs";
export function read(items) {
  const summary = buildSummary(items);
  return summary.${longKey};
}
`;
  const candidates = evaluateRules(
    editTurn({
      path: "src/summary.mjs",
      before,
      after,
      reads: [{ path: "src/cart.mjs", text: consumer }],
    }),
  );
  assert.deepEqual(ruleIds(candidates), ["E41"]);
  assert.equal(candidates[0].hint, e41FallbackHint("src/summary.mjs", "buildSummary", "src/cart.mjs:4"));

  const hugeConsumer = `src/${"c".repeat(90)}/cart.mjs`;
  const huge = editTurn({
    path: "src/summary.mjs",
    before: SUMMARY_BEFORE,
    after: SUMMARY_AFTER,
    reads: [{ path: hugeConsumer, text: consumer }],
  });
  assert.equal(ruleIds(evaluateRules(huge)).includes("E41"), false);
});

const WIRE_BEFORE = `export function summarize(tags) {
  return { tags: [...tags], total: 10 };
}
`;

const WIRE_AFTER = `export function summarize(tags) {
  return { tags: new Set(tags), total: BigInt(10) };
}
`;

const JSON_API = `import { summarize } from "./summary.mjs";

export function respond(tags) {
  return JSON.stringify(summarize(tags));
}
`;

test("E42 unit: .json sinks, null replacers, result variables and destructured results all hit", () => {
  const expressApi = `import { summarize } from "./summary.mjs";
export function respond(res, tags) {
  return res.json(summarize(tags));
}
`;
  const nullReplacer = `import { summarize } from "./summary.mjs";
export function respond(tags) {
  return JSON.stringify(summarize(tags), null);
}
`;
  const variableApi = `import { summarize } from "./summary.mjs";
export function respond(tags) {
  const body = summarize(tags);
  return JSON.stringify(body);
}
`;
  const destructuredApi = `import { summarize } from "./summary.mjs";
export function respond(input) {
  const { tags: converted } = summarize(input);
  return JSON.stringify(converted);
}
`;
  for (const [text, line] of [
    [expressApi, 3],
    [nullReplacer, 3],
    [variableApi, 4],
    [destructuredApi, 4],
  ]) {
    const candidates = evaluateRules(
      editTurn({
        path: "src/summary.mjs",
        before: WIRE_BEFORE,
        after: WIRE_AFTER,
        reads: [{ path: "src/api.mjs", text }],
      }),
    );
    assert.deepEqual(ruleIds(candidates), ["E42"], text);
    assert.equal(
      candidates[0].hint,
      e42Hint("src/summary.mjs", "summarize", "BigInt、Set", `src/api.mjs:${line}`),
    );
  }
});

test("E42 unit: custom replacers and nested custom encoders stay silent", () => {
  const replacer = `import { summarize } from "./summary.mjs";
const repl = (_key, value) => value;
export function respond(tags) {
  return JSON.stringify(summarize(tags), repl);
}
`;
  const wrapper = `import { summarize } from "./summary.mjs";
export function respond(tags) {
  return JSON.stringify(encode(summarize(tags)));
}
`;
  for (const text of [replacer, wrapper]) {
    assert.deepEqual(
      ruleIds(
        evaluateRules(
          editTurn({
            path: "src/summary.mjs",
            before: WIRE_BEFORE,
            after: WIRE_AFTER,
            reads: [{ path: "src/api.mjs", text }],
          }),
        ),
      ),
      [],
      text,
    );
  }
});

test("E42 unit: local aliases hit, while spread or Array.from conversions stay silent", () => {
  const aliasAfter = `export function summarize(input) {
  const tags = new Set(input);
  return { tags, total: 10 };
}
`;
  const aliasHit = evaluateRules(
    editTurn({
      path: "src/summary.mjs",
      before: `export function summarize(input) {\n  return { tags: input, total: 10 };\n}\n`,
      after: aliasAfter,
      reads: [{ path: "src/api.mjs", text: JSON_API }],
    }),
  );
  assert.deepEqual(ruleIds(aliasHit), ["E42"]);
  assert.equal(
    aliasHit[0].hint,
    e42Hint("src/summary.mjs", "summarize", "Set", "src/api.mjs:4"),
  );

  const spreadAfter = `export function summarize(input) {
  return { tags: [...new Set(input)], total: 10 };
}
`;
  const aliasSpreadAfter = `export function summarize(input) {
  const tags = new Set(input);
  return { tags: [...tags], total: 10 };
}
`;
  const arrayFromAfter = `export function summarize(input) {
  const tags = new Set(input);
  return { tags: Array.from(tags), total: 10 };
}
`;
  const wrappedAfter = `export function summarize(input) {
  return { tags: encode(new Set(input)), total: 10 };
}
`;
  for (const after of [spreadAfter, aliasSpreadAfter, arrayFromAfter, wrappedAfter]) {
    assert.deepEqual(
      ruleIds(
        evaluateRules(
          editTurn({
            path: "src/summary.mjs",
            before: `export function summarize(input) {\n  return { tags: input, total: 10 };\n}\n`,
            after,
            reads: [{ path: "src/api.mjs", text: JSON_API }],
          }),
        ),
      ),
      [],
      after,
    );
  }
});

test("E42 unit: visible non-toJSON classes hit, unknown/Error/toJSON classes and only-new-types display work", () => {
  const money = `export class Money {\n  constructor(cents) {\n    this.cents = cents;\n  }\n}\n`;
  const builderBefore = `export function make(cents) {\n  return { amount: cents };\n}\n`;
  const builderAfter = `export function make(cents) {\n  return { amount: new Money(cents) };\n}\n`;
  const http = `import { make } from "./builder.mjs";
export function send(cents) {
  return JSON.stringify(make(cents));
}
`;
  const classHit = evaluateRules(
    editTurn({
      path: "src/builder.mjs",
      before: builderBefore,
      after: builderAfter,
      reads: [
        { path: "src/money.mjs", text: money },
        { path: "src/http.mjs", text: http },
      ],
    }),
  );
  assert.deepEqual(ruleIds(classHit), ["E42"]);
  assert.equal(
    classHit[0].hint,
    e42Hint("src/builder.mjs", "make", "Money", "src/http.mjs:3"),
  );

  const noClassRead = evaluateRules(
    editTurn({
      path: "src/builder.mjs",
      before: builderBefore,
      after: builderAfter,
      reads: [{ path: "src/http.mjs", text: http }],
    }),
  );
  assert.deepEqual(ruleIds(noClassRead), []);

  for (const variant of [
    `export class Money {\n  constructor(cents) {\n    this.cents = cents;\n  }\n  toJSON() {\n    return this.cents;\n  }\n}\n`,
    `export class Money extends Error {\n  constructor(cents) {\n    super(String(cents));\n  }\n}\n`,
  ]) {
    assert.deepEqual(
      ruleIds(
        evaluateRules(
          editTurn({
            path: "src/builder.mjs",
            before: builderBefore,
            after: builderAfter,
            reads: [
              { path: "src/money.mjs", text: variant },
              { path: "src/http.mjs", text: http },
            ],
          }),
        ),
      ),
      [],
      variant,
    );
  }

  const mixedBefore = `export function summarize(tags) {\n  return { tags: new Set(tags), total: 10 };\n}\n`;
  const mixedAfter = `export function summarize(tags) {\n  return { tags: new Set(tags), total: new Date(), list: new Map() };\n}\n`;
  const mixed = evaluateRules(
    editTurn({
      path: "src/summary.mjs",
      before: mixedBefore,
      after: mixedAfter,
      reads: [{ path: "src/api.mjs", text: JSON_API }],
    }),
  );
  assert.deepEqual(ruleIds(mixed), ["E42"]);
  assert.equal(
    mixed[0].hint,
    e42Hint("src/summary.mjs", "summarize", "Date、Map", "src/api.mjs:4"),
  );
});

test("E42 unit: write operations work and oversized type names or paths fall back or stay silent", () => {
  const consumer = `import { summarize } from "./summary.mjs";
export function respond(tags) {
  return JSON.stringify(summarize(tags));
}
`;
  const writeTurn = makeTurn({
    toolName: "write",
    input: { path: "src/summary.mjs", content: WIRE_AFTER },
    contentBlocks: [{ type: "text", text: "Successfully wrote to src/summary.mjs" }],
    reads: [
      { path: "src/api.mjs", text: consumer },
      { path: "src/summary.mjs", text: WIRE_BEFORE },
    ],
  });
  const written = evaluateRules(writeTurn);
  assert.deepEqual(ruleIds(written), ["E42"]);
  assert.equal(written[0].hint, e42Hint("src/summary.mjs", "summarize", "BigInt、Set", "src/api.mjs:3"));

  const longClass = `M${"oney".repeat(12)}`;
  const classDef = `export class ${longClass} {\n  constructor(cents) {\n    this.cents = cents;\n  }\n}\n`;
  const before = `export function make(cents) {\n  return { amount: cents };\n}\n`;
  const after = `export function make(cents) {\n  return { amount: new ${longClass}(cents) };\n}\n`;
  const http = `import { make } from "./builder.mjs";
export function send(cents) {
  return JSON.stringify(make(cents));
}
`;
  const fallback = evaluateRules(
    editTurn({
      path: "src/builder.mjs",
      before,
      after,
      reads: [
        { path: "src/money.mjs", text: classDef },
        { path: "src/http.mjs", text: http },
      ],
    }),
  );
  assert.deepEqual(ruleIds(fallback), ["E42"]);
  assert.equal(fallback[0].hint, e42FallbackHint("src/builder.mjs", "make", "src/http.mjs:3"));

  const hugeConsumer = `src/${"c".repeat(90)}/api.mjs`;
  const huge = evaluateRules(
    editTurn({
      path: "src/summary.mjs",
      before: WIRE_BEFORE,
      after: WIRE_AFTER,
      reads: [{ path: hugeConsumer, text: consumer }],
    }),
  );
  assert.equal(ruleIds(huge).includes("E42"), false);
});
