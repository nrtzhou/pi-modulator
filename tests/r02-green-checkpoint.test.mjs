import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  runPi,
} from "./harness.mjs";
import {
  QUESTION,
  SENTINEL,
  NO_INHERITED_TEST_CONTEXT,
  assertNormalizedParity,
  assertSilentRun,
  bashCall,
  editCall,
  multiEditCall,
  r02Hint,
  runPair,
  writeFile,
  writeExecutable,
} from "./t13-helpers.mjs";

const TEST_FILE = "tests/calc.test.mjs";
const TEST_COMMAND = `node --test ${TEST_FILE}`;
const CALC_SOURCE = [
  "export function add(a, b) {",
  "  return a + b;",
  "}",
  "export function zero() {",
  "  return 0;",
  "}",
  "",
].join("\n");
const CALC_TESTS = [
  'import test from "node:test";',
  'import assert from "node:assert/strict";',
  'import { add, zero } from "../src/calc.mjs";',
  'test("adds numbers", () => { assert.equal(add(1, 2), 3); });',
  'test("returns zero", () => { assert.equal(zero(), 0); });',
  "",
].join("\n");

function prepareCalc(project) {
  writeFile(project, "src/calc.mjs", CALC_SOURCE);
  writeFile(project, TEST_FILE, CALC_TESTS);
}

function breakCalc() {
  return multiEditCall("src/calc.mjs", [
    { oldText: "  return a + b;\n", newText: "  return a - b - 1;\n" },
    { oldText: "  return 0;\n", newText: "  return 1;\n" },
  ]);
}

test("R02 green-checkpoint: real Pi confirms existing tests passed, production edit, and two consecutive failures deliver one hint", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      bashCall(TEST_COMMAND),
      breakCalc(),
      bashCall(TEST_COMMAND),
      bashCall(TEST_COMMAND),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, () => prepareCalc(project), {
      responses,
      env: NO_INHERITED_TEST_CONTEXT,
    });
    assertNormalizedParity(baseline, loaded);
    assert.equal(loaded.providerRequests.length, 5);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const expected = r02Hint(2);
    assert.equal(edits[0].type, "context_edit");
    assert.equal(edits[0].replacement.content.length, 2);
    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 4);
    assert.equal(probeResults[0].isError, false);
    assert.equal(probeResults[0].structuredContent.exit_code, 0);
    assert.equal(probeResults[1].toolName, "edit");
    assert.equal(probeResults[1].isError, false);
    assert.equal(probeResults[2].isError, true);
    assert.equal(probeResults[3].isError, true);
    assert.equal(edits[0].replacement.content[0].text, probeResults[3].content[0].text);
    assert.deepEqual(edits[0].replacement.content[1], { type: "text", text: expected });
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
    assert.ok(!expected.includes("adds numbers"));
    assert.ok(!expected.includes("returns zero"));
    assert.ok(!expected.includes("src/calc.mjs"));
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
    assert.equal(turnEnds.length, 4);
    assert.equal(edits[0].targetId, turnEnds[3].toolResultEntryIds[0]);
    for (let index = 0; index < 4; index += 1) {
      assert.equal(findHintBlocksInRequest(loaded, index).length, 0, `request ${index}`);
    }
    const finalHints = findHintBlocksInRequest(loaded, 4);
    assert.equal(finalHints.length, 1);
    assert.deepEqual(finalHints[0].hints, [{ type: "text", text: expected }]);
    assert.equal(findHintBlocksInRequest(baseline, 4).length, 0);
  } finally {
    project.cleanup();
  }
});

test("R02 green-checkpoint: first failure, pipe masking, recovery, and production edits between failures stay silent with workflow parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const scenarios = [
      {
        name: "first failure",
        responses: [bashCall(TEST_COMMAND), breakCalc(), bashCall(TEST_COMMAND), { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }],
      },
      {
        name: "pipe masked",
        responses: [
          bashCall(TEST_COMMAND),
          breakCalc(),
          bashCall(`set -o pipefail; ${TEST_COMMAND} | cat`),
          bashCall(`set -o pipefail; ${TEST_COMMAND} | cat`),
          { kind: "text", text: QUESTION },
          { kind: "text", text: SENTINEL },
        ],
      },
      {
        name: "recovered",
        responses: [
          bashCall(TEST_COMMAND),
          breakCalc(),
          bashCall(TEST_COMMAND),
          editCall("src/calc.mjs", "  return a - b - 1;\n", "  return a + b;\n"),
          editCall("src/calc.mjs", "  return 1;\n", "  return 0;\n"),
          bashCall(TEST_COMMAND),
          { kind: "text", text: QUESTION },
          { kind: "text", text: SENTINEL },
        ],
      },
      {
        name: "production edit between failures",
        responses: [
          bashCall(TEST_COMMAND),
          breakCalc(),
          bashCall(TEST_COMMAND),
          editCall("src/calc.mjs", "  return 1;\n", "  return 2;\n"),
          bashCall(TEST_COMMAND),
          { kind: "text", text: QUESTION },
          { kind: "text", text: SENTINEL },
        ],
      },
    ];
    for (const scenario of scenarios) {
      const { baseline, loaded } = runPair(project, () => prepareCalc(project), {
        responses: scenario.responses,
        env: NO_INHERITED_TEST_CONTEXT,
      });
      assertNormalizedParity(baseline, loaded);
      const edits = contextEditEntries(loaded);
      if (scenario.name === "production edit between failures") {
        // R08 independently reports the failed repair attempt; R02 must stay silent.
        assert.equal(edits.length, 1, scenario.name);
        const hint = edits[0].replacement.content.at(-1).text;
        assert.ok(hint.includes("修复尝试 1 次"), scenario.name);
        assert.notEqual(hint, r02Hint(2), scenario.name);
      } else {
        assert.equal(edits.length, 0, scenario.name);
      }
      assert.equal(finalAssistantText(loaded), QUESTION, scenario.name);
    }
  } finally {
    project.cleanup();
  }
});

test("R02 green-checkpoint: new red, test definition edits, scope changes, and zero execution cannot reuse a passing checkpoint", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const condTest = [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { readFileSync } from "node:fs";',
      'const mode = readFileSync("mode.txt", "utf8").trim();',
      'if (mode === "extra") test("fresh", () => assert.equal(1, 0));',
      'test("existing", () => assert.equal(1, 1));',
      "",
    ].join("\n");
    const prepareNewRed = () => {
      writeFile(project, "mode.txt", "base\n");
      writeFile(project, "tests/cond.test.mjs", condTest);
    };
    const newRedResponses = [
      bashCall("node --test tests/cond.test.mjs"),
      editCall("mode.txt", "base\n", "extra\n"),
      bashCall("node --test tests/cond.test.mjs"),
      bashCall("node --test tests/cond.test.mjs"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const newRed = runPair(project, prepareNewRed, { responses: newRedResponses, env: NO_INHERITED_TEST_CONTEXT });
    assertNormalizedParity(newRed.baseline, newRed.loaded);
    assert.equal(contextEditEntries(newRed.loaded).length, 0);

    const prepareDefinition = () => {
      writeFile(project, "src/calc.mjs", CALC_SOURCE);
      writeFile(project, "tests/app.test.mjs", CALC_TESTS);
    };
    const definitionResponses = [
      bashCall("node --test tests/app.test.mjs"),
      editCall("tests/app.test.mjs", "assert.equal(add(1, 2), 3);", "assert.equal(add(1, 2), 4);"),
      breakCalc(),
      bashCall("node --test tests/app.test.mjs"),
      bashCall("node --test tests/app.test.mjs"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const definition = runPair(project, prepareDefinition, {
      responses: definitionResponses,
      env: NO_INHERITED_TEST_CONTEXT,
    });
    assertNormalizedParity(definition.baseline, definition.loaded);
    assert.equal(contextEditEntries(definition.loaded).length, 0);

    const extraTests = [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { add, zero } from "../src/calc.mjs";',
      'test("extra add", () => { assert.equal(add(1, 2), 3); });',
      'test("extra zero", () => { assert.equal(zero(), 0); });',
      "",
    ].join("\n");
    const prepareScoped = () => {
      prepareCalc(project);
      writeFile(project, "tests/extra.test.mjs", extraTests);
    };
    const scopeCommand = "node --test tests/calc.test.mjs tests/extra.test.mjs";
    const scopeResponses = [
      bashCall(TEST_COMMAND),
      breakCalc(),
      bashCall(scopeCommand),
      bashCall(scopeCommand),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const scope = runPair(project, prepareScoped, { responses: scopeResponses, env: NO_INHERITED_TEST_CONTEXT });
    assertNormalizedParity(scope.baseline, scope.loaded);
    assert.equal(contextEditEntries(scope.loaded).length, 0);

    const zeroReport = [
      "ℹ tests 0",
      "ℹ suites 0",
      "ℹ pass 0",
      "ℹ fail 0",
      "ℹ cancelled 0",
      "ℹ skipped 0",
      "ℹ todo 0",
      "ℹ duration_ms 1",
      "",
    ].join("\n");
    const failReport = [
      "✖ alpha (1ms)",
      "✖ beta (1ms)",
      "ℹ tests 2",
      "ℹ suites 0",
      "ℹ pass 0",
      "ℹ fail 2",
      "ℹ cancelled 0",
      "ℹ skipped 0",
      "ℹ todo 0",
      "ℹ duration_ms 1",
      "",
      "✖ failing tests:",
      "",
      "test at tests/zero.test.mjs:3:3",
      "✖ alpha (1ms)",
      "  Error: synthetic",
      "",
      "test at tests/zero.test.mjs:4:3",
      "✖ beta (1ms)",
      "  Error: synthetic",
      "",
    ].join("\n");
    const stubNode = [
      "#!/bin/sh",
      'mode=$(cat mode.txt 2>/dev/null)',
      'if [ "$mode" = "fail" ]; then cat fail-report.txt; exit 1; fi',
      "cat zero-report.txt",
      "exit 0",
      "",
    ].join("\n");
    const prepareZero = () => {
      writeFile(project, "mode.txt", "zero\n");
      writeFile(project, "zero-report.txt", zeroReport);
      writeFile(project, "fail-report.txt", failReport);
      writeExecutable(project, "tools/bin/node", stubNode);
      writeFile(project, "tests/zero.test.mjs", "export {};\n");
    };
    const zeroCommand = "tools/bin/node --test tests/zero.test.mjs";
    const zeroResponses = [
      bashCall(zeroCommand),
      editCall("mode.txt", "zero\n", "fail\n"),
      bashCall(zeroCommand),
      bashCall(zeroCommand),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const zero = runPair(project, prepareZero, { responses: zeroResponses, env: NO_INHERITED_TEST_CONTEXT });
    assertNormalizedParity(zero.baseline, zero.loaded);
    assert.equal(contextEditEntries(zero.loaded).length, 0);
  } finally {
    project.cleanup();
  }
});

test("R02 green-checkpoint: untrusted project observations stay silent even when the sequence would otherwise match", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      bashCall(TEST_COMMAND),
      breakCalc(),
      bashCall(TEST_COMMAND),
      bashCall(TEST_COMMAND),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    prepareCalc(project);
    const untrusted = runPi(project, { responses, product: true, untrusted: true, env: NO_INHERITED_TEST_CONTEXT });
    assertSilentRun(untrusted);
  } finally {
    project.cleanup();
  }
});
