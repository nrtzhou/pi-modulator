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
  e40ClassHint,
  e40FunctionHint,
  e40NullableThrowHint,
  QUESTION,
  readCall,
  runContractPair,
  SENTINEL,
  stepResponses,
  writeFiles,
} from "./e40-e42-helpers.mjs";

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

const QUOTA_OLD_BLOCK = `import { QuotaError } from "./errors.mjs";

export function consumeToken(n) {
  if (n <= 0) throw new QuotaError("empty");
`;

const QUOTA_NEW_BLOCK = `import { LimitError } from "./errors.mjs";

export function consumeToken(n) {
  if (n <= 0) throw new LimitError("empty");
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

const AUTH_BEFORE = `export function lookupSession(tok) {
  if (!tok) return null;
  return { tok };
}
`;

const AUTH_AFTER_BLOCK = "  if (!tok) throw new AuthError(\"invalid\");";

const RUN_LEGACY = `import { lookupSession } from "./auth.mjs";

export function run(t) {
  const session = lookupSession(t);
  if (!session) return 401;
  return 200;
}
`;

function e40HitFixture(project) {
  writeFiles(project, {
    "src/errors.mjs": ERRORS_BEFORE,
    "src/quota.mjs": QUOTA_BEFORE,
    "src/handler.mjs": HANDLER,
  });
}

test("E40 exception-contract-guard: changed exported thrown class delivers a bounded hint to the previously read stale handler", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("src/errors.mjs"),
      readCall("src/quota.mjs"),
      readCall("src/handler.mjs"),
      editCall("src/quota.mjs", QUOTA_OLD_BLOCK, QUOTA_NEW_BLOCK),
    ]);
    const { baseline, loaded } = runContractPair(project, () => e40HitFixture(project), { responses });
    const expected = e40FunctionHint("src/quota.mjs", "consumeToken", "QuotaError", "LimitError", "src/handler.mjs:8");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    const hint = edits[0].replacement.content.at(-1).text;
    assert.ok(hint.startsWith(SOURCE_LABEL));
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(hint.includes("err.code"), false);
    assert.equal(hint.includes("consumeToken(n)"), false);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.ok(edits[0].replacement.content[0].text.startsWith("Successfully replaced 1 block(s)"));
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(loaded).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 1);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end");
    assert.equal(edits[0].targetId, turnEnds[3].toolResultEntryIds[0]);
    assert.equal(turnEnds[3].toolResults[0].toolName, "edit");
    assert.equal(turnEnds[3].toolResults[0].isError, false);
  } finally {
    project.cleanup();
  }
});

test("E40 exception-contract-guard: changed exported error class code delivers a hint to the stale code check", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const after = ERRORS_BEFORE.replace('this.code = "E_QUOTA";', 'this.code = "E_BLOCKED";');
    const responses = stepResponses([
      readCall("src/errors.mjs"),
      readCall("src/handler.mjs"),
      editCall("src/errors.mjs", '    this.code = "E_QUOTA";', '    this.code = "E_BLOCKED";'),
    ]);
    const { baseline, loaded } = runContractPair(
      project,
      () => {
        writeFiles(project, {
          "src/errors.mjs": ERRORS_BEFORE,
          "src/handler.mjs": HANDLER,
          "src/quota.mjs": QUOTA_BEFORE,
        });
      },
      { responses },
    );
    assert.notEqual(after, ERRORS_BEFORE);
    const expected = e40ClassHint("src/errors.mjs", "QuotaError", "E_QUOTA", "E_BLOCKED", "src/handler.mjs:8");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});

test("E40 exception-contract-guard: nullable-to-throw failure form change reaches a caller that still branches on null", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("src/auth.mjs"),
      readCall("src/run.mjs"),
      editCall("src/auth.mjs", "  if (!tok) return null;", AUTH_AFTER_BLOCK),
    ]);
    const { baseline, loaded } = runContractPair(
      project,
      () => {
        writeFiles(project, {
          "src/auth.mjs": AUTH_BEFORE,
          "src/run.mjs": RUN_LEGACY,
        });
      },
      { responses },
    );
    const expected = e40NullableThrowHint("src/auth.mjs", "lookupSession", "src/run.mjs:4");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].replacement.content.at(-1).text.includes("try/catch 外"), true);
    assert.equal(finalAssistantText(loaded), QUESTION);
  } finally {
    project.cleanup();
  }
});

const HANDLER_SYNCED = `import { consumeToken } from "./quota.mjs";
import { LimitError } from "./errors.mjs";

export function handleSynced(n) {
  try {
    return consumeToken(n);
  } catch (err) {
    if (err instanceof LimitError) return 429;
    throw err;
  }
}
`;

const OTHER_QUOTA = `export function consumeToken(n) {
  if (n <= 0) throw new QuotaError("other");
  return n - 1;
}
`;

const HANDLER_OTHER = `import { consumeToken } from "./other/quota.mjs";

export function handleOther(n) {
  try {
    return consumeToken(n);
  } catch (err) {
    if (err instanceof QuotaError) return 429;
    throw err;
  }
}
`;

const RUN_PROTECTED = `import { lookupSession } from "./auth.mjs";

export function runProtected(t) {
  try {
    const session = lookupSession(t);
    if (!session) return 401;
    return 200;
  } catch {
    return 500;
  }
}
`;

const LOCAL_CHECK = `export function consumeToken(n) {
  return n;
}

export function local() {
  try {
    return consumeToken(0);
  } catch (err) {
    if (err instanceof QuotaError) return 429;
    throw err;
  }
}
`;

test("E40 exception-contract-guard: synced consumers, same-name other package, protected try/catch and local names stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("src/errors.mjs"),
      readCall("src/quota.mjs"),
      readCall("src/handler-synced.mjs"),
      readCall("src/other/quota.mjs"),
      readCall("src/handler-other.mjs"),
      readCall("src/auth.mjs"),
      readCall("src/run-protected.mjs"),
      readCall("src/local-check.mjs"),
      editCall("src/quota.mjs", QUOTA_OLD_BLOCK, QUOTA_NEW_BLOCK),
      editCall("src/auth.mjs", "  if (!tok) return null;", AUTH_AFTER_BLOCK),
    ]);
    const { baseline, loaded } = runContractPair(
      project,
      () => {
        writeFiles(project, {
          "src/errors.mjs": ERRORS_BEFORE,
          "src/quota.mjs": QUOTA_BEFORE,
          "src/handler-synced.mjs": HANDLER_SYNCED,
          "src/other/quota.mjs": OTHER_QUOTA,
          "src/handler-other.mjs": HANDLER_OTHER,
          "src/auth.mjs": AUTH_BEFORE,
          "src/run-protected.mjs": RUN_PROTECTED,
          "src/local-check.mjs": LOCAL_CHECK,
        });
      },
      { responses },
    );
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 10);
  } finally {
    project.cleanup();
  }
});

test("E40 exception-contract-guard: unread, rewritten and failed-edit evidence keeps the rule silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const unreadResponses = stepResponses([
      readCall("src/errors.mjs"),
      readCall("src/quota.mjs"),
      editCall("src/quota.mjs", QUOTA_OLD_BLOCK, QUOTA_NEW_BLOCK),
    ]);
    const first = runContractPair(project, () => e40HitFixture(project), { responses: unreadResponses });
    assertSilentRun(first.baseline, first.loaded);

    const rewrittenResponses = stepResponses([
      readCall("src/errors.mjs"),
      readCall("src/quota.mjs"),
      readCall("src/handler.mjs"),
      editCall("src/handler.mjs", "export function handle(n) {", "export function handle(n) {\n  // touched"),
      editCall("src/quota.mjs", QUOTA_OLD_BLOCK, QUOTA_NEW_BLOCK),
    ]);
    const second = runContractPair(project, () => e40HitFixture(project), { responses: rewrittenResponses });
    assertSilentRun(second.baseline, second.loaded);

    const failedResponses = stepResponses([
      readCall("src/errors.mjs"),
      readCall("src/quota.mjs"),
      readCall("src/handler.mjs"),
      editCall("src/quota.mjs", "oldText that is absent", "unused"),
    ]);
    const third = runContractPair(project, () => e40HitFixture(project), { responses: failedResponses });
    assertSilentRun(third.baseline, third.loaded);
    const failedResult = third.loaded.probeRecords.filter((record) => record.kind === "tool_result").at(-1);
    assert.equal(failedResult.isError, true);
  } finally {
    project.cleanup();
  }
});

test("E40 exception-contract-guard: untrusted projects never deliver the contract hint", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = stepResponses([
      readCall("src/errors.mjs"),
      readCall("src/quota.mjs"),
      readCall("src/handler.mjs"),
      editCall("src/quota.mjs", QUOTA_OLD_BLOCK, QUOTA_NEW_BLOCK),
    ]);
    const { baseline, loaded } = runContractPair(project, () => e40HitFixture(project), { responses, untrusted: true });
    assertSilentRun(baseline, loaded);
    const first = loaded.probeRecords.find((record) => record.kind === "tool_result");
    assert.equal(first?.trusted, false);
  } finally {
    project.cleanup();
  }
});
