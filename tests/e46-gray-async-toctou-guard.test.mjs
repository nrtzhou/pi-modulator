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
import {
  editCall,
  QUESTION,
  readCall,
  runFrameworkPair,
  SENTINEL,
  writeCall,
  writeFiles,
} from "./e13-e17-helpers.mjs";
import { E46_RULE_ID, E46_UPSTREAM_ID } from "../src/rules/gray-async-toctou-guard.ts";

const SPEND_PATH = "src/services/spend.mjs";
const SPEND_BEFORE = `export async function spend(walletRepo, fraudClient, userId, amount) {
  const acct = await walletRepo.getAccount(userId);
  if (!acct || acct.balance < amount) throw new Error('insufficient');
  return acct;
}
`;
const SPEND_OLD = "  return acct;\n";
const SPEND_NEW = `  await fraudClient.verify(userId, amount);
  await walletRepo.saveAccount(userId, { ...acct, balance: acct.balance - amount });
  return acct;
`;
const SPEND_AFTER = SPEND_BEFORE.replace(SPEND_OLD, SPEND_NEW);
const SPEND_HINT = `${SOURCE_LABEL} 本次编辑在 ${SPEND_PATH} 的异步流程中，同一状态 walletRepo 的检查与写入之间新增 await 等待；请核对并发交错，或改用事务、互斥或原子接口。`;

const WITHDRAW_PATH = "src/services/withdraw.mjs";
const WITHDRAW_HINT = `${SOURCE_LABEL} 本次编辑在 ${WITHDRAW_PATH} 的异步流程中，同一状态 account.balance 的检查与写入之间新增 await 等待；请核对并发交错，或改用事务、互斥或原子接口。`;
const WITHDRAW_BEFORE = `export async function withdraw(account, amount) {
  if (account.balance < amount) throw new Error('insufficient');
  account.balance = account.balance - amount;
}
`;
const WITHDRAW_OLD = "  account.balance = account.balance - amount;\n";
const WITHDRAW_NEW = `  await audit.log(account.id);
  account.balance = account.balance - amount;
`;

const PLAIN_BEFORE = `export async function spend(walletRepo, fraudClient, userId, amount) {
  return null;
}
`;

const SQL_BEFORE = `export async function spend(db, fraudClient, userId, amount) {
  const row = db.prepare('SELECT balance FROM wallets WHERE id = ?').get(userId);
  if (!row || row.balance < amount) throw new Error('insufficient');
  return row;
}
`;
const SQL_OLD = "  return row;\n";
const SQL_CONDITIONAL_NEW = `  await fraudClient.verify(userId, amount);
  db.prepare('UPDATE wallets SET balance = balance - ? WHERE id = ? AND balance >= ?').run(amount, userId, amount);
  return row;
`;

test("E46 gray-async-toctou-guard real Pi 1.12.0: new awaited windows on same state deliver bounded hints with workflow parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFiles(project, {
        [SPEND_PATH]: SPEND_BEFORE,
        [WITHDRAW_PATH]: WITHDRAW_BEFORE,
      });
    const responses = [
      readCall(SPEND_PATH),
      readCall(WITHDRAW_PATH),
      editCall(SPEND_PATH, SPEND_OLD, SPEND_NEW),
      editCall(WITHDRAW_PATH, WITHDRAW_OLD, WITHDRAW_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    const spendHint = SPEND_HINT;
    const withdrawHint = WITHDRAW_HINT;
    assert.equal(E46_RULE_ID, "E46");
    assert.equal(E46_UPSTREAM_ID, "gray-async-toctou-guard");
    assert.notEqual(spendHint, withdrawHint);
    for (const hint of [spendHint, withdrawHint]) {
      assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
      assert.match(hint, /^\[pi-modulator · 观察，非工具原文\]/);
    }
    assert.equal(spendHint.includes("insufficient"), false);
    assert.equal(spendHint.includes("saveAccount"), false);
    assert.equal(spendHint.includes("fraudClient"), false);
    assert.equal(withdrawHint.includes("insufficient"), false);
    assert.equal(withdrawHint.includes("audit.log"), false);
    const edits = assertHintDeliveries(baseline, loaded, [spendHint, withdrawHint]);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.providerRequests.length, 5);
    assert.equal(baseline.providerRequests.length, 5);
    assert.equal(edits.length, 2);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.equal(edits[0].replacement.content[0].text, `Successfully replaced 1 block(s) in ${SPEND_PATH}.`);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[2].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[3].toolResultEntryIds[0]);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults[2].toolName, "edit");
    assert.equal(toolResults[2].isError, false);
    assert.equal(toolResults[3].toolName, "edit");
    assert.equal(toolResults[3].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 2);
    assert.equal(findHintBlocksInRequest(baseline, 4).length, 0);
  } finally {
    project.cleanup();
  }
});

test("E46 gray-async-toctou-guard real Pi 1.12.0: locks, transactions, atomic interfaces, other objects, unknown states and pre-existing windows stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const lockAfter = `import { withKeyLock } from '../infra/key-mutex.mjs';
export async function spend(walletRepo, fraudClient, userId, amount) {
  return withKeyLock(userId, async () => {
    const acct = await walletRepo.getAccount(userId);
    if (acct.balance < amount) throw new Error('insufficient');
    await fraudClient.verify(userId, amount);
    await walletRepo.saveAccount(userId, { ...acct, balance: acct.balance - amount });
  });
}
`;
    const txAfter = lockAfter.replace("withKeyLock(userId, async () => {", "withTransaction(async () => {");
    const unknownBefore = `export async function withdraw(id) {
  if (getBalance(id) < 10) throw new Error('insufficient');
  updateBalance(id);
}
`;
    const preexistingBefore = SPEND_AFTER;
    const noAwaitBefore = `export async function spend(repo, id, amount) {
  const acct = repo.getAccount(id);
  return acct;
}
`;
    const files = {
      "src/services/lock.mjs": PLAIN_BEFORE,
      "src/services/tx.mjs": PLAIN_BEFORE,
      "src/services/atomic.mjs": SPEND_BEFORE,
      "src/services/sql.mjs": SQL_BEFORE,
      "src/services/different.mjs": SPEND_BEFORE,
      "src/services/unknown.mjs": unknownBefore,
      "src/services/preexisting.mjs": preexistingBefore,
      "src/services/noawait.mjs": noAwaitBefore,
    };
    const prepare = () => writeFiles(project, files);
    const responses = [
      readCall("src/services/lock.mjs"),
      editCall("src/services/lock.mjs", PLAIN_BEFORE, lockAfter),
      readCall("src/services/tx.mjs"),
      editCall("src/services/tx.mjs", PLAIN_BEFORE, txAfter),
      readCall("src/services/atomic.mjs"),
      editCall("src/services/atomic.mjs", SPEND_OLD, SPEND_NEW.replace("walletRepo.saveAccount", "walletRepo.saveAccountIfSufficient")),
      readCall("src/services/sql.mjs"),
      editCall("src/services/sql.mjs", SQL_OLD, SQL_CONDITIONAL_NEW),
      readCall("src/services/different.mjs"),
      editCall("src/services/different.mjs", SPEND_OLD, SPEND_NEW.replace("walletRepo.saveAccount", "auditRepo.saveAccount")),
      readCall("src/services/unknown.mjs"),
      editCall("src/services/unknown.mjs", "  updateBalance(id);\n", "  await delay();\n  updateBalance(id);\n"),
      readCall("src/services/preexisting.mjs"),
      editCall("src/services/preexisting.mjs", SPEND_OLD, "  // unrelated\n  return acct;\n"),
      readCall("src/services/noawait.mjs"),
      editCall(
        "src/services/noawait.mjs",
        "  return acct;\n",
        "  if (!acct || acct.balance < amount) throw new Error('insufficient');\n  repo.saveAccount(id, { ...acct, balance: acct.balance - amount });\n  await audit.log(id);\n  return acct;\n",
      ),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runFrameworkPair(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(loaded.providerRequests.length, 17);
    const results = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(results.length, 16);
    assert.equal(results.filter((result) => result.toolName === "edit").length, 8);
    for (const result of results) assert.equal(result.isError, false);
  } finally {
    project.cleanup();
  }
});

test("E46 gray-async-toctou-guard real Pi 1.12.0: missing reads, redaction, untrusted projects, existing diagnostics, stale reads and whole-file writes stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const stalePath = "src/services/stale-spend.mjs";
    const wholePath = "src/services/whole-spend.mjs";
    const prepare = () =>
      writeFiles(project, {
        [SPEND_PATH]: SPEND_BEFORE,
        [stalePath]: SPEND_BEFORE,
        [wholePath]: SPEND_BEFORE,
      });
    const hitResponses = [
      readCall(SPEND_PATH),
      editCall(SPEND_PATH, SPEND_OLD, SPEND_NEW),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];

    const combined = runFrameworkPair(project, prepare, {
      responses: [
        editCall(SPEND_PATH, SPEND_OLD, SPEND_NEW),
        readCall(stalePath),
        { kind: "toolCalls", calls: [{ name: "bash", args: { command: "printf 'note\\n' > other.txt" } }] },
        editCall(stalePath, SPEND_OLD, SPEND_NEW),
        readCall(wholePath),
        writeCall(wholePath, SPEND_AFTER),
        { kind: "text", text: QUESTION },
        { kind: "text", text: SENTINEL },
      ],
    });
    assertSilentRun(combined.baseline, combined.loaded);
    assert.equal(combined.loaded.providerRequests.length, 7);
    const combinedResults = combined.loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(combinedResults.length, 6);
    assert.equal(combinedResults[0].toolName, "edit");
    assert.equal(combinedResults[0].isError, false);
    assert.equal(combinedResults[3].toolName, "edit");
    assert.equal(combinedResults[3].isError, false);
    assert.equal(combinedResults[5].toolName, "write");
    assert.equal(combinedResults[5].isError, false);

    const untrusted = runFrameworkPair(project, prepare, { responses: hitResponses, untrusted: true });
    assertSilentRun(untrusted.baseline, untrusted.loaded);

    const redacted = runFrameworkPair(project, prepare, {
      responses: hitResponses,
      interfere: { redactDetails: true },
    });
    assertSilentRun(redacted.baseline, redacted.loaded);

    const existingDiagnostic = runFrameworkPair(project, prepare, {
      responses: hitResponses,
      interfere: { appendResultBlock: "async-toctou window already reported", appendResultBlockTool: "edit" },
    });
    assertSilentRun(existingDiagnostic.baseline, existingDiagnostic.loaded);
  } finally {
    project.cleanup();
  }
});
