import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  SOURCE_LABEL,
} from "./harness.mjs";
import { runT03 } from "./t03-harness.mjs";
import { assertSilentRun, assertWorkflowParity } from "./t09-helpers.mjs";

const QUESTION = "WAIT_CONFIRMATION?";
const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

const MODEL_BEFORE = "export function parse(input: string): number {\n  return decode(input);\n}\n";
const RUST_BEFORE = "pub fn decode(input: &str) -> Result<u32, Error> {\n    Ok(input.parse()?)\n}\n";
const PANEL_BEFORE = [
  "import React, { useEffect } from 'react';",
  "",
  "export function Panel({ item }) {",
  "  useEffect(() => {",
  "    document.title = item;",
  "  }, [item]);",
  "  return null;",
  "}",
  "",
].join("\n");
const PANEL_ASYNC_BEFORE = [
  "import React, { useEffect } from 'react';",
  "",
  "export function PanelAsync({ id }) {",
  "  useEffect(() => {",
  "    load(id);",
  "  }, [id]);",
  "  return null;",
  "}",
  "",
].join("\n");
const PAGE_SERVER_BEFORE = [
  "import { cookies } from 'next/headers';",
  "",
  "export default async function Orders() {",
  "  return cookies();",
  "}",
  "",
].join("\n");
const PAGE_CLIENT_BEFORE = [
  '"use client";',
  "",
  "export default function Orders() {",
  "  return null;",
  "}",
  "",
].join("\n");

function writeProjectFile(project, path, content) {
  const target = join(project.projectDir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function prepareFiles(project, files) {
  for (const [path, content] of Object.entries(files)) writeProjectFile(project, path, content);
}

function runPair(project, prepare, options) {
  prepare();
  const baseline = runT03(project, { ...options, product: false });
  prepare();
  const loaded = runT03(project, { ...options, product: true });
  return { baseline, loaded };
}

function toolCall(command, args) {
  return { kind: "toolCalls", calls: [{ name: command, args }] };
}

function readCall(path) {
  return toolCall("read", { path });
}

function editCall(path, oldText, newText) {
  return toolCall("edit", { path, edits: [{ oldText, newText }] });
}

function assertHintBlock(edit, path, forbidden) {
  assert.equal(edit.type, "context_edit");
  const blocks = edit.replacement.content;
  assert.ok(blocks.length >= 2);
  assert.equal(blocks[0].type, "text");
  assert.ok(blocks[0].text.startsWith("Successfully replaced 1 block(s) in "));
  const hint = blocks.at(-1).text;
  assert.ok(hint.startsWith(SOURCE_LABEL));
  assert.ok(hint.includes(path), hint);
  assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
  for (const text of forbidden) assert.equal(hint.includes(text), false, `${hint} leaked ${text}`);
  return hint;
}

function turnEnds(run) {
  return run.probeRecords.filter((record) => record.kind === "turn_end");
}

test("E08-E11 real Pi 1.12.0: four new stack violations deliver three hints, the fourth waits silently, and workflow parity holds", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      prepareFiles(project, {
        "package.json": JSON.stringify({ dependencies: { react: "^19.0.0" }, devDependencies: { typescript: "^5.9.0" } }),
        "Cargo.toml": '[package]\nname = "demo"\nversion = "0.1.0"\n',
        "src/model.ts": MODEL_BEFORE,
        "src/lib.rs": RUST_BEFORE,
        "src/Panel.jsx": PANEL_BEFORE,
        "src/PanelAsync.jsx": PANEL_ASYNC_BEFORE,
      });
    const responses = [
      readCall("package.json"),
      readCall("Cargo.toml"),
      readCall("src/model.ts"),
      readCall("src/lib.rs"),
      readCall("src/Panel.jsx"),
      readCall("src/PanelAsync.jsx"),
      editCall("src/model.ts", "  return decode(input);\n", "  // @ts-ignore\n  return decode(input) as any;\n"),
      editCall("src/lib.rs", "Ok(input.parse()?)", "Ok(input.parse().unwrap())"),
      editCall("src/Panel.jsx", "  useEffect(() => {", "  if (!item) return null;\n\n  useEffect(() => {"),
      editCall("src/PanelAsync.jsx", "  useEffect(() => {\n    load(id);\n  }, [id]);", "  useEffect(async () => {\n    await load(id);\n  }, [id]);"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, prepare, { responses });
    assertWorkflowParity(baseline, loaded);
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 11);
    assert.equal(loaded.providerRequests.length, 11);
    assert.equal(finalAssistantText(baseline), QUESTION);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(contextEditEntries(baseline).length, 0);

    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 3);
    assertHintBlock(edits[0], "src/model.ts", ["decode", "unknown", "as any"]);
    assertHintBlock(edits[1], "src/lib.rs", ["input.parse", "unwrap()"]);
    assertHintBlock(edits[2], "src/Panel.jsx", ["document.title", "item"]);
    const ends = turnEnds(loaded);
    assert.equal(edits[0].targetId, ends[6].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, ends[7].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, ends[8].toolResultEntryIds[0]);
    assert.equal(edits.some((edit) => edit.targetId === ends[9].toolResultEntryIds[0]), false);
    assert.equal(ends[9].toolResults[0].toolName, "edit");
    assert.equal(ends[9].toolResults[0].isError, false);
    assert.equal(findHintBlocksInRequest(loaded, 6).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 7).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 8).length, 2);
    assert.equal(findHintBlocksInRequest(loaded, 9).length, 3);
    assert.equal(findHintBlocksInRequest(loaded, 10).length, 3);
    assert.equal(findHintBlocksInRequest(baseline, 10).length, 0);
  } finally {
    project.cleanup();
  }
});

test("E11/E12 real Pi 1.12.0: async effect and client/server boundary hits deliver one hint each with workflow parity", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      prepareFiles(project, {
        "package.json": JSON.stringify({ dependencies: { react: "^19.0.0", next: "^16.0.0" } }),
        "src/PanelAsync.jsx": PANEL_ASYNC_BEFORE,
        "app/orders/page.tsx": PAGE_SERVER_BEFORE,
      });
    const responses = [
      readCall("package.json"),
      readCall("src/PanelAsync.jsx"),
      readCall("app/orders/page.tsx"),
      editCall("src/PanelAsync.jsx", "  useEffect(() => {\n    load(id);\n  }, [id]);", "  useEffect(async () => {\n    await load(id);\n  }, [id]);"),
      editCall("app/orders/page.tsx", "import { cookies } from 'next/headers';", '"use client";\n\nimport { cookies } from \'next/headers\';'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, prepare, { responses });
    assertWorkflowParity(baseline, loaded);
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(baseline.providerRequests.length, 6);
    assert.equal(loaded.providerRequests.length, 6);
    assert.equal(finalAssistantText(loaded), QUESTION);
    const edits = contextEditEntries(loaded);
    assert.equal(edits.length, 2);
    assertHintBlock(edits[0], "src/PanelAsync.jsx", ["load(id)", "await load"]);
    assertHintBlock(edits[1], "app/orders/page.tsx", ["cookies", "next/headers"]);
    const ends = turnEnds(loaded);
    assert.equal(edits[0].targetId, ends[3].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, ends[4].toolResultEntryIds[0]);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 5).length, 2);
    assert.equal(findHintBlocksInRequest(baseline, 5).length, 0);
  } finally {
    project.cleanup();
  }
});

test("E08-E12 real Pi 1.12.0: adjacent counterexamples stay silent across all five rules", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const modelBefore = "export const order = value as any;\nexport const keep = decode(value);\n";
    const libBefore = "#[cfg(test)]\nmod tests {\n    fn check() {}\n}\n";
    const panelBefore = [
      "import React, { useEffect } from 'react';",
      "export function Panel({ item }) {",
      "  useEffect(() => { run(item); }, []);",
      "  return null;",
      "}",
      "",
    ].join("\n");
    const asyncPanelBefore = [
      "import React, { useEffect } from 'react';",
      "export function PanelAsync({ id }) {",
      "  useEffect(() => { load(id); }, [id]);",
      "  return null;",
      "}",
      "",
    ].join("\n");
    const pageBefore = '"use client";\n\nexport default function Orders() {\n  return null;\n}\n';
    const prepare = () =>
      prepareFiles(project, {
        "package.json": JSON.stringify({ dependencies: { react: "^19.0.0", next: "^16.0.0" }, devDependencies: { typescript: "^5.9.0" } }),
        "Cargo.toml": '[package]\nname = "demo"\n',
        "src/model.ts": modelBefore,
        "src/lib.rs": libBefore,
        "src/Panel.jsx": panelBefore,
        "src/PanelAsync.jsx": asyncPanelBefore,
        "app/orders/page.tsx": pageBefore,
      });
    const responses = [
      readCall("package.json"),
      readCall("Cargo.toml"),
      readCall("src/model.ts"),
      readCall("src/lib.rs"),
      readCall("src/Panel.jsx"),
      readCall("src/PanelAsync.jsx"),
      readCall("app/orders/page.tsx"),
      editCall("src/model.ts", "export const order", 'export const sample = "// @ts-ignore as any";\nexport const order'),
      editCall("src/lib.rs", "    fn check() {}", '    fn check() { let _ = "1".parse::<u32>().unwrap(); }'),
      editCall("src/Panel.jsx", "  useEffect(() => { run(item); }, []);", "  if (!item) log(item);\n  useEffect(() => { run(item); }, []);"),
      editCall(
        "src/PanelAsync.jsx",
        "useEffect(() => { load(id); }, [id]);",
        "useEffect(() => { async function inner() { await load(id); } inner(); }, [id]);",
      ),
      editCall("app/orders/page.tsx", '"use client";\n', '"use client";\nimport type { Header } from "next/headers";\n'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPair(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.providerRequests.length, 13);
    const toolResults = loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(toolResults.length, 12);
    for (const result of toolResults.slice(7)) {
      assert.equal(result.toolName, "edit");
      assert.equal(result.isError, false);
    }
  } finally {
    project.cleanup();
  }
});

test("E08-E12 real Pi 1.12.0: missing prior reads or redacted result details invalidate all five hints", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const files = {
      "package.json": JSON.stringify({ dependencies: { react: "^19.0.0", next: "^16.0.0" }, devDependencies: { typescript: "^5.9.0" } }),
      "Cargo.toml": '[package]\nname = "demo"\n',
      "src/model.ts": MODEL_BEFORE,
      "src/lib.rs": RUST_BEFORE,
      "src/Panel.jsx": PANEL_BEFORE,
      "src/PanelAsync.jsx": PANEL_ASYNC_BEFORE,
      "app/orders/page.tsx": PAGE_SERVER_BEFORE,
    };
    const editResponses = [
      editCall("src/model.ts", "  return decode(input);\n", "  // @ts-ignore\n  return decode(input) as any;\n"),
      editCall("src/lib.rs", "Ok(input.parse()?)", "Ok(input.parse().unwrap())"),
      editCall("src/Panel.jsx", "  useEffect(() => {", "  if (!item) return null;\n\n  useEffect(() => {"),
      editCall("src/PanelAsync.jsx", "  useEffect(() => {\n    load(id);\n  }, [id]);", "  useEffect(async () => {\n    await load(id);\n  }, [id]);"),
      editCall("app/orders/page.tsx", "import { cookies } from 'next/headers';", '"use client";\n\nimport { cookies } from \'next/headers\';'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];

    // Missing prior complete reads: edits succeed on disk but there is no visible before-state.
    const missingReads = runPair(
      project,
      () => prepareFiles(project, files),
      { responses: [readCall("package.json"), readCall("Cargo.toml"), ...editResponses] },
    );
    assertSilentRun(missingReads.baseline, missingReads.loaded);
    const missingResults = missingReads.loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(missingResults.length, 7);
    for (const result of missingResults.slice(2)) assert.equal(result.isError, false);

    // Redacted details are rejected before rules run even with complete prior reads.
    const redacted = runPair(
      project,
      () => prepareFiles(project, files),
      {
        responses: [
          readCall("package.json"),
          readCall("Cargo.toml"),
          readCall("src/model.ts"),
          readCall("src/lib.rs"),
          readCall("src/Panel.jsx"),
          readCall("src/PanelAsync.jsx"),
          readCall("app/orders/page.tsx"),
          ...editResponses,
        ],
        interfere: { redactDetails: true },
      },
    );
    assertSilentRun(redacted.baseline, redacted.loaded);
    const redactedResults = redacted.loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(redactedResults.length, 12);
    for (const result of redactedResults.slice(7)) assert.equal(result.details?.redacted, true);
  } finally {
    project.cleanup();
  }
});

test("E08 real Pi 1.12.0: rewritten edit path is rejected without poisoning, and repeated facts stay suppressed", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const before = "export const order = decode(value);\n";
    const decoy = "export const order = decode(value);\n";
    const rewrittenResponses = [
      readCall("package.json"),
      readCall("src/model.ts"),
      readCall("src/decoy.ts"),
      editCall("src/model.ts", "decode(value)", "value as any"),
      editCall("src/model.ts", "decode(value)", "value as any"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const prepare = () =>
      prepareFiles(project, {
        "package.json": JSON.stringify({ devDependencies: { typescript: "^5.9.0" } }),
        "src/model.ts": before,
        "src/decoy.ts": decoy,
      });
    const rewritten = runPair(project, prepare, {
      responses: rewrittenResponses,
      interfere: { rewritePathTool: "edit", rewritePath: "src/decoy.ts", rewriteOnce: true },
    });
    assertWorkflowParity(rewritten.baseline, rewritten.loaded);
    assert.equal(contextEditEntries(rewritten.baseline).length, 0);
    const rewrittenEdits = contextEditEntries(rewritten.loaded);
    assert.equal(rewrittenEdits.length, 1);
    assertHintBlock(rewrittenEdits[0], "src/model.ts", ["decode", "value as any"]);
    const rewrittenEnds = turnEnds(rewritten.loaded);
    assert.equal(rewrittenEdits[0].targetId, rewrittenEnds[4].toolResultEntryIds[0]);
    const editResults = rewritten.loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(editResults[3].toolName, "edit");
    assert.equal(editResults[3].input.path, "src/decoy.ts");
    assert.equal(editResults[4].toolName, "edit");
    assert.equal(editResults[4].input.path, "src/model.ts");

    const duplicateResponses = [
      readCall("package.json"),
      readCall("src/model.ts"),
      editCall("src/model.ts", "decode(value)", "value as any"),
      readCall("src/model.ts"),
      editCall("src/model.ts", "value as any", "decode(value)"),
      readCall("src/model.ts"),
      editCall("src/model.ts", "decode(value)", "value as any"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const duplicate = runPair(project, () => prepareFiles(project, {
      "package.json": JSON.stringify({ devDependencies: { typescript: "^5.9.0" } }),
      "src/model.ts": before,
    }), { responses: duplicateResponses });
    assertWorkflowParity(duplicate.baseline, duplicate.loaded);
    const duplicateEdits = contextEditEntries(duplicate.loaded);
    assert.equal(duplicateEdits.length, 1);
    assertHintBlock(duplicateEdits[0], "src/model.ts", ["decode", "value as any"]);
    assert.equal(duplicateEdits[0].targetId, turnEnds(duplicate.loaded)[2].toolResultEntryIds[0]);
    assert.equal(findHintBlocksInRequest(duplicate.loaded, 7).length, 1);
  } finally {
    project.cleanup();
  }
});
