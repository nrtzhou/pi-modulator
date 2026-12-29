import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { T27_CASES } from "./t27-cases.mjs";
import { assertSourceLabeledHint, createProductSession } from "./t27-harness.mjs";
import { repoRoot } from "./harness.mjs";

const ACTUAL_PATH = join(repoRoot, "tests", "fixtures", "t27-acceptance-actual.json");
const RULES_DOC = join(repoRoot, "docs", "rules.md");
const ACCEPTANCE_DOC = join(repoRoot, "docs", "acceptance.md");

function runSubcase(subcase) {
  const session = createProductSession(subcase.sessionOptions ?? {});
  session.userMessage("audit");
  const results = session.runTurns(subcase.turns);
  return { session, results };
}

function selectedDocRows() {
  const text = readFileSync(RULES_DOC, "utf8");
  return [...text.matchAll(/^\| ([FRESX]) \| ([a-z0-9-]+) \| `([a-z0-9-]+)` \|/gm)]
    .filter((match) => "FRE".includes(match[1]))
    .map((match) => ({ group: match[1], source: match[2], upstreamId: match[3] }));
}

function buildActual() {
  const rules = {};
  for (const rule of T27_CASES) {
    const hit = runSubcase(rule.hit);
    const lastHit = hit.results[hit.results.length - 1];
    const silent = runSubcase(rule.silent);
    const invalid = runSubcase(rule.invalid);
    rules[rule.id] = {
      upstreamId: rule.upstreamId,
      hit: {
        delivered: hit.results.some((result) => result.delivered),
        finalDelivered: lastHit.delivered,
        hint: lastHit.delivered ? lastHit.hint : "",
        targetEntryId: lastHit.delivered ? lastHit.draft.targetId : null,
      },
      silent: { delivered: silent.results.some((result) => result.delivered) },
      invalid: { delivered: invalid.results.some((result) => result.delivered) },
    };
  }
  return {
    generatedBy: "tests/t27-acceptance.test.mjs",
    productEntry: "extensions/pi-modulator.ts",
    piBaseline: "1.12.0",
    ruleCount: T27_CASES.length,
    rules,
  };
}

test("T27 acceptance matrix: 79 unique IDs with hit, adjacent-silent and evidence-invalid assertions through the product entry", (t) => {
  let assertions = 0;
  const check = (condition, message) => {
    assertions += 1;
    assert.ok(condition, message);
  };
  const equal = (left, right, message) => {
    assertions += 1;
    assert.deepEqual(left, right, message);
  };

  // Registry verification against docs/rules.md.
  const docRows = selectedDocRows();
  const docIds = docRows.map((row) => row.upstreamId);
  check(docIds.length === 79, `docs/rules.md must select 79 IDs, got ${docIds.length}`);
  check(new Set(docIds).size === 79, "docs/rules.md selected IDs must be unique");
  equal(
    ["F", "R", "E"].map((group) => docRows.filter((row) => row.group === group).length),
    [24, 9, 46],
    "docs/rules.md selected group counts must be 24 F + 9 R + 46 E",
  );

  const caseIds = T27_CASES.map((rule) => rule.id);
  const caseUpstream = T27_CASES.map((rule) => rule.upstreamId);
  check(T27_CASES.length === 79, `acceptance matrix must contain 79 rules, got ${T27_CASES.length}`);
  check(new Set(caseIds).size === 79, "acceptance rule IDs must be unique");
  check(new Set(caseUpstream).size === 79, "acceptance upstream IDs must be unique");
  equal(caseUpstream.slice().sort(), docIds.slice().sort(), "acceptance upstream IDs must match docs/rules.md selected IDs");
  equal(
    ["F", "R", "E"].map((group) => T27_CASES.filter((rule) => rule.group === group).length),
    [24, 9, 46],
    "acceptance matrix group counts must be 24 F + 9 R + 46 E",
  );
  for (const rule of T27_CASES) {
    check(typeof rule.ticket === "string" && rule.ticket.length > 0, `${rule.id}: source ticket required`);
    check(typeof rule.module === "string" && existsSync(join(repoRoot, rule.module)), `${rule.id}: rule module ${rule.module} must exist`);
    check(typeof rule.hit.input === "string" && rule.hit.input.length > 0, `${rule.id}: hit input description required`);
    check(typeof rule.silent.input === "string" && rule.silent.input.length > 0, `${rule.id}: silent input description required`);
    check(typeof rule.invalid.input === "string" && rule.invalid.input.length > 0, `${rule.id}: invalid input description required`);
    const row = docRows.find((item) => item.upstreamId === rule.upstreamId);
    check(row?.group === rule.group, `${rule.id}: group must match docs/rules.md`);
  }

  // Execute every rule's three cases through the same product entry.
  for (const rule of T27_CASES) {
    const hit = runSubcase(rule.hit);
    const lastHit = hit.results[hit.results.length - 1];
    check(lastHit.delivered, `${rule.id} hit: expected a delivered context_edit, got none (${rule.hit.input})`);
    check(hit.session.deliveredEntries().length >= 1, `${rule.id} hit: expected at least one context_edit`);
    check(hit.results.every((result) => result.entries.length <= 1), `${rule.id} hit: at most one context_edit per turn`);
    const draft = lastHit.draft;
    check(draft?.type === "context_edit", `${rule.id} hit: draft must be a context_edit`);
    check(draft?.targetId === lastHit.targetEntryId, `${rule.id} hit: targetId must point at the verified tool result`);
    const originalBlocks = lastHit.contentBlocks;
    equal(draft.replacement.content.slice(0, originalBlocks.length), originalBlocks, `${rule.id} hit: original result blocks must be preserved`);
    check(draft.replacement.content.length === originalBlocks.length + 1, `${rule.id} hit: exactly one hint block must be appended`);
    const appended = draft.replacement.content[originalBlocks.length];
    check(appended?.type === "text" && typeof appended.text === "string", `${rule.id} hit: appended block must be text`);
    assertSourceLabeledHint(appended.text);
    assertions += 2; // source label + <=256 bytes verified by assertSourceLabeledHint
    for (const expected of rule.hit.hintIncludes ?? []) {
      check(appended.text.includes(expected), `${rule.id} hit: hint must include ${JSON.stringify(expected)}, got ${appended.text}`);
    }
    check(!appended.text.includes("SENTINEL"), `${rule.id} hit: hint must not leak sentinels`);
    if (rule.hit.mergedInto) {
      check(draft.replacement.content.length === originalBlocks.length + 1, `${rule.id} hit: enhancement must merge into one hint`);
    }

    const silent = runSubcase(rule.silent);
    check(!silent.results.some((result) => result.delivered), `${rule.id} adjacent silent: expected no delivery (${rule.silent.input})`);
    check(silent.session.deliveredEntries().length === 0, `${rule.id} adjacent silent: no context_edit entries expected`);

    const invalid = runSubcase(rule.invalid);
    check(!invalid.results.some((result) => result.delivered), `${rule.id} invalid evidence: expected no delivery (${rule.invalid.input})`);
    check(invalid.session.deliveredEntries().length === 0, `${rule.id} invalid evidence: no context_edit entries expected`);
  }

  check(assertions >= 237, `expected at least 237 behavior assertions, counted ${assertions}`);

  // Measured actual results are checked into the repo for review.
  const actual = buildActual();
  if (process.env.T27_UPDATE_ACTUAL === "1") {
    writeFileSync(ACTUAL_PATH, `${JSON.stringify(actual, null, 2)}\n`);
  }
  assert.ok(existsSync(ACTUAL_PATH), "tests/fixtures/t27-acceptance-actual.json must exist");
  const recorded = JSON.parse(readFileSync(ACTUAL_PATH, "utf8"));
  equal(actual, recorded, "measured actual results must match tests/fixtures/t27-acceptance-actual.json");

  // Reviewable checklist document must list every rule with the required columns.
  assert.ok(existsSync(ACCEPTANCE_DOC), "docs/acceptance.md must exist");
  const acceptanceText = readFileSync(ACCEPTANCE_DOC, "utf8");
  const tableRows = [...acceptanceText.matchAll(/^\| ([FRE]\d{2}) \| `([a-z0-9-]+)` \|/gm)];
  check(tableRows.length === 79, `docs/acceptance.md must list 79 rule rows, got ${tableRows.length}`);
  for (const rule of T27_CASES) {
    const row = tableRows.find((match) => match[1] === rule.id);
    check(row?.[2] === rule.upstreamId, `docs/acceptance.md row ${rule.id} must reference ${rule.upstreamId}`);
  }
  for (const heading of ["输入", "预期", "实测", "合并去向", "工程结论"]) {
    check(acceptanceText.includes(heading), `docs/acceptance.md must document column ${heading}`);
  }
  check(acceptanceText.includes("通过"), "docs/acceptance.md must record engineering conclusion");

  t.diagnostic(`T27 assertions=${assertions} rules=${T27_CASES.length} actualRules=${Object.keys(recorded.rules).length}`);
});

test("T27 actual results record: every rule's hit delivered and silent/invalid did not", () => {
  const actual = JSON.parse(readFileSync(ACTUAL_PATH, "utf8"));
  assert.equal(actual.ruleCount, 79);
  assert.equal(Object.keys(actual.rules).length, 79);
  for (const [id, entry] of Object.entries(actual.rules)) {
    assert.equal(entry.hit.delivered, true, `${id} hit must have delivered`);
    assert.equal(entry.hit.finalDelivered, true, `${id} hit must deliver on the final turn`);
    assert.ok(entry.hit.hint.startsWith(SOURCE_LABEL), `${id} hint must start with source label`);
    assert.ok(Buffer.byteLength(entry.hit.hint, "utf8") <= 256, `${id} hint must fit 256 bytes`);
    assert.equal(entry.silent.delivered, false, `${id} silent must not deliver`);
    assert.equal(entry.invalid.delivered, false, `${id} invalid must not deliver`);
  }
});
