import assert from "node:assert/strict";
import test from "node:test";
import { classifyBashVerification, classifyVerificationCommand } from "../src/verification-failure.ts";
import { PYTEST_FAIL_OUTPUT, PYTEST_PASS_OUTPUT } from "./t14-helpers.mjs";
import {
  PYTEST_OTHER_FAIL_OUTPUT,
  PYTEST_SAME_NAME_OTHER_PACKAGE,
  nodeFailOutput,
  nodePassOutput,
} from "./t14-unit-fixtures.mjs";

test("T14 verification parser: node and pytest failures keep stable failure features and separate scopes", () => {
  const nodeA = classifyBashVerification({
    command: "node --test tests/a.test.mjs",
    isError: true,
    exitCode: 1,
    output: nodeFailOutput("same name", "tests/a.test.mjs", 3, "1.501"),
  });
  assert.equal(nodeA?.kind, "failed");
  assert.equal(nodeA.command.format, "node-test");
  const nodeARepeat = classifyBashVerification({
    command: "node --test tests/a.test.mjs",
    isError: true,
    exitCode: 1,
    output: nodeFailOutput("same name", "tests/a.test.mjs", 9, "9.999"),
  });
  assert.equal(nodeARepeat?.kind, "failed");
  assert.equal(nodeARepeat.failureKey, nodeA.failureKey, "line number and duration drift keep the same failure feature");
  const nodeOtherName = classifyBashVerification({
    command: "node --test tests/a.test.mjs",
    isError: true,
    exitCode: 1,
    output: nodeFailOutput("other name", "tests/a.test.mjs", 3),
  });
  assert.equal(nodeOtherName?.kind, "failed");
  assert.notEqual(nodeOtherName.failureKey, nodeA.failureKey);
  const nodeOtherPackage = classifyBashVerification({
    command: "node --test tests/pkg_b/a.test.mjs",
    isError: true,
    exitCode: 1,
    output: nodeFailOutput("same name", "tests/pkg_b/a.test.mjs", 3),
  });
  assert.equal(nodeOtherPackage?.kind, "failed");
  assert.notEqual(nodeOtherPackage.failureKey, nodeA.failureKey, "same test name in another package stays distinct");
  const nodePass = classifyBashVerification({ command: "node --test tests/a.test.mjs", isError: false, exitCode: 0, output: nodePassOutput("ok") });
  assert.equal(nodePass?.kind, "passed");
  const nodeZeroTests = classifyBashVerification({
    command: "node --test tests/empty.test.mjs",
    isError: false,
    exitCode: 0,
    output: "ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 1.2\n",
  });
  assert.equal(nodeZeroTests?.kind, "unrecognized");
  const nodeMissingDetails = classifyBashVerification({
    command: "node --test tests/a.test.mjs",
    isError: true,
    exitCode: 1,
    output: nodeFailOutput("same name", "tests/a.test.mjs", 3).split("✖ failing tests:")[0],
  });
  assert.equal(nodeMissingDetails?.kind, "unrecognized");
  const nodeMixedStray = classifyBashVerification({
    command: "node --test tests/a.test.mjs",
    isError: true,
    exitCode: 1,
    output: nodeFailOutput("same name", "tests/a.test.mjs", 3).replace("      at TestContext", "stray line\n      at TestContext"),
  });
  assert.equal(nodeMixedStray?.kind, "unrecognized");

  const pytestA = classifyBashVerification({ command: "pytest tests", isError: true, exitCode: 1, output: PYTEST_FAIL_OUTPUT });
  assert.equal(pytestA?.kind, "failed");
  assert.equal(pytestA.command.format, "pytest");
  const pytestRepeat = classifyBashVerification({
    command: "pytest tests",
    isError: true,
    exitCode: 1,
    output: PYTEST_FAIL_OUTPUT.replace("assert 3 == 4", "assert 5 == 9").replace("0.01s", "0.22s"),
  });
  assert.equal(pytestRepeat?.kind, "failed");
  assert.equal(pytestRepeat.failureKey, pytestA.failureKey, "assertion text and timing drift keep the same failure feature");
  const pytestOtherPackage = classifyBashVerification({
    command: "pytest tests",
    isError: true,
    exitCode: 1,
    output: PYTEST_SAME_NAME_OTHER_PACKAGE,
  });
  assert.equal(pytestOtherPackage?.kind, "failed");
  assert.notEqual(pytestOtherPackage.failureKey, pytestA.failureKey, "same test name in another path differs");
  const pytestOtherScope = classifyBashVerification({
    command: "pytest tests -k test_sum",
    isError: true,
    exitCode: 1,
    output: PYTEST_FAIL_OUTPUT,
  });
  assert.equal(pytestOtherScope?.kind, "failed");
  assert.notEqual(pytestOtherScope.failureKey, pytestA.failureKey, "command scope is part of the failure feature");
  const pytestPass = classifyBashVerification({ command: "pytest tests", isError: false, exitCode: 0, output: PYTEST_PASS_OUTPUT });
  assert.equal(pytestPass?.kind, "passed");
  const pytestZero = classifyBashVerification({
    command: "pytest tests",
    isError: false,
    exitCode: 0,
    output: "no tests ran in 0.01s\n",
  });
  assert.equal(pytestZero?.kind, "unrecognized");
  const pytestWrongExit = classifyBashVerification({ command: "pytest tests", isError: true, exitCode: 4, output: PYTEST_FAIL_OUTPUT });
  assert.equal(pytestWrongExit?.kind, "unrecognized");
  const pytestNoShortSummary = classifyBashVerification({
    command: "pytest tests",
    isError: true,
    exitCode: 1,
    output: "===== 1 failed in 0.01s =====\n",
  });
  assert.equal(pytestNoShortSummary?.kind, "unrecognized");
  const pytestErrorCollection = classifyBashVerification({
    command: "pytest tests",
    isError: true,
    exitCode: 1,
    output: "===== short test summary info =====\nERROR tests/test_calc.py\n===== 1 error in 0.01s =====\n",
  });
  assert.equal(pytestErrorCollection?.kind, "unrecognized");
  assert.equal(classifyVerificationCommand("pytest tests && true"), null);
  assert.equal(classifyVerificationCommand("pytest tests | cat"), null);
  assert.equal(classifyVerificationCommand("pytest --help"), null);
  assert.equal(classifyVerificationCommand("pytest $SELECTOR"), null);
  assert.equal(classifyVerificationCommand("echo pytest"), null);
  assert.equal(classifyVerificationCommand("node --test tests/a.test.mjs --test-reporter=spec"), null);
});
