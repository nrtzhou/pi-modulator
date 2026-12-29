import assert from "node:assert/strict";
import test from "node:test";
import { isCargoLockDriftOutput, parseLockedCargoCommand } from "../src/cargo-diagnostic.ts";
import { isGoModuleDriftOutput, parseGoDiagnosticCommand } from "../src/go-diagnostic.ts";
import {
  extractMixMissingTestPath,
  isMixLockMismatchOutput,
  parseMixCommand,
  parseMixTestSinglePath,
} from "../src/mix-diagnostic.ts";

test("go-module-drift accepts only direct go build, test, vet or list commands", () => {
  for (const command of [
    "go build ./...",
    "go test ./...",
    "go vet ./...",
    "go list ./...",
    "go test -run TestInvoice ./pkg",
    "/usr/local/go/bin/go test ./...",
  ]) {
    assert.notEqual(parseGoDiagnosticCommand(command), null, command);
  }
  for (const command of [
    "go version",
    "go run .",
    "go mod tidy",
    "go help test",
    "go test --help",
    "go test ./... | cat",
    "set -o pipefail; go test ./... | cat",
    "go test ./... && echo done",
    "go test $PKG",
    "go test ./...; true",
    "echo go test ./...",
    "go test ./...\n",
    "",
  ]) {
    assert.equal(parseGoDiagnosticCommand(command), null, command);
  }
});

test("go-module-drift output requires the exact go.mod update diagnostic", () => {
  assert.equal(isGoModuleDriftOutput("go: updates to go.mod needed; to update it:\n\tgo mod tidy\n"), true);
  assert.equal(isGoModuleDriftOutput("\x1b[31mgo: updates to go.mod needed; to update it:\x1b[0m\n\tgo mod tidy"), true);
  assert.equal(isGoModuleDriftOutput("go: updates to go.mod needed, disabled by -mod=vendor\n"), true);
  assert.equal(isGoModuleDriftOutput("# example.com/app\n./main.go:3:1: syntax error: unexpected EOF\n"), false);
  assert.equal(isGoModuleDriftOutput("go: updates to go.sum needed\n"), false);
  assert.equal(isGoModuleDriftOutput("prefix go: updates to go.mod needed\n"), false);
  assert.equal(isGoModuleDriftOutput(""), false);
});

const CARGO_DRIFT = "error: cannot update the lock file /work/Cargo.lock because --locked was passed to prevent this";

test("rust-lock-drift accepts only Cargo's own --locked on the Cargo side of the delimiter", () => {
  for (const command of [
    "cargo test --workspace --locked",
    "cargo +stable clippy --locked -- -D warnings",
    "cargo --locked check",
    "cargo build --locked",
    "cargo check --locked",
    "cargo test --locked -- --locked",
    "CARGO_NET_OFFLINE=true cargo check --locked",
    "/usr/bin/cargo test --locked",
  ]) {
    assert.notEqual(parseLockedCargoCommand(command), null, command);
  }
  for (const command of [
    "cargo test -- --locked",
    "cargo test --frozen",
    "cargo test --locked=false",
    "cargo run --locked",
    "cargo +stable test",
    "cargo --locked",
    "cargo --locked --workspace check",
    "cargo test --locked | cat",
    "cargo test --locked && echo done",
    "cargo test --locked --help",
    "echo cargo test --locked",
    "cargo test $LOCKED",
    "cargo test --locked\n",
    "",
  ]) {
    assert.equal(parseLockedCargoCommand(command), null, command);
  }
});

test("rust-lock-drift output excludes missing locks, parse failures and flag mismatch", () => {
  assert.equal(isCargoLockDriftOutput(CARGO_DRIFT), true);
  assert.equal(
    isCargoLockDriftOutput("error: the lock file C:\\repo space\\Cargo.lock needs to be updated but --locked was passed to prevent this"),
    true,
  );
  assert.equal(isCargoLockDriftOutput("error: the lock file Cargo.lock needs to be updated but --locked was passed to prevent this"), true);
  assert.equal(isCargoLockDriftOutput(`\x1b[31merror:\x1b[0m${CARGO_DRIFT.slice(6)}\r\n`), true);
  for (const output of [
    CARGO_DRIFT.replace("update", "create"),
    CARGO_DRIFT.replace("Cargo.lock", "OtherCargo.lock"),
    CARGO_DRIFT.replace("--locked", "--frozen"),
    "error: failed to parse lock file /work/Cargo.lock",
    `${CARGO_DRIFT} because reasons`,
    "",
  ]) {
    assert.equal(isCargoLockDriftOutput(output), false, output);
  }
});

const MIX_MISMATCH =
  "Unchecked dependencies for environment test:\n* jason (Hex package)\n" +
  '  lock mismatch: the dependency is out of date. To fetch locked version run "mix deps.get"\n';

test("mix command parser accepts direct mix or mix.bat invocations with env prefixes", () => {
  for (const command of [
    "mix test",
    "mix compile --warnings-as-errors",
    "MIX_ENV=test mix test",
    "MIX_ENV=test mix.bat compile --warnings-as-errors",
    "mix test apps/shop/test/export_test.exs",
  ]) {
    assert.notEqual(parseMixCommand(command), null, command);
  }
  for (const command of [
    "mix test --help",
    "mix test | cat",
    "mix test && echo done",
    "mix test $FILE",
    "echo mix test",
    "mix test\n",
    "",
  ]) {
    assert.equal(parseMixCommand(command), null, command);
  }
});

test("elixir-lock-mismatch requires a dependency entry immediately followed by lock mismatch in the report", () => {
  assert.equal(isMixLockMismatchOutput(MIX_MISMATCH), true);
  assert.equal(isMixLockMismatchOutput(MIX_MISMATCH.replaceAll("\n", "\r\n")), true);
  assert.equal(
    isMixLockMismatchOutput(
      "Unchecked dependencies for environment dev:\n* other (Hex package)\n  the dependency is not available\n* jason (Hex package)\n  lock mismatch: the dependency is out of date.\n",
    ),
    true,
  );
  for (const output of [
    "Unchecked dependencies for environment test:\n* jason (Hex package)\n  the dependency is not available\n",
    MIX_MISMATCH.replace("lock mismatch:", "lock outdated:"),
    MIX_MISMATCH.slice(MIX_MISMATCH.indexOf("*")),
    MIX_MISMATCH.replace("* jason", "Build log archived.\n* jason"),
    "Unchecked dependencies for environment test:\n* jason\n  lock mismatch: the dependency is out of date.\n",
    "Unchecked dependencies for environment test:\n* jason (Hex package)\n  the dependency is not available\n  lock mismatch: the dependency is out of date.\n",
    "",
  ]) {
    assert.equal(isMixLockMismatchOutput(output), false, output);
  }
});

test("elixir-test-path accepts one literal mix test path and matches the reported missing path exactly", () => {
  const path = "apps/shop/test/export_test.exs";
  const missing = `Paths given to "mix test" did not match any directory/file: ${path}`;
  assert.notEqual(parseMixTestSinglePath(`mix test ${path}`), null);
  assert.notEqual(parseMixTestSinglePath("mix test ./test/export_test.exs:38"), null);
  assert.equal(parseMixTestSinglePath(`mix test --only ${path}`), null);
  assert.equal(parseMixTestSinglePath(`mix test ${path} test/other_test.exs`), null);
  assert.equal(parseMixTestSinglePath("mix test"), null);
  assert.equal(parseMixTestSinglePath(`mix compile ${path}`), null);
  assert.equal(parseMixTestSinglePath("mix test --help"), null);
  assert.equal(extractMixMissingTestPath(missing), path);
  assert.equal(extractMixMissingTestPath(`** (Mix) ${missing}`), path);
  assert.equal(extractMixMissingTestPath(missing.replace(path, "./test/export_test.exs:38")), "./test/export_test.exs:38");
  assert.equal(extractMixMissingTestPath(missing.replace(path, "../test/export_test.exs")), null);
  assert.equal(extractMixMissingTestPath("There are no tests to run"), null);
});
