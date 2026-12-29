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
  r06Hint,
  runPair,
  writeCall,
  writeFile,
} from "./t13-helpers.mjs";

const MATH_TEST = "tests/math.test.mjs";
const MATH_COMMAND = `node --test ${MATH_TEST}`;
const MATH_SOURCE = [
  "export function parseInput(value) {",
  "  return Number(value);",
  "}",
  "",
].join("\n");
const MATH_TESTS = [
  'import test from "node:test";',
  'import assert from "node:assert/strict";',
  'import { parseInput } from "../src/math.mjs";',
  'test("parses integer", () => { assert.equal(parseInput("42"), 42); });',
  'test("parses decimal", () => { assert.equal(parseInput("4.5"), 4.5); });',
  "",
].join("\n");

function prepareMath(project, source = MATH_SOURCE, tests = MATH_TESTS) {
  writeFile(project, "src/math.mjs", source);
  writeFile(project, MATH_TEST, tests);
}

function breakParse() {
  return editCall("src/math.mjs", "  return Number(value);\n", '  throw new Error("parse failed");\n');
}

test("R06 ochiai-failing-test-triage: two failing stacks intersecting the confirmed edit range deliver one bounded intersection hint", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      bashCall(MATH_COMMAND),
      breakParse(),
      bashCall(MATH_COMMAND),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, () => prepareMath(project), {
      responses,
      env: NO_INHERITED_TEST_CONTEXT,
    });
    assertNormalizedParity(baseline, loaded);
    assert.equal(loaded.providerRequests.length, 4);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 1);
    const expected = r06Hint(2, 2, "src/math.mjs", 2, 2, 1);
    assert.equal(edits[0].type, "context_edit");
    assert.equal(edits[0].replacement.content.length, 2);
    const probeResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(probeResults.length, 3);
    assert.equal(probeResults[1].toolName, "edit");
    assert.equal(probeResults[1].isError, false);
    assert.equal(probeResults[2].isError, true);
    assert.equal(probeResults[2].structuredContent.exit_code, 1);
    assert.equal(edits[0].replacement.content[0].text, probeResults[2].content[0].text);
    assert.deepEqual(edits[0].replacement.content[1], { type: "text", text: expected });
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
    for (const forbidden of ["parses integer", "parses decimal", "parse failed", "AssertionError", "throw"]) {
      assert.ok(!expected.includes(forbidden), `hint must not echo ${forbidden}`);
    }
    assert.match(expected, /仅列交集，不推断因果/);
    const turnEnds = loaded.probeRecords.filter((record) => record.kind === "turn_end" && record.toolResults?.length === 1);
    assert.equal(turnEnds.length, 3);
    assert.equal(edits[0].targetId, turnEnds[2].toolResultEntryIds[0]);
    for (let index = 0; index < 3; index += 1) assert.equal(findHintBlocksInRequest(loaded, index).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(baseline, 3).length, 0);
  } finally {
    project.cleanup();
  }
});

test("R06 ochiai-failing-test-triage: single failure, no pass history, non-intersecting stack, unconfirmed write, stale lines, and same-name package stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const scenarios = [
      {
        name: "single failure",
        prepare: () => prepareMath(project),
        responses: [
          bashCall(MATH_COMMAND),
          editCall(
            "src/math.mjs",
            "  return Number(value);\n",
            '  if (value === "4.5") throw new Error("boom");\n  return Number(value);\n',
          ),
          bashCall(MATH_COMMAND),
          { kind: "text", text: QUESTION },
          { kind: "text", text: SENTINEL },
        ],
      },
      {
        name: "no pass history",
        prepare: () => prepareMath(project),
        responses: [breakParse(), bashCall(MATH_COMMAND), { kind: "text", text: QUESTION }, { kind: "text", text: SENTINEL }],
      },
      {
        name: "non-intersecting stack",
        prepare: () => prepareMath(project),
        responses: [
          bashCall(MATH_COMMAND),
          editCall("src/math.mjs", "  return Number(value);\n", "  return Number(value) + 1;\n"),
          bashCall(MATH_COMMAND),
          { kind: "text", text: QUESTION },
          { kind: "text", text: SENTINEL },
        ],
      },
      {
        name: "unconfirmed whole-file write",
        prepare: () => prepareMath(project),
        responses: [
          bashCall(MATH_COMMAND),
          writeCall("src/math.mjs", 'export function parseInput() {\n  throw new Error("write failure");\n}\n'),
          bashCall(MATH_COMMAND),
          { kind: "text", text: QUESTION },
          { kind: "text", text: SENTINEL },
        ],
      },
      {
        name: "stale line numbers",
        prepare: () =>
          prepareMath(
            project,
            [
              "export function helper() {",
              "  return 1;",
              "}",
              "export function parseInput(value) {",
              "  return Number(value);",
              "}",
              "",
            ].join("\n"),
          ),
        responses: [
          bashCall(MATH_COMMAND),
          editCall("src/math.mjs", "  return Number(value);\n", '  throw new Error("parse failed");\n'),
          editCall("src/math.mjs", "export function helper() {\n", "export function helper() { // touched\n"),
          bashCall(MATH_COMMAND),
          { kind: "text", text: QUESTION },
          { kind: "text", text: SENTINEL },
        ],
      },
      {
        name: "same-name other package",
        prepare: () => {
          writeFile(project, "pkg-a/src/calc.mjs", 'export function mode() {\n  return "ok";\n}\n');
          writeFile(project, "pkg-b/src/calc.mjs", 'export function check() {\n  throw new Error("same-name failure");\n}\n');
          writeFile(
            project,
            "tests/packages.test.mjs",
            [
              'import test from "node:test";',
              'import assert from "node:assert/strict";',
              'import { mode } from "../pkg-a/src/calc.mjs";',
              'import { check } from "../pkg-b/src/calc.mjs";',
              'test("first", () => { if (mode() === "bad") check(); assert.ok(true); });',
              'test("second", () => { if (mode() === "bad") check(); assert.ok(true); });',
              "",
            ].join("\n"),
          );
        },
        responses: [
          bashCall("node --test tests/packages.test.mjs"),
          editCall("pkg-a/src/calc.mjs", '  return "ok";\n', '  return "bad";\n'),
          bashCall("node --test tests/packages.test.mjs"),
          { kind: "text", text: QUESTION },
          { kind: "text", text: SENTINEL },
        ],
      },
    ];
    for (const scenario of scenarios) {
      const { baseline, loaded } = runPair(project, scenario.prepare, {
        responses: scenario.responses,
        env: NO_INHERITED_TEST_CONTEXT,
      });
      assertNormalizedParity(baseline, loaded);
      assert.equal(contextEditEntries(loaded).length, 0, scenario.name);
      const failTurns = loaded.probeRecords.filter(
        (record) => record.kind === "turn_end" && record.toolResults?.[0]?.toolName === "bash" && record.toolResults[0].isError === true,
      );
      if (scenario.name === "no pass history" || scenario.name === "single failure") {
        assert.equal(failTurns.length, 1, scenario.name);
      }
      assert.equal(finalAssistantText(loaded), QUESTION, scenario.name);
      assert.ok(!loaded.stderr.includes("SENTINEL"), scenario.name);
    }
  } finally {
    project.cleanup();
  }
});

test("R06 ochiai-failing-test-triage: untrusted observations stay silent even when stacks and changed lines intersect", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const responses = [
      bashCall(MATH_COMMAND),
      breakParse(),
      bashCall(MATH_COMMAND),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    prepareMath(project);
    const untrusted = runPi(project, { responses, product: true, untrusted: true, env: NO_INHERITED_TEST_CONTEXT });
    assertSilentRun(untrusted);
  } finally {
    project.cleanup();
  }
});
