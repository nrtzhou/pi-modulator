import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { editTurn, ruleIds } from "./e08-e12-helpers.mjs";

const CARGO = { path: "Cargo.toml", text: '[package]\nname = "demo"\nversion = "0.1.0"\n' };
const RESULT_FN = 'fn decode(input: &str) -> Result<u32, Error> {\n    Ok(input.parse()?)\n}\n';

function rustEdit({ path = "src/lib.rs", before, after, reads = [CARGO], ...overrides }) {
  return editTurn({ path, before, after, reads, ...overrides });
}

test("E09 rust-error: new unwrap, expect and panic in a production Result function hit with a bounded hint", () => {
  const cases = [
    [RESULT_FN, RESULT_FN.replace("input.parse()?", "input.parse().unwrap()")],
    [RESULT_FN, RESULT_FN.replace("input.parse()?", 'input.parse().expect("bad input")')],
    [RESULT_FN, RESULT_FN.replace("Ok(input.parse()?)", 'panic!("invalid")')],
    [
      "fn decode(input: &str) -> std::result::Result<u32, Error> {\n    todo!()\n}\n",
      'fn decode(input: &str) -> std::result::Result<u32, Error> {\n    panic!("invalid")\n}\n',
    ],
    [
      'fn check() -> Result<(), Error> {\n    Ok(())\n}\nfn parse() -> Result<u32, Error> {\n    Ok(1)\n}\n',
      'fn check() -> Result<(), Error> {\n    Ok(())\n}\nfn parse() -> Result<u32, Error> {\n    Ok(input.parse().unwrap())\n}\n',
    ],
    [
      "#[cfg(test)] mod tests;\n" + RESULT_FN,
      "#[cfg(test)] mod tests;\n" + RESULT_FN.replace("input.parse()?", "input.parse().unwrap()"),
    ],
    [
      "#[cfg(test)] mod tests { fn check() {} }\n" + RESULT_FN,
      "#[cfg(test)] mod tests { fn check() {} }\n" + RESULT_FN.replace("input.parse()?", "input.parse().unwrap()"),
    ],
  ];
  for (const [before, after] of cases) {
    const [candidate, ...rest] = evaluateRules(rustEdit({ before, after }));
    assert.ok(candidate, `expected E09 hit for ${after}`);
    assert.equal(rest.length, 0);
    assert.equal(candidate.ruleId, "E09");
    assert.equal(candidate.upstreamId, "rust-error");
    assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
    assert.match(candidate.hint, /src\/lib\.rs/);
    assert.ok(!candidate.hint.includes("input.parse"));
    assert.ok(!candidate.hint.includes("bad input"));
    assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
  }
});

test("E09 rust-error: test functions and modules, comments, strings, raw strings and non-Result or unknown return types stay silent", () => {
  const panic = 'fn decode() -> Result<u32, Error> { panic!("x") }\n';
  const lines = [
    "#[test]\n" + panic,
    "#[tokio::test]\n" + panic,
    "#[cfg(test)]\nmod tests {\n" + panic + "}\n",
    "#[cfg(test)]\nmod tests {\n    fn check() { let _ = input.parse().unwrap(); }\n}\n",
    'fn parse(input: &str) -> u32 {\n    input.parse().unwrap()\n}\n',
    'fn parse(input: &str) -> Result {\n    input.parse().unwrap()\n}\n',
    'fn parse(input: &str) -> impl Result<u32, Error> {\n    input.parse().unwrap()\n}\n',
    'fn parse(input: &str) -> Result<u32, Error> {\n    // input.parse().unwrap()\n    Ok(1)\n}\n',
    'fn parse(input: &str) -> Result<u32, Error> {\n    /* a /* b */ input.parse().unwrap() */\n    Ok(1)\n}\n',
    'fn parse(input: &str) -> Result<u32, Error> {\n    let sample = "input.parse().unwrap()";\n    Ok(1)\n}\n',
    'fn parse(input: &str) -> Result<u32, Error> {\n    let sample = r#"input.parse().unwrap() "quoted""#;\n    Ok(1)\n}\n',
    'fn parse(input: &str) -> Result<u32, Error> {\n    Ok(input.parse().unwrap_or(0))\n}\n',
    'fn parse(input: &str) -> Result<u32, Error> {\n    Ok(input.parse().unwrap_or_default())\n}\n',
  ];
  const emptyBefore = "// empty\n";
  for (const after of lines) {
    assert.deepEqual(ruleIds(evaluateRules(rustEdit({ before: emptyBefore, after }))), [], after);
  }

  // Replacing one panic site with another does not count as an increase.
  const withUnwrap = RESULT_FN.replace("input.parse()?", "input.parse().unwrap()");
  const withExpect = RESULT_FN.replace("input.parse()?", 'input.parse().expect("bad")');
  assert.deepEqual(ruleIds(evaluateRules(rustEdit({ before: withUnwrap, after: withExpect }))), []);
  assert.deepEqual(ruleIds(evaluateRules(rustEdit({ before: withUnwrap, after: RESULT_FN }))), []);

  // A new panic site in a non-Result function does not increase the Result count.
  const twoFunctions = 'fn other() -> u32 { 1 }\n' + withUnwrap;
  const twoFunctionsAfter = 'fn other() -> u32 { panic!("no") }\n' + withUnwrap;
  assert.deepEqual(ruleIds(evaluateRules(rustEdit({ before: twoFunctions, after: twoFunctionsAfter }))), []);
});

test("E09 rust-error: Cargo package ownership, src scope and production paths are required", () => {
  const before = RESULT_FN;
  const after = RESULT_FN.replace("input.parse()?", "input.parse().unwrap()");
  const silentProjects = [
    [],
    [{ path: "Cargo.toml", text: "[workspace]\nmembers = []\n" }],
    [{ path: "Cargo.toml", text: "[package]\nname = \"demo\"\n\n[2 more lines in file. Use offset=2 to continue.]\n" }],
    [{ path: "README.md", text: "[package]\n" }],
  ];
  for (const reads of silentProjects) {
    assert.deepEqual(ruleIds(evaluateRules(rustEdit({ before, after, reads }))), [], JSON.stringify(reads));
  }
  for (const path of ["tests/lib.rs", "build.rs", "lib.rs", "src/lib.txt", "node_modules/a/src/lib.rs", "src/.hidden/lib.rs"]) {
    assert.deepEqual(ruleIds(evaluateRules(rustEdit({ path, before, after, reads: [CARGO, { path, text: before }] }))), [], path);
  }

  const nestedCargo = { path: "crates/a/Cargo.toml", text: '[package]\nname = "a"\n' };
  const nestedPath = "crates/a/src/lib.rs";
  assert.deepEqual(
    ruleIds(evaluateRules(rustEdit({ path: nestedPath, before, after, reads: [CARGO, nestedCargo, { path: nestedPath, text: before }] }))),
    ["E09"],
  );
});

test("E09 rust-error: missing, failed, stale or tampered evidence stays silent", () => {
  const before = RESULT_FN;
  const after = RESULT_FN.replace("input.parse()?", "input.parse().unwrap()");
  const valid = rustEdit({ before, after });
  const silent = [
    { ...valid, isError: true },
    { ...valid, toolName: "write" },
    { ...valid, details: undefined },
    { ...valid, details: { ...valid.details, patch: valid.details.patch.replace("+    Ok(input.parse().unwrap())", "+    Ok(input.parse().expect(\"x\"))") } },
    { ...valid, contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in src/other.rs." }] },
    rustEdit({ before, after, reads: [CARGO, { path: "src/lib.rs", text: "fn other() {}\n" }] }),
    rustEdit({ before, after, reads: [CARGO, { path: "src/lib.rs", text: before + "\n[1 more lines in file. Use offset=2 to continue.]\n" }] }),
  ];
  silent.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `silent case ${index}`);
  });
});

test("E09 rust-error: long safe paths exceeding the 256-byte hint limit stay silent", () => {
  const path = `src/${"a".repeat(90)}.rs`;
  const after = RESULT_FN.replace("input.parse()?", "input.parse().unwrap()");
  const result = evaluateRules(rustEdit({ path, before: RESULT_FN, after }));
  assert.deepEqual(ruleIds(result.length === 0 ? [] : [result]), []);
});
