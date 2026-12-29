import assert from "node:assert/strict";
import test from "node:test";
import { evaluateRules } from "../src/rules/index.ts";
import { editTurn, ruleIds } from "./e08-e12-helpers.mjs";
import { SOURCE_LABEL } from "./harness.mjs";

const DEFAULTS_FILE = `export const DEFAULT_POLICY = {
  mode: 'strict',
  tags: ['core'],
};
export const SESSION_CACHE = new Map();
`;

const POLICY_BEFORE = `import { DEFAULT_POLICY } from '../config/defaults.mjs';

export function applyTenantPolicy(tag) {
  const cfg = { ...DEFAULT_POLICY };
  return cfg;
}
`;

const POLICY_AFTER = `import { DEFAULT_POLICY } from '../config/defaults.mjs';

export function applyTenantPolicy(tag) {
  const cfg = { ...DEFAULT_POLICY };
  cfg.tags.push(tag);
  return cfg;
}
`;

function sharedTurn({ path = "src/services/policy.mjs", before, after, reads = [] } = {}) {
  return editTurn({
    path,
    before,
    after,
    reads: [{ path: "src/config/defaults.mjs", text: DEFAULTS_FILE }, ...reads],
  });
}

test("T25 E45 unit: shallow-spread nested mutation of a visible shared default object hits with bounded hint", () => {
  const turn = sharedTurn({ before: POLICY_BEFORE, after: POLICY_AFTER });
  const candidates = evaluateRules(turn);
  assert.deepEqual(ruleIds(candidates), ["E45"]);
  assert.equal(candidates[0].upstreamId, "hoare-shared-guard");
  assert.ok(candidates[0].hint.startsWith(SOURCE_LABEL));
  assert.ok(Buffer.byteLength(candidates[0].hint, "utf8") <= 256);
  assert.ok(candidates[0].hint.includes("src/services/policy.mjs"));
  assert.equal(candidates[0].hint.includes("core"), false);
});

test("T25 E45 unit: direct aliases, nested property assignments and shallow factories all hit", () => {
  const directAliasBefore = `import { DEFAULT_POLICY } from '../config/defaults.mjs';
export function apply(tag) {
  const cfg = DEFAULT_POLICY;
  return cfg;
}
`;
  const directAliasAfter = directAliasBefore.replace("  return cfg;", "  cfg.tags.push(tag);\n  return cfg;");
  assert.deepEqual(ruleIds(evaluateRules(sharedTurn({ before: directAliasBefore, after: directAliasAfter }))), ["E45"]);

  const nestedAliasBefore = `import { DEFAULT_POLICY } from '../config/defaults.mjs';
export function apply(tag) {
  return tag;
}
`;
  const nestedAliasAfter = nestedAliasBefore.replace(
    "  return tag;",
    "  const tags = DEFAULT_POLICY.tags;\n  tags.push(tag);\n  return tags;",
  );
  assert.deepEqual(ruleIds(evaluateRules(sharedTurn({ before: nestedAliasBefore, after: nestedAliasAfter }))), ["E45"]);

  const nestedDefaults = `export const DEFAULT_POLICY = {
  mode: 'strict',
  limits: { burst: 2 },
};
`;
  const nestedBefore = `import { DEFAULT_POLICY } from '../config/defaults.mjs';
export function apply() {
  const cfg = { ...DEFAULT_POLICY };
  return cfg;
}
`;
  const nestedAfter = nestedBefore.replace("  return cfg;", "  cfg.limits.burst = 5;\n  return cfg;");
  const nestedTurn = editTurn({
    path: "src/services/policy.mjs",
    before: nestedBefore,
    after: nestedAfter,
    reads: [
      { path: "src/config/defaults.mjs", text: nestedDefaults },
    ],
  });
  assert.deepEqual(ruleIds(evaluateRules(nestedTurn)), ["E45"]);

  const factoryDefaults = `const DEFAULT_DRAFT = {
  tags: ['base'],
};
export function createDraft() {
  return { ...DEFAULT_DRAFT };
}
`;
  const factoryBefore = `import { createDraft } from '../config/adapters.mjs';
export function addTag(tag) {
  const draft = createDraft();
  return draft;
}
`;
  const factoryAfter = factoryBefore.replace("  return draft;", "  draft.tags.push(tag);\n  return draft;");
  const factoryTurn = editTurn({
    path: "src/services/draft.mjs",
    before: factoryBefore,
    after: factoryAfter,
    reads: [
      { path: "src/config/adapters.mjs", text: factoryDefaults },
    ],
  });
  assert.deepEqual(ruleIds(evaluateRules(factoryTurn)), ["E45"]);
});

test("T25 E45 unit: independent deep copies, explicit nested copies, top-level reassignment and Map registries stay silent", () => {
  const cases = [
    `  const cfg = structuredClone(DEFAULT_POLICY);\n  cfg.tags.push(tag);`,
    `  const cfg = JSON.parse(JSON.stringify(DEFAULT_POLICY));\n  cfg.tags.push(tag);`,
    `  const cfg = { ...DEFAULT_POLICY, tags: [...DEFAULT_POLICY.tags] };\n  cfg.tags.push(tag);`,
    `  const cfg = { ...DEFAULT_POLICY, tags: ['fresh'] };\n  cfg.tags.push(tag);`,
    `  const cfg = { ...DEFAULT_POLICY };\n  cfg.tags = [tag];`,
    `  const cfg = { ...DEFAULT_POLICY };\n  cfg.mode = 'fast';`,
  ];
  for (const added of cases) {
    const after = POLICY_BEFORE.replace("  return cfg;", `${added}\n  return cfg;`);
    assert.deepEqual(ruleIds(evaluateRules(sharedTurn({ before: POLICY_BEFORE, after }))), [], added);
  }

  const mapBefore = `import { SESSION_CACHE } from '../config/defaults.mjs';
export function saveSession(id, value) {
  return value;
}
`;
  const mapAfter = mapBefore.replace("  return value;", "  SESSION_CACHE.set(id, value);\n  return value;");
  assert.deepEqual(ruleIds(evaluateRules(sharedTurn({ before: mapBefore, after: mapAfter }))), []);
});

test("T25 E45 unit: local factories, dispatch lookups, missing definitions, test paths and pre-existing mutations stay silent", () => {
  const localFactory = `export function openState(directory) {
  const merged = { directory, sources: {} };
  return { state: merged };
}
`;
  const localBefore = `import { openState } from '../config/state.mjs';
export function recordCursor(dir, cursor) {
  const ctx = openState(dir);
  return ctx;
}
`;
  const localAfter = localBefore.replace("  return ctx;", "  ctx.state.sources[cursor.key] = cursor;\n  return ctx;");
  const localTurn = editTurn({
    path: "src/services/collector.mjs",
    before: localBefore,
    after: localAfter,
    reads: [{ path: "src/config/state.mjs", text: localFactory }],
  });
  assert.deepEqual(ruleIds(evaluateRules(localTurn)), []);

  const dispatch = `const KINDS = {
  alpha: (v) => ({ record: { value: v } }),
};
const DEFAULT_DRAFT = { tags: ['base'] };
export function adapt(kind, value) {
  const fn = KINDS[kind];
  return fn(value);
}
export function createDraft() {
  return { ...DEFAULT_DRAFT };
}
`;
  const dispatchBefore = `import { adapt } from '../config/adapters.mjs';
export function run(kind, value) {
  const out = adapt(kind, value);
  return out;
}
`;
  const dispatchAfter = dispatchBefore.replace("  return out;", "  out.record.transition_id = 't1';\n  return out;");
  const dispatchTurn = editTurn({
    path: "src/services/run.mjs",
    before: dispatchBefore,
    after: dispatchAfter,
    reads: [{ path: "src/config/adapters.mjs", text: dispatch }],
  });
  assert.deepEqual(ruleIds(evaluateRules(dispatchTurn)), []);

  const missingDefinition = editTurn({
    path: "src/services/policy.mjs",
    before: POLICY_BEFORE,
    after: POLICY_AFTER,
  });
  assert.deepEqual(ruleIds(evaluateRules(missingDefinition)), []);

  const testPathTurn = sharedTurn({ path: "src/services/policy.test.mjs", before: POLICY_BEFORE, after: POLICY_AFTER });
  assert.deepEqual(ruleIds(evaluateRules(testPathTurn)), []);

  const existingBefore = POLICY_AFTER;
  const existingAfter = existingBefore.replace("  return cfg;", "  // unchanged\n  return cfg;");
  assert.deepEqual(ruleIds(evaluateRules(sharedTurn({ before: existingBefore, after: existingAfter }))), []);
});

const SPEND_BEFORE = `export async function spend(walletRepo, fraudClient, userId, amount) {
  const acct = await walletRepo.getAccount(userId);
  if (!acct || acct.balance < amount) throw new Error('insufficient');
  return acct;
}
`;

const SPEND_AFTER = `export async function spend(walletRepo, fraudClient, userId, amount) {
  const acct = await walletRepo.getAccount(userId);
  if (!acct || acct.balance < amount) throw new Error('insufficient');
  await fraudClient.verify(userId, amount);
  await walletRepo.saveAccount(userId, { ...acct, balance: acct.balance - amount });
  return acct;
}
`;

function asyncTurn({ path = "src/services/spend.mjs", before, after, reads = [] } = {}) {
  return editTurn({ path, before, after, reads });
}

test("T25 E46 unit: a new await between same-receiver check and write hits with bounded hint", () => {
  const candidates = evaluateRules(asyncTurn({ before: SPEND_BEFORE, after: SPEND_AFTER }));
  assert.deepEqual(ruleIds(candidates), ["E46"]);
  assert.equal(candidates[0].upstreamId, "gray-async-toctou-guard");
  assert.ok(candidates[0].hint.startsWith(SOURCE_LABEL));
  assert.ok(Buffer.byteLength(candidates[0].hint, "utf8") <= 256);
  assert.ok(candidates[0].hint.includes("src/services/spend.mjs"));
  assert.equal(candidates[0].hint.includes("insufficient"), false);
  assert.equal(candidates[0].hint.includes("fraudClient"), false);
});

test("T25 E46 unit: property state check/write with a newly added await hits while different objects and unknown state stay silent", () => {
  const before = `export async function withdraw(account, amount) {
  if (account.balance < amount) throw new Error('insufficient');
  account.balance = account.balance - amount;
}
`;
  const after = `export async function withdraw(account, amount) {
  if (account.balance < amount) throw new Error('insufficient');
  await audit.log(account.id);
  account.balance = account.balance - amount;
}
`;
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ path: "src/services/withdraw.mjs", before, after }))), ["E46"]);

  const differentObjects = after.replace("  account.balance = account.balance - amount;", "  other.balance = other.balance - amount;");
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ path: "src/services/withdraw.mjs", before, after: differentObjects }))), []);

  const unknownBefore = `export async function withdraw(id) {
  if (getBalance(id) < 10) throw new Error('insufficient');
  updateBalance(id);
}
`;
  const unknownAfter = unknownBefore.replace("  updateBalance(id);", "  await delay();\n  updateBalance(id);");
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ path: "src/services/withdraw.mjs", before: unknownBefore, after: unknownAfter }))), []);
});

test("T25 E46 unit: transactions, mutex wrappers, atomic methods, conditional SQL and different receivers stay silent", () => {
  const plainBefore = `export async function spend(walletRepo, fraudClient, userId, amount) {
  return null;
}
`;
  const lockFixed = `import { withKeyLock } from '../infra/key-mutex.mjs';
export async function spend(walletRepo, fraudClient, userId, amount) {
  return withKeyLock(userId, async () => {
    const acct = await walletRepo.getAccount(userId);
    if (acct.balance < amount) throw new Error('insufficient');
    await fraudClient.verify(userId, amount);
    await walletRepo.saveAccount(userId, { ...acct, balance: acct.balance - amount });
  });
}
`;
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ before: plainBefore, after: lockFixed }))), []);

  const txFixed = lockFixed.replace("withKeyLock(userId, async () => {", "withTransaction(async () => {");
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ before: plainBefore, after: txFixed }))), []);

  const atomic = SPEND_AFTER.replace("walletRepo.saveAccount", "walletRepo.saveAccountIfSufficient");
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ before: SPEND_BEFORE, after: atomic }))), []);

  const sqlBefore = `export async function spend(db, fraudClient, userId, amount) {
  const row = db.prepare('SELECT balance FROM wallets WHERE id = ?').get(userId);
  if (!row || row.balance < amount) throw new Error('insufficient');
  return row;
}
`;
  const sqlAfter = sqlBefore.replace(
    "  return row;",
    "  await fraudClient.verify(userId, amount);\n  db.prepare('UPDATE wallets SET balance = balance - ? WHERE id = ? AND balance >= ?').run(amount, userId, amount);\n  return row;",
  );
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ path: "src/services/wallet.mjs", before: sqlBefore, after: sqlAfter }))), []);

  const sqlStale = sqlAfter.replace("WHERE id = ? AND balance >= ?", "WHERE id = ?");
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ path: "src/services/wallet.mjs", before: sqlBefore, after: sqlStale }))), ["E46"]);

  const sqlForUpdateBefore = sqlBefore.replace("WHERE id = ?'", "WHERE id = ? FOR UPDATE'");
  const sqlForUpdateAfter = sqlForUpdateBefore.replace(
    "  return row;",
    "  await fraudClient.verify(userId, amount);\n  db.prepare('UPDATE wallets SET balance = balance - ? WHERE id = ?').run(amount, userId, amount);\n  return row;",
  );
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ path: "src/services/wallet.mjs", before: sqlForUpdateBefore, after: sqlForUpdateAfter }))), []);

  const different = SPEND_AFTER.replace("walletRepo.saveAccount", "auditRepo.saveAccount");
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ before: SPEND_BEFORE, after: different }))), []);
});

test("T25 E46 unit: pre-existing windows, no new await, test paths and missing before state stay silent", () => {
  const existing = SPEND_AFTER.replace("  return acct;", "  // unrelated\n  return acct;");
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ before: SPEND_AFTER, after: existing }))), []);

  const syncBefore = `export async function spend(repo, id, amount) {
  const acct = repo.getAccount(id);
  return acct;
}
`;
  const noAwait = `export async function spend(repo, id, amount) {
  const acct = repo.getAccount(id);
  if (!acct || acct.balance < amount) throw new Error('insufficient');
  repo.saveAccount(id, { ...acct, balance: acct.balance - amount });
  await audit.log(id);
}
`;
  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ before: syncBefore, after: noAwait }))), []);

  assert.deepEqual(ruleIds(evaluateRules(asyncTurn({ path: "src/services/spend.test.mjs", before: SPEND_BEFORE, after: SPEND_AFTER }))), []);

  const missingBefore = editTurn({ path: "src/services/spend.mjs", before: SPEND_AFTER, after: SPEND_AFTER.replace("  return acct;", "  // changed\n  return acct;"), reads: [] });
  assert.deepEqual(ruleIds(evaluateRules(missingBefore)), []);
});
