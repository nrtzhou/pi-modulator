import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { findPythonToolArgs, isToolExecutable } from "../src/direct-command.ts";
import { parsePnpmInvocation } from "../src/pnpm-command.ts";
import { parseStackCommand } from "../src/stack-command.ts";
import { F04_HINT } from "../src/rules/mypy-untyped-import.ts";
import { F05_HINT } from "../src/rules/ruff-package-export.ts";
import { F06_HINT } from "../src/rules/uv-lock-stale.ts";
import { F07_HINT } from "../src/rules/pnpm-workspace-root.ts";
import { F08_HINT } from "../src/rules/pnpm-frozen-install.ts";
import { T05_HINTS } from "./t05-helpers.mjs";

test("T05 hints start with the shared source label, fit 256 UTF-8 bytes and match expected fixed templates", () => {
  const hints = [
    ["F04", F04_HINT, T05_HINTS.F04],
    ["F05", F05_HINT, T05_HINTS.F05],
    ["F06", F06_HINT, T05_HINTS.F06],
    ["F07", F07_HINT, T05_HINTS.F07],
    ["F08", F08_HINT, T05_HINTS.F08],
  ];
  for (const [id, hint, expected] of hints) {
    assert.equal(hint, expected, id);
    assert.equal(hint.startsWith(SOURCE_LABEL), true, id);
    assert.ok(Buffer.byteLength(hint, "utf8") <= 256, `${id} hint bytes`);
  }
});

test("direct command parser accepts literal Python tool invocations and rejects shell constructs", () => {
  for (const command of [
    "mypy src",
    "python3 -m mypy src",
    "uv run mypy src",
    "uv run -- mypy src",
    "poetry run mypy src",
  ]) {
    const tokens = parseStackCommand(command);
    assert.notEqual(tokens, null, command);
    assert.notEqual(findPythonToolArgs(tokens, "mypy"), null, command);
  }
  for (const command of ["ruff check pkg", "python3 -u -m ruff check pkg", "uv run ruff check pkg"]) {
    const tokens = parseStackCommand(command);
    assert.notEqual(tokens, null, command);
    assert.notEqual(findPythonToolArgs(tokens, "ruff"), null, command);
  }
  assert.deepEqual(parseStackCommand("UV_OFFLINE=1 uv lock --check"), ["uv", "lock", "--check"]);
  for (const command of [
    "mypy src | cat",
    "mypy src && echo done",
    "mypy src; true",
    "mypy src > out.txt",
    "mypy $TARGET",
    "mypy src*",
    "mypy src # comment",
    "mypy --help",
    "mypy -h",
    "mypy --version",
    "python3 -m pytest src",
  ]) {
    const tokens = parseStackCommand(command);
    if (tokens === null) continue;
    if (command.includes("ruff")) assert.equal(findPythonToolArgs(tokens, "ruff"), null, command);
    else assert.equal(findPythonToolArgs(tokens, "mypy"), null, command);
  }
  assert.equal(isToolExecutable("venv/bin/mypy", "mypy"), true);
  assert.equal(isToolExecutable("./mypy", "mypy"), false);
  assert.equal(isToolExecutable("/usr/bin/mypy", "mypy"), false);
});

test("pnpm invocation parser accepts bounded leading options and rejects unknown or malformed ones", () => {
  assert.deepEqual(parsePnpmInvocation(parseStackCommand("pnpm add yaml")), { action: "add", args: ["yaml"] });
  assert.deepEqual(parsePnpmInvocation(parseStackCommand("pnpm --filter @w/a add yaml")), {
    action: "add",
    args: ["yaml"],
  });
  assert.deepEqual(parsePnpmInvocation(parseStackCommand("pnpm -C pkg install --frozen-lockfile")), {
    action: "install",
    args: ["--frozen-lockfile"],
  });
  assert.deepEqual(parsePnpmInvocation(parseStackCommand("pnpm -r install")), {
    action: "install",
    args: [],
  });
  assert.deepEqual(parsePnpmInvocation(parseStackCommand("pnpm --dir=. install")), {
    action: "install",
    args: [],
  });
  for (const command of [
    "pnpm --unknown add yaml",
    "pnpm --recursive=1 install",
    "pnpm --filter add",
    "pnpm -C --filter x install",
    "npx pnpm add yaml",
    "pnpm",
    "pnpm $CMD add yaml",
  ]) {
    const tokens = parseStackCommand(command);
    assert.equal(tokens === null ? null : parsePnpmInvocation(tokens), null, command);
  }
});
