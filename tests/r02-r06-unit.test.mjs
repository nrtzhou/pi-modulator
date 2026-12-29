import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";

const CWD = "/proj";
const TEST_COMMAND = "node --test tests/app.test.mjs";

function syntheticReport({ pass = [], fail = [], declaredPath = "tests/app.test.mjs" } = {}) {
  const lines = [];
  for (const name of pass) lines.push(`✔ ${name} (1ms)`);
  for (const failure of fail) {
    const name = typeof failure === "string" ? failure : failure.name;
    lines.push(`✖ ${name} (1ms)`);
  }
  const total = pass.length + fail.length;
  lines.push(
    `ℹ tests ${total}`,
    "ℹ suites 0",
    `ℹ pass ${pass.length}`,
    `ℹ fail ${fail.length}`,
    "ℹ cancelled 0",
    "ℹ skipped 0",
    "ℹ todo 0",
    "ℹ duration_ms 1",
  );
  if (fail.length > 0) {
    lines.push("", "✖ failing tests:", "");
    for (const failure of fail) {
      const item = typeof failure === "string" ? { name: failure, frames: [] } : failure;
      const file = item.declaredPath ?? declaredPath;
      const block = [`test at ${file}:3:3`, `✖ ${item.name} (1ms)`, "  Error: synthetic"];
      for (const frame of item.frames ?? []) {
        const source = frame.path.startsWith("/") ? `file://${frame.path}` : `file://${CWD}/${frame.path}`;
        block.push(`      at fn (${source}:${frame.line}:1)`);
      }
      block.push("");
      lines.push(...block);
      if (item.duplicate) lines.push(...block);
    }
  }
  return `${lines.join("\n")}\n`;
}

function nativeBashText(output, exitCode, isError) {
  if (isError && exitCode !== null && exitCode !== 0) return `${output}\n\nCommand exited with code ${exitCode}`;
  return output;
}

function projectHistory(records) {
  const contextEntries = [];
  const contextMessages = [];
  for (const record of records) {
    const content = record.contentBlocks ?? [{ type: "text", text: record.text }];
    if (record.visible !== false) {
      contextEntries.push({
        sourceEntry: {
          type: "message",
          id: record.entryId,
          message: { role: "toolResult", content: record.sourceContent ?? content },
        },
        messages: [
          {
            role: "toolResult",
            toolCallId: record.toolCallId,
            toolName: record.toolName,
            isError: record.isError,
            content,
          },
        ],
      });
    } else {
      contextEntries.push({ sourceEntry: { type: "message", id: record.entryId }, messages: [] });
    }
    if (record.projectedCall !== false) {
      contextMessages.push({
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: record.toolCallId,
            name: record.toolName,
            arguments: record.projectedArgs ?? record.args,
          },
        ],
      });
    }
    if (record.visible !== false) {
      contextMessages.push({
        role: "toolResult",
        toolCallId: record.toolCallId,
        toolName: record.toolName,
        isError: record.isError,
        content,
      });
    }
  }
  const priorHistory = records.map((record) => ({
    entryId: record.entryId,
    toolCallId: record.toolCallId,
    toolName: record.toolName,
    isError: record.isError,
    exitCode: record.exitCode ?? null,
    facts: record.facts ?? [],
    ...(record.targetPath !== undefined ? { targetPath: record.targetPath } : {}),
    ...(record.changeRanges !== undefined ? { changeRanges: record.changeRanges } : {}),
  }));
  return { contextEntries, contextMessages, priorHistory };
}

let sequence = 0;
function recordId(prefix) {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

function bashRecord(command, report, { isError = false, exitCode = 0, ...overrides } = {}) {
  const id = recordId("bash");
  return {
    entryId: id,
    toolCallId: `call-${id}`,
    toolName: "bash",
    isError,
    exitCode,
    args: { command },
    text: nativeBashText(report, exitCode, isError),
    ...overrides,
  };
}

function editRecord(path, changeRanges, { isError = false, editCount = 1, ...overrides } = {}) {
  const id = recordId("edit");
  return {
    entryId: id,
    toolCallId: `call-${id}`,
    toolName: "edit",
    isError,
    exitCode: null,
    targetPath: path,
    args: { path, edits: [{ oldText: "old\n", newText: "new\n" }] },
    text: `Successfully replaced ${editCount} block(s) in ${path}.`,
    changeRanges,
    ...overrides,
  };
}

function writeRecord(path, content, { isError = false, ...overrides } = {}) {
  const id = recordId("write");
  return {
    entryId: id,
    toolCallId: `call-${id}`,
    toolName: "write",
    isError,
    exitCode: null,
    targetPath: path,
    args: { path, content },
    text: `Successfully wrote to ${path}`,
    ...overrides,
  };
}

function failingBashTurn(command, report, projection, overrides = {}) {
  return {
    targetEntryId: "current-target",
    messageEntryId: "current-message",
    toolCallId: "current-call",
    toolName: "bash",
    input: { command },
    inputKey: "{}",
    contentBlocks: [{ type: "text", text: nativeBashText(report, 1, true) }],
    details: undefined,
    structured: undefined,
    isError: true,
    durationMs: 1,
    exitCode: 1,
    bashOutput: report,
    timeoutSeconds: undefined,
    branch: [],
    cwd: CWD,
    ...projection,
    ...overrides,
  };
}

function r02Hint(regressedCount) {
  return `${SOURCE_LABEL} 此前通过的 ${regressedCount} 个既有用例在本次检查中连续第 2 次失败（期间观察到生产文件改动，未重新检查，不推断根因）。`;
}

function ruleIds(candidates) {
  return candidates.map((candidate) => candidate.ruleId);
}

test("R02 green-checkpoint: previously passing case failing twice after production edit reports regression checkpoint", () => {
  const pass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha", "beta"] }));
  const edit = editRecord("src/app.mjs", [{ path: "src/app.mjs", startLine: 2, endLine: 2 }]);
  const firstFail = bashRecord(
    TEST_COMMAND,
    syntheticReport({ fail: ["alpha", "beta"] }),
    { isError: true, exitCode: 1 },
  );
  const projection = projectHistory([pass, edit, firstFail]);
  const result = evaluateRules(failingBashTurn(TEST_COMMAND, syntheticReport({ fail: ["alpha", "beta"] }), projection));
  const r02 = result.find((candidate) => candidate.ruleId === "R02");
  assert.ok(r02, "expected R02 candidate");
  assert.deepEqual(ruleIds(result), ["R02"]);
  assert.equal(r02.upstreamId, "green-checkpoint");
  assert.equal(r02.hint, r02Hint(2));
  assert.ok(Buffer.byteLength(r02.hint, "utf8") <= 256);
  assert.ok(!r02.hint.includes("alpha"));
  assert.ok(!r02.hint.includes("beta"));
  assert.equal(r02.factKey, r02.factKey.startsWith("R02:green-checkpoint:") ? r02.factKey : null);
});

test("R02 green-checkpoint: first failure, missing production change, new red, and edit between failures stay silent", () => {
  const pass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha"] }));
  const edit = editRecord("src/app.mjs", [{ path: "src/app.mjs", startLine: 2, endLine: 2 }]);
  const fail = bashRecord(TEST_COMMAND, syntheticReport({ fail: ["alpha"] }), { isError: true, exitCode: 1 });

  const firstOnly = evaluateRules(
    failingBashTurn(TEST_COMMAND, syntheticReport({ fail: ["alpha"] }), projectHistory([pass, edit])),
  );
  assert.deepEqual(ruleIds(firstOnly), []);

  const noProductionChange = evaluateRules(
    failingBashTurn(TEST_COMMAND, syntheticReport({ fail: ["alpha"] }), projectHistory([pass, fail])),
  );
  assert.deepEqual(ruleIds(noProductionChange), []);

  const newRedPass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha"] }));
  const newRedFail = bashRecord(TEST_COMMAND, syntheticReport({ fail: ["fresh"] }), { isError: true, exitCode: 1 });
  const newRed = evaluateRules(
    failingBashTurn(TEST_COMMAND, syntheticReport({ fail: ["fresh"] }), projectHistory([newRedPass, edit, newRedFail])),
  );
  assert.deepEqual(ruleIds(newRed), []);

  const betweenEdit = editRecord("src/app.mjs", [{ path: "src/app.mjs", startLine: 4, endLine: 4 }]);
  const editBetween = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([pass, edit, fail, betweenEdit]),
    ),
  );
  // R08 independently reports the failed repair attempt; R02/R06 must stay silent.
  assert.deepEqual(ruleIds(editBetween), ["R08"]);
});

test("R02 green-checkpoint: test definition changes, recovery, zero execution, and scope changes invalidate the checkpoint", () => {
  const pass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha"] }));
  const edit = editRecord("src/app.mjs", [{ path: "src/app.mjs", startLine: 2, endLine: 2 }]);
  const fail = bashRecord(TEST_COMMAND, syntheticReport({ fail: ["alpha"] }), { isError: true, exitCode: 1 });

  const testEdit = editRecord("tests/app.test.mjs", [{ path: "tests/app.test.mjs", startLine: 1, endLine: 1 }]);
  const definitionBeforeFail = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([pass, testEdit, edit, fail]),
    ),
  );
  assert.deepEqual(ruleIds(definitionBeforeFail), []);

  const definitionAfterFail = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([pass, edit, fail, testEdit]),
    ),
  );
  // R08 independently reports the failed repair attempt; R02/R06 must stay silent.
  assert.deepEqual(ruleIds(definitionAfterFail), ["R08"]);

  const recovered = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha"] }));
  const recovery = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([pass, edit, fail, recovered]),
    ),
  );
  assert.deepEqual(ruleIds(recovery), []);

  const zero = bashRecord(TEST_COMMAND, syntheticReport({}));
  const zeroFail = bashRecord(TEST_COMMAND, syntheticReport({ fail: ["alpha"] }), { isError: true, exitCode: 1 });
  const zeroExecution = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([zero, edit, zeroFail]),
    ),
  );
  assert.deepEqual(ruleIds(zeroExecution), []);

  const otherCommand = "node --test tests/other.test.mjs";
  const otherPass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha"] }));
  const otherFail = bashRecord(otherCommand, syntheticReport({ fail: ["alpha"] }), { isError: true, exitCode: 1 });
  const scopeChange = evaluateRules(
    failingBashTurn(otherCommand, syntheticReport({ fail: ["alpha"] }), projectHistory([otherPass, edit, otherFail])),
  );
  assert.deepEqual(ruleIds(scopeChange), []);
});

test("R02 green-checkpoint: untrusted or invalid history projections, pipe masking, and timeouts cannot trigger", () => {
  const pass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha"] }));
  const edit = editRecord("src/app.mjs", [{ path: "src/app.mjs", startLine: 2, endLine: 2 }]);
  const fail = bashRecord(TEST_COMMAND, syntheticReport({ fail: ["alpha"] }), { isError: true, exitCode: 1 });

  const hiddenPass = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([{ ...pass, visible: false }, edit, fail]),
    ),
  );
  assert.deepEqual(ruleIds(hiddenPass), []);

  const truncatedPassReport = syntheticReport({ pass: ["alpha"] }).replace("✔ alpha (1ms)", "[Showing lines 1-2]\n✔ alpha (1ms)");
  const truncatedPass = bashRecord(TEST_COMMAND, truncatedPassReport);
  const truncated = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([truncatedPass, edit, fail]),
    ),
  );
  assert.deepEqual(ruleIds(truncated), []);

  const secretReport = syntheticReport({ pass: ["alpha"] }).replace("✔ alpha (1ms)", `✔ token=${"ghp_" + "a".repeat(24)} (1ms)`);
  const sensitivePass = bashRecord(TEST_COMMAND, secretReport);
  const sensitive = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([sensitivePass, edit, fail]),
    ),
  );
  assert.deepEqual(ruleIds(sensitive), []);

  const rewrittenPass = { ...pass, projectedArgs: { command: "node --test tests/other.test.mjs" } };
  const rewritten = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([rewrittenPass, edit, fail]),
    ),
  );
  assert.deepEqual(ruleIds(rewritten), []);

  const summaryMismatch = syntheticReport({ fail: ["alpha"] }).replace("ℹ tests 1", "ℹ tests 2");
  const malformedFail = bashRecord(TEST_COMMAND, summaryMismatch, { isError: true, exitCode: 1 });
  const malformed = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([pass, edit, malformedFail]),
    ),
  );
  assert.deepEqual(ruleIds(malformed), []);

  const pipeCommand = "set -o pipefail; node --test tests/app.test.mjs | cat";
  const pipeFail = bashRecord(pipeCommand, syntheticReport({ fail: ["alpha"] }), { isError: true, exitCode: 1 });
  const pipeMasked = evaluateRules(
    failingBashTurn(
      pipeCommand,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([pass, edit, pipeFail]),
    ),
  );
  assert.deepEqual(ruleIds(pipeMasked), []);

  const timeout = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      syntheticReport({ fail: ["alpha"] }),
      projectHistory([pass, edit, fail]),
      { timeoutSeconds: 5 },
    ),
  );
  assert.equal(ruleIds(timeout).includes("R02"), false);
  assert.equal(ruleIds(timeout).includes("R06"), false);
});

function r06Hint(failureCount, regressedCount, path, startLine, endLine, intersectionCount) {
  return `${SOURCE_LABEL} 报告 ${failureCount} 个失败（${regressedCount} 个此前已通过）；堆栈与此前确认的改动区间相交：${path}:L${startLine}-L${endLine}（共 ${intersectionCount} 处，仅列交集，不推断因果）。`;
}

test("R06 ochiai-failing-test-triage: multiple failing stacks intersecting a confirmed change report the intersection", () => {
  const pass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha", "beta"] }));
  const edit = editRecord("src/calc.mjs", [{ path: "src/calc.mjs", startLine: 2, endLine: 2 }]);
  const report = syntheticReport({
    fail: [
      { name: "alpha", frames: [{ path: "src/calc.mjs", line: 2 }] },
      { name: "beta", frames: [{ path: "src/calc.mjs", line: 2 }] },
    ],
  });
  const result = evaluateRules(failingBashTurn(TEST_COMMAND, report, projectHistory([pass, edit])));
  assert.deepEqual(ruleIds(result), ["R06"]);
  const [r06] = result;
  assert.equal(r06.upstreamId, "ochiai-failing-test-triage");
  assert.equal(
    r06.hint,
    r06Hint(2, 2, "src/calc.mjs", 2, 2, 1),
  );
  assert.ok(Buffer.byteLength(r06.hint, "utf8") <= 256);
  assert.ok(!r06.hint.includes("alpha"));
  assert.ok(!r06.hint.includes("beta"));
  assert.ok(!r06.hint.includes("Error"));
  assert.equal(r06.factKey, evaluateRules(failingBashTurn(TEST_COMMAND, report, projectHistory([pass, edit])))[0].factKey);
});

test("R06 ochiai-failing-test-triage: duplicate detail blocks and summary lines are not double counted", () => {
  const pass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha", "beta"] }));
  const edit = editRecord("src/calc.mjs", [{ path: "src/calc.mjs", startLine: 2, endLine: 4 }]);
  const report = syntheticReport({
    fail: [
      { name: "alpha", frames: [{ path: "src/calc.mjs", line: 3 }], duplicate: true },
      { name: "beta", frames: [{ path: "src/calc.mjs", line: 4 }] },
    ],
  });
  const result = evaluateRules(failingBashTurn(TEST_COMMAND, report, projectHistory([pass, edit])));
  assert.deepEqual(ruleIds(result), ["R06"]);
  assert.equal(result[0].hint, r06Hint(2, 2, "src/calc.mjs", 2, 4, 1));
});

test("R06 ochiai-failing-test-triage: single failure, no pass history, pre-pass changes, non-intersecting stacks and definition edits stay silent", () => {
  const pass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha", "beta"] }));
  const edit = editRecord("src/calc.mjs", [{ path: "src/calc.mjs", startLine: 2, endLine: 2 }]);
  const bothFail = (line) =>
    syntheticReport({
      fail: [
        { name: "alpha", frames: [{ path: "src/calc.mjs", line }] },
        { name: "beta", frames: [{ path: "src/calc.mjs", line }] },
      ],
    });

  const singleFail = syntheticReport({
    fail: [{ name: "alpha", frames: [{ path: "src/calc.mjs", line: 2 }] }],
  });
  assert.deepEqual(ruleIds(evaluateRules(failingBashTurn(TEST_COMMAND, singleFail, projectHistory([pass, edit])))), []);

  assert.deepEqual(ruleIds(evaluateRules(failingBashTurn(TEST_COMMAND, bothFail(2), projectHistory([edit])))), []);
  assert.deepEqual(ruleIds(evaluateRules(failingBashTurn(TEST_COMMAND, bothFail(5), projectHistory([pass, edit])))), []);

  const secondPass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha", "beta"] }));
  const prePass = evaluateRules(failingBashTurn(TEST_COMMAND, bothFail(2), projectHistory([pass, edit, secondPass])));
  assert.deepEqual(ruleIds(prePass), []);

  const testEdit = editRecord("tests/app.test.mjs", [{ path: "tests/app.test.mjs", startLine: 1, endLine: 1 }]);
  const afterDefinition = evaluateRules(
    failingBashTurn(TEST_COMMAND, bothFail(2), projectHistory([pass, testEdit, edit])),
  );
  assert.deepEqual(ruleIds(afterDefinition), []);
});

test("R06 ochiai-failing-test-triage: stale line numbers, same-name other package, unconfirmed writes, hidden evidence and invalid reports stay silent", () => {
  const pass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha", "beta"] }));
  const editLine2 = editRecord("src/calc.mjs", [{ path: "src/calc.mjs", startLine: 2, endLine: 2 }]);
  const bothFail = (frame) =>
    syntheticReport({
      fail: [
        { name: "alpha", frames: [frame] },
        { name: "beta", frames: [frame] },
      ],
    });

  const laterEdit = editRecord("src/calc.mjs", [{ path: "src/calc.mjs", startLine: 6, endLine: 6 }]);
  const stale = evaluateRules(
    failingBashTurn(TEST_COMMAND, bothFail({ path: "src/calc.mjs", line: 2 }), projectHistory([pass, editLine2, laterEdit])),
  );
  assert.deepEqual(ruleIds(stale), []);

  const editOtherPackage = editRecord("pkg-a/src/calc.mjs", [{ path: "pkg-a/src/calc.mjs", startLine: 2, endLine: 2 }]);
  const otherPackage = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      bothFail({ path: "pkg-b/src/calc.mjs", line: 2 }),
      projectHistory([pass, editOtherPackage]),
    ),
  );
  assert.deepEqual(ruleIds(otherPackage), []);

  const outside = evaluateRules(
    failingBashTurn(TEST_COMMAND, bothFail({ path: "/outside/src/calc.mjs", line: 2 }), projectHistory([pass, editLine2])),
  );
  assert.deepEqual(ruleIds(outside), []);

  const write = writeRecord("src/calc.mjs", "export function f() { throw new Error('x'); }\n");
  const writeOnly = evaluateRules(
    failingBashTurn(TEST_COMMAND, bothFail({ path: "src/calc.mjs", line: 2 }), projectHistory([pass, write])),
  );
  assert.deepEqual(ruleIds(writeOnly), []);

  const unconfirmedEdit = editRecord("src/calc.mjs", undefined);
  const unconfirmed = evaluateRules(
    failingBashTurn(TEST_COMMAND, bothFail({ path: "src/calc.mjs", line: 2 }), projectHistory([pass, unconfirmedEdit])),
  );
  assert.deepEqual(ruleIds(unconfirmed), []);

  const hiddenEdit = evaluateRules(
    failingBashTurn(TEST_COMMAND, bothFail({ path: "src/calc.mjs", line: 2 }), projectHistory([pass, { ...editLine2, visible: false }])),
  );
  assert.deepEqual(ruleIds(hiddenEdit), []);

  const rewrittenEdit = evaluateRules(
    failingBashTurn(
      TEST_COMMAND,
      bothFail({ path: "src/calc.mjs", line: 2 }),
      projectHistory([pass, { ...editLine2, projectedArgs: { path: "src/other.mjs", edits: editLine2.args.edits } }]),
    ),
  );
  assert.deepEqual(ruleIds(rewrittenEdit), []);

  const truncatedCurrent = `${bothFail({ path: "src/calc.mjs", line: 2 })}[Showing lines 1-9]\n`;
  assert.deepEqual(
    ruleIds(evaluateRules(failingBashTurn(TEST_COMMAND, truncatedCurrent, projectHistory([pass, editLine2])))),
    [],
  );

  const pipeCommand = "set -o pipefail; node --test tests/app.test.mjs | cat";
  assert.deepEqual(
    ruleIds(evaluateRules(failingBashTurn(pipeCommand, bothFail({ path: "src/calc.mjs", line: 2 }), projectHistory([pass, editLine2])))),
    [],
  );
});

test("R02 and R06 precedence: a consecutive failure whose stack intersects a change yields R06 higher priority than R02", () => {
  const pass = bashRecord(TEST_COMMAND, syntheticReport({ pass: ["alpha", "beta"] }));
  const edit = editRecord("src/calc.mjs", [{ path: "src/calc.mjs", startLine: 2, endLine: 2 }]);
  const failReport = syntheticReport({
    fail: [
      { name: "alpha", frames: [{ path: "src/calc.mjs", line: 2 }] },
      { name: "beta", frames: [{ path: "src/calc.mjs", line: 2 }] },
    ],
  });
  const firstFail = bashRecord(TEST_COMMAND, failReport, { isError: true, exitCode: 1 });
  const result = evaluateRules(failingBashTurn(TEST_COMMAND, failReport, projectHistory([pass, edit, firstFail])));
  assert.deepEqual(ruleIds(result), ["R02", "R06"]);
  const r02 = result.find((candidate) => candidate.ruleId === "R02");
  const r06 = result.find((candidate) => candidate.ruleId === "R06");
  assert.ok(r02 && r06);
  assert.ok(r06.priority > r02.priority);
});
