import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  runPi,
  SOURCE_LABEL,
} from "./harness.mjs";
import {
  assertSilentStubRun,
  assertStubParity,
  bashToolResults,
  bashTurnEnds,
  normalizeToolTimings,
  PYTEST_FAIL_OUTPUT,
  PYTEST_PASS_OUTPUT,
  pytestFailOutput,
  QUESTION,
  r08Hint,
  r09Hint,
  resetProject,
  runPairWithStub,
  SENTINEL,
  writeProjectFile,
} from "./t14-helpers.mjs";

const INITIAL_CALC = "export function sum(a, b) {\n  return a - b;\n}\n";
const NO_INHERITED_TEST_CONTEXT = { NODE_TEST_CONTEXT: undefined, NODE_TEST_WORKER_ID: undefined };

function editCall(oldText, newText) {
  return {
    kind: "toolCalls",
    calls: [{ name: "edit", args: { path: "src/calc.mjs", edits: [{ oldText, newText }] } }],
  };
}

function pytestCall() {
  return { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest tests" } }] };
}

test("R08 stuck-repair-tabu-ledger: repeated failure after distinct edits reports repair attempts while direct reruns stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = () => writeProjectFile(project, "src/calc.mjs", INITIAL_CALC);
    const responses = [
      pytestCall(),
      editCall("return a - b;", "return a + b + 0;"),
      pytestCall(),
      pytestCall(),
      editCall("return a + b + 0;", "return a + b + 1;"),
      pytestCall(),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const failCase = { output: PYTEST_FAIL_OUTPUT, exit: 1 };
    const { baseline, loaded } = runPairWithStub(project, {
      setup,
      responses,
      cases: [failCase, failCase, failCase, failCase],
    });
    assertStubParity(baseline, loaded);
    assert.ok(!loaded.stderr.includes(SENTINEL));

    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 2, "attempt 1 and attempt 2 deliver once each; the direct rerun adds nothing");
    const turnEnds = bashTurnEnds(loaded);
    assert.equal(turnEnds.length, 6);
    assert.equal(edits[0].targetId, turnEnds[2].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[5].toolResultEntryIds[0]);
    assert.equal(
      contextEditEntries(loaded).some((edit) => edit.targetId === turnEnds[3].toolResultEntryIds[0]),
      false,
      "rerun without modification does not create a new repair attempt",
    );
    assert.equal(edits[0].replacement.content.at(-1).text, r08Hint(1));
    assert.equal(edits[1].replacement.content.at(-1).text, r08Hint(2));
    for (const [index, edit] of edits.entries()) {
      const hint = edit.replacement.content.at(-1).text;
      assert.ok(hint.startsWith(SOURCE_LABEL));
      assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
      for (const forbidden of ["test_sum", "assert", "pytest", "src/calc.mjs", "a - b", "a + b"]) {
        assert.equal(hint.includes(forbidden), false, `${hint} must not echo ${forbidden}`);
      }
      const targetProbe = bashToolResults(loaded)[index === 0 ? 2 : 5];
      assert.equal(edit.replacement.content.length, 2);
      assert.equal(edit.replacement.content[0].text, targetProbe.content[0].text);
      assert.deepEqual(edit.replacement.content.at(-1), { type: "text", text: hint });
    }

    assert.equal(findHintBlocksInRequest(loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 1).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 3)[0].hints[0].text, r08Hint(1));
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 5).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 6).length, 2);
    assert.equal(findHintBlocksInRequest(loaded, 6)[1].hints[0].text, r08Hint(2));
  } finally {
    project.cleanup();
  }
});

test("R09 charnov-oscillation-reset: same failure compares base and round-trip enhanced hints without standalone delivery", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = () => writeProjectFile(project, "src/calc.mjs", INITIAL_CALC);
    const failCase = { output: PYTEST_FAIL_OUTPUT, exit: 1 };
    const oscillatingResponses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/calc.mjs" } }] },
      pytestCall(),
      editCall("return a - b;", "return a + b;"),
      pytestCall(),
      editCall("return a + b;", "return a - b;"),
      pytestCall(),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const oscillating = runPairWithStub(project, {
      setup,
      responses: oscillatingResponses,
      cases: [failCase, failCase, failCase],
    });
    assertStubParity(oscillating.baseline, oscillating.loaded);
    assert.ok(!oscillating.loaded.stderr.includes(SENTINEL));
    const edits = contextEditEntries(oscillating.loaded);
    assert.equal(edits.length, 2);
    const turnEnds = bashTurnEnds(oscillating.loaded);
    assert.equal(turnEnds.length, 6);
    assert.equal(edits[0].targetId, turnEnds[3].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[5].toolResultEntryIds[0]);
    assert.equal(edits[0].replacement.content.at(-1).text, r08Hint(1));
    assert.equal(edits[1].replacement.content.at(-1).text, r09Hint(2, "src/calc.mjs", 1));
    assert.notEqual(edits[1].replacement.content.at(-1).text, r08Hint(2));
    assert.equal(
      contextEditEntries(oscillating.loaded).some((edit) => edit.targetId === turnEnds[0].toolResultEntryIds[0]),
      false,
      "successful read never receives a hint",
    );
    const probeResults = bashToolResults(oscillating.loaded);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.equal(edits[0].replacement.content[0].text, probeResults[3].content[0].text);
    assert.equal(edits[1].replacement.content.length, 2);
    assert.equal(edits[1].replacement.content[0].text, probeResults[5].content[0].text);
    assert.equal(findHintBlocksInRequest(oscillating.loaded, 0).length, 0);
    assert.equal(findHintBlocksInRequest(oscillating.loaded, 3).length, 0);
    assert.equal(findHintBlocksInRequest(oscillating.loaded, 4).length, 1);
    assert.equal(findHintBlocksInRequest(oscillating.loaded, 6).length, 2);
    for (const edit of edits) {
      const hint = edit.replacement.content.at(-1).text;
      assert.ok(hint.startsWith(SOURCE_LABEL));
      assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
      for (const forbidden of ["test_sum", "assert", "pytest", "return a"]) {
        assert.equal(hint.includes(forbidden), false, `${hint} must not echo ${forbidden}`);
      }
    }

    const plainResponses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/calc.mjs" } }] },
      pytestCall(),
      editCall("return a - b;", "return a + b;"),
      pytestCall(),
      editCall("return a + b;", "return a * b;"),
      pytestCall(),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const plain = runPairWithStub(project, {
      setup,
      responses: plainResponses,
      cases: [failCase, failCase, failCase],
    });
    assertStubParity(plain.baseline, plain.loaded);
    const plainEdits = contextEditEntries(plain.loaded);
    assert.equal(plainEdits.length, 2);
    assert.equal(plainEdits[0].replacement.content.at(-1).text, r08Hint(1));
    assert.equal(plainEdits[1].replacement.content.at(-1).text, r08Hint(2));
    assert.equal(plainEdits[1].replacement.content.at(-1).text.includes("当前变化"), false);
    assert.notEqual(plainEdits[1].replacement.content.at(-1).text, edits[1].replacement.content.at(-1).text);
  } finally {
    project.cleanup();
  }
});

test("R08/R09 adjacent silence: same-name packages, scope changes, recovery resets and oscillation without prior failure stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = () => writeProjectFile(project, "src/pkg_a/calc.mjs", INITIAL_CALC);
    const failA = { output: pytestFailOutput("tests/pkg_a/test_calc.py", "test_sum"), exit: 1 };
    const failB = { output: pytestFailOutput("tests/pkg_b/test_calc.py", "test_sum"), exit: 1 };
    const pass = { output: PYTEST_PASS_OUTPUT, exit: 0 };
    const responses = [
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "toolCalls", calls: [{ name: "edit", args: { path: "src/pkg_a/calc.mjs", edits: [{ oldText: "return a - b;", newText: "return a + b;" }] } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest -k test_sum" } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "toolCalls", calls: [{ name: "edit", args: { path: "src/pkg_a/calc.mjs", edits: [{ oldText: "return a + b;", newText: "return a * b;" }] } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "toolCalls", calls: [{ name: "edit", args: { path: "src/pkg_a/calc.mjs", edits: [{ oldText: "return a * b;", newText: "return a / b;" }] } }] },
      { kind: "toolCalls", calls: [{ name: "bash", args: { command: "pytest" } }] },
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairWithStub(project, {
      setup,
      responses,
      cases: [failA, failB, failA, pass, failA, failA],
    });
    assertStubParity(baseline, loaded);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1, "only the repeated failure after recovery delivers");
    const turnEnds = bashTurnEnds(loaded);
    assert.equal(turnEnds.length, 9);
    assert.equal(edits[0].targetId, turnEnds[8].toolResultEntryIds[0]);
    assert.equal(edits[0].replacement.content.at(-1).text, r08Hint(1));
    assert.equal(edits[0].replacement.content.at(-1).text.includes("当前变化"), false);
  } finally {
    project.cleanup();
  }
});

test("R09 oscillation never emits a standalone hint when R08 is not established", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = () => writeProjectFile(project, "src/calc.mjs", INITIAL_CALC);
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/calc.mjs" } }] },
      editCall("return a - b;", "return a + b;"),
      editCall("return a + b;", "return a - b;"),
      pytestCall(),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairWithStub(project, {
      setup,
      responses,
      cases: [{ output: PYTEST_FAIL_OUTPUT, exit: 1 }],
    });
    assertSilentStubRun(baseline, loaded);
  } finally {
    project.cleanup();
  }
});

test("R08 evidence invalidation: untrusted, blocked, cancelled, rewritten, replaced, redacted, truncated and sensitive runs stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = () => writeProjectFile(project, "src/calc.mjs", INITIAL_CALC);
    const responses = [
      pytestCall(),
      editCall("return a - b;", "return a + b;"),
      pytestCall(),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const failCase = { output: PYTEST_FAIL_OUTPUT, exit: 1 };
    const truncatedCase = {
      output: `${PYTEST_FAIL_OUTPUT}[Showing lines 1-2 of 2 (50KB limit). Full output: /tmp/out.log]\n`,
      exit: 1,
    };
    const sensitiveCase = {
      output: `${PYTEST_FAIL_OUTPUT}token=${"ghp_" + "a".repeat(24)}\n`,
      exit: 1,
    };
    const oversizedCase = {
      output: `${"x".repeat(17 * 1024)}\n${PYTEST_FAIL_OUTPUT}`,
      exit: 1,
    };
    const scenarios = [
      { name: "untrusted", options: { untrusted: true }, cases: [failCase, failCase] },
      { name: "blocked", options: { interfere: { blockToolCall: true } }, cases: [failCase, failCase] },
      { name: "cancelled", options: { interfere: { abortInToolResult: true } }, cases: [failCase, failCase] },
      {
        name: "replaced result",
        options: { order: ["product", "interfere"], interfere: { replaceResultBlocks: [{ type: "text", text: "REPLACED" }] } },
        cases: [failCase, failCase],
      },
      {
        name: "redacted details",
        options: { order: ["interfere", "product"], interfere: { redactDetails: true } },
        cases: [failCase, failCase],
      },
      {
        name: "flipped error state",
        options: { order: ["product", "interfere"], interfere: { flipIsError: true } },
        cases: [failCase, failCase],
      },
      { name: "rewritten command", options: { interfere: { rewriteCommand: "pytest tests -k other" } }, cases: [failCase, failCase] },
      { name: "truncated output", options: {}, cases: [truncatedCase, truncatedCase] },
      { name: "sensitive output", options: {}, cases: [sensitiveCase, sensitiveCase] },
      { name: "oversized draft", options: {}, cases: [oversizedCase, oversizedCase] },
    ];
    for (const scenario of scenarios) {
      const { baseline, loaded } = runPairWithStub(project, {
        setup,
        responses,
        cases: scenario.cases,
        ...scenario.options,
      });
      assert.equal(baseline.status, 0, `${scenario.name} baseline: ${baseline.stderr}`);
      assert.equal(loaded.status, 0, `${scenario.name}: ${loaded.stderr}`);
      assert.equal(contextEditEntries(baseline).length, 0, scenario.name);
      assert.equal(contextEditEntries(loaded).length, 0, scenario.name);
    }
  } finally {
    project.cleanup();
  }
});

test("R08 pure appends and zero-duration results remain valid evidence while preserving original blocks", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = () => writeProjectFile(project, "src/calc.mjs", INITIAL_CALC);
    const responses = [
      pytestCall(),
      editCall("return a - b;", "return a + b;"),
      pytestCall(),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const failCase = { output: PYTEST_FAIL_OUTPUT, exit: 1 };
    const { baseline, loaded } = runPairWithStub(project, {
      setup,
      responses,
      cases: [failCase, failCase],
      order: ["interfere", "product"],
      interfere: { appendResultBlock: "EXTRA_APPENDED_BLOCK", forceZeroDuration: true },
    });
    assertStubParity(baseline, loaded);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const turnEnds = bashTurnEnds(loaded);
    assert.equal(turnEnds.length, 3);
    assert.equal(edits[0].targetId, turnEnds[2].toolResultEntryIds[0]);
    assert.equal(turnEnds[2].toolResults[0].durationMs, 0);
    const blocks = edits[0].replacement.content;
    assert.equal(blocks.length, 3);
    assert.deepEqual(blocks[1], { type: "text", text: "EXTRA_APPENDED_BLOCK" });
    assert.deepEqual(blocks[2], { type: "text", text: r08Hint(1) });
    const probeResults = bashToolResults(loaded);
    assert.equal(blocks[0].text, probeResults[2].content[0].text);
  } finally {
    project.cleanup();
  }
});

test("R08/R09 real node --test: real built-in edits and real Node failure report merge the round-trip summary", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const setup = () => {
      writeProjectFile(project, "src/calc.mjs", "export function sum(a, b) {\n  return a - b;\n}\n");
      writeProjectFile(
        project,
        "tests/calc.test.mjs",
        [
          'import test from "node:test";',
          'import assert from "node:assert/strict";',
          'import { sum } from "../src/calc.mjs";',
          'test("sum adds two numbers", () => {',
          "  assert.equal(sum(1, 2), 3);",
          "});",
          "",
        ].join("\n"),
      );
    };
    const nodeCall = { kind: "toolCalls", calls: [{ name: "bash", args: { command: "node --test tests/calc.test.mjs" } }] };
    const responses = [
      { kind: "toolCalls", calls: [{ name: "read", args: { path: "src/calc.mjs" } }] },
      nodeCall,
      editCall("return a - b;", "return a + b + 1;"),
      nodeCall,
      editCall("return a + b + 1;", "return a - b;"),
      nodeCall,
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    resetProject(project);
    setup();
    const baseline = runPi(project, { responses, product: false, env: NO_INHERITED_TEST_CONTEXT });
    resetProject(project);
    setup();
    const loaded = runPi(project, { responses, product: true, env: NO_INHERITED_TEST_CONTEXT });
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(contextEditEntries(baseline).length, 0);
    assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(finalAssistantText(loaded), finalAssistantText(baseline));
    assert.deepEqual(
      normalizeToolTimings(normalizedProviderRequests(loaded, true)),
      normalizeToolTimings(normalizedProviderRequests(baseline, false)),
    );
    assert.deepEqual(
      normalizeToolTimings(normalizedOriginalEvents(loaded)),
      normalizeToolTimings(normalizedOriginalEvents(baseline)),
    );
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 2);
    const turnEnds = bashTurnEnds(loaded);
    assert.equal(turnEnds.length, 6);
    assert.equal(edits[0].targetId, turnEnds[3].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, turnEnds[5].toolResultEntryIds[0]);
    assert.equal(edits[0].replacement.content.at(-1).text, r08Hint(1));
    assert.equal(edits[1].replacement.content.at(-1).text, r09Hint(2, "src/calc.mjs", 1));
    assert.equal(edits[1].replacement.content.at(-1).text.includes("sum adds"), false);
  } finally {
    project.cleanup();
  }
});
