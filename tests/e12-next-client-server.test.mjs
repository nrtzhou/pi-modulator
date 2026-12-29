import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { editTurn, ruleIds } from "./e08-e12-helpers.mjs";

const NEXT = { path: "package.json", text: JSON.stringify({ dependencies: { next: "^16.0.0" } }) };
const PAGE_BEFORE = [
  "import { cookies } from 'next/headers';",
  "export default async function Orders() {",
  "  return cookies();",
  "}",
  "",
].join("\n");

function nextEdit({ path = "app/orders/page.tsx", before, after, reads = [NEXT], ...overrides }) {
  return editTurn({ path, before, after, reads, ...overrides });
}

test("E12 next-client-server: newly combining a client directive with a server runtime import hits", () => {
  const directive = '"use client";\n';
  const cases = [
    [PAGE_BEFORE, directive + PAGE_BEFORE],
    [
      '"use client";\nexport default function Orders() { return null; }\n',
      '"use client";\nimport "server-only";\nexport default function Orders() { return null; }\n',
    ],
    [
      '"use client";\nexport default function Orders() { return null; }\n',
      "'use client';\nimport { cookies } from \"next/headers\";\nexport default function Orders() { return null; }\n",
    ],
    [
      '"use client";\nexport default function Orders() { return null; }\n',
      '"use client";\nimport headers from "next/headers";\nexport default function Orders() { return null; }\n',
    ],
    [
      '"use client";\nexport default function Orders() { return null; }\n',
      '"use client";\nimport { type Header, cookies } from "next/headers";\nexport default function Orders() { return null; }\n',
    ],
    [
      '"use client";\nexport default function Orders() { return null; }\n',
      '"use client";\nimport {\n  cookies,\n  headers,\n} from "next/headers";\nexport default function Orders() { return null; }\n',
    ],
    [
      "export default function Orders() { return null; }\n",
      "/* license */\n\"use client\";\nimport { cookies } from 'next/headers';\nexport default function Orders() { return null; }\n",
    ],
    [
      "export default function Orders() { return null; }\n",
      "'use client'; import { cookies } from 'next/headers';\nexport default function Orders() { return null; }\n",
    ],
  ];
  for (const [before, after] of cases) {
    const [candidate, ...rest] = evaluateRules(nextEdit({ before, after }));
    assert.ok(candidate, `expected E12 hit for ${after}`);
    assert.equal(rest.length, 0);
    assert.equal(candidate.ruleId, "E12");
    assert.equal(candidate.upstreamId, "next-client-server");
    assert.ok(candidate.hint.startsWith(SOURCE_LABEL));
    assert.match(candidate.hint, /app\/orders\/page\.tsx/);
    assert.ok(!candidate.hint.includes("cookies"));
    assert.ok(Buffer.byteLength(candidate.hint, "utf8") <= 256);
  }

  assert.deepEqual(ruleIds(evaluateRules(nextEdit({ path: "src/app/layout.tsx", before: PAGE_BEFORE, after: directive + PAGE_BEFORE }))), ["E12"]);
  assert.deepEqual(ruleIds(evaluateRules(nextEdit({ path: "app/dashboard/settings/layout.tsx", before: PAGE_BEFORE, after: directive + PAGE_BEFORE }))), ["E12"]);
});

test("E12 next-client-server: pure type imports, next/server, comments, strings, templates and existing conflicts stay silent", () => {
  const directive = '"use client";\n';
  const head = directive + "export default function Orders() { return null; }\n";
  const silentAfter = [
    directive + "import type { Header } from 'next/headers';\nexport default function Orders() { return null; }\n",
    directive + "import { type Header } from 'next/headers';\nexport default function Orders() { return null; }\n",
    directive + "import { type Header, type Cookies } from 'next/headers';\nexport default function Orders() { return null; }\n",
    directive + "import type * as Headers from 'next/headers';\nexport default function Orders() { return null; }\n",
    directive + "import { NextResponse } from 'next/server';\nexport default function Orders() { return null; }\n",
    directive + "// import { cookies } from 'next/headers';\nexport default function Orders() { return null; }\n",
    directive + "const note = \"Example; import 'server-only'\";\nexport default function Orders() { return null; }\n",
    directive + "const note = `Example; import { cookies } from \"next/headers\"`;\nexport default function Orders() { return null; }\n",
    directive + "import React from 'react'; /* ; import 'server-only'; */\nexport default function Orders() { return null; }\n",
    "const example = 'use client';\nimport 'server-only';\nexport default function Orders() { return null; }\n",
    "// \"use client\";\nimport 'server-only';\nexport default function Orders() { return null; }\n",
    "const note = \"'use client'\";\nimport 'server-only';\nexport default function Orders() { return null; }\n",
    "const note = `\n'use client';\nimport 'server-only';\n`;\n",
  ];
  for (const after of silentAfter) {
    assert.deepEqual(ruleIds(evaluateRules(nextEdit({ before: head, after }))), [], after);
  }

  const conflict = directive + "import { cookies } from 'next/headers';\nexport default function Orders() { return null; }\n";
  const renamed = conflict.replace("Orders", "Customers");
  assert.deepEqual(ruleIds(evaluateRules(nextEdit({ before: conflict, after: renamed }))), []);
  const swapped = conflict.replace("cookies", "headers");
  assert.deepEqual(ruleIds(evaluateRules(nextEdit({ before: conflict, after: swapped }))), []);
});

test("E12 next-client-server: App Router page/layout ownership and unambiguous Next.js project are required", () => {
  const directive = '"use client";\n';
  const before = PAGE_BEFORE;
  const after = directive + PAGE_BEFORE;
  for (const reads of [
    [],
    [{ path: "package.json", text: JSON.stringify({ dependencies: { expo: "^55" } }) }],
    [{ path: "package.json", text: JSON.stringify({ dependencies: { next: "^16", expo: "^55" } }) }],
    [{ path: "package.json", text: JSON.stringify({ dependencies: { next: "" } }) }],
    [{ path: "package.json", text: "{" }],
  ]) {
    assert.deepEqual(ruleIds(evaluateRules(nextEdit({ before, after, reads }))), [], JSON.stringify(reads));
  }
  const devNext = { path: "package.json", text: JSON.stringify({ devDependencies: { next: "^16" } }) };
  assert.deepEqual(ruleIds(evaluateRules(nextEdit({ before, after, reads: [devNext] }))), ["E12"]);

  for (const path of [
    "pages/orders.tsx",
    "src/pages/orders.tsx",
    "app/orders/route.ts",
    "app/orders/component.tsx",
    "page.tsx",
    "app/orders/page.test.tsx",
    "tests/app/page.tsx",
    "app/node_modules/orders/page.tsx",
    "app/orders/page.css",
  ]) {
    assert.deepEqual(ruleIds(evaluateRules(nextEdit({ path, before, after, reads: [NEXT, { path, text: before }] }))), [], path);
  }

  const nestedNoNext = { path: "app/package.json", text: "{}" };
  assert.deepEqual(ruleIds(evaluateRules(nextEdit({ before, after, reads: [NEXT, nestedNoNext] }))), []);
});

test("E12 next-client-server: stale, failed or tampered evidence and oversized paths stay silent", () => {
  const before = PAGE_BEFORE;
  const after = '"use client";\n' + PAGE_BEFORE;
  const valid = nextEdit({ before, after });
  const silent = [
    { ...valid, isError: true },
    { ...valid, toolName: "write" },
    { ...valid, details: undefined },
    { ...valid, details: { ...valid.details, patch: valid.details.patch.replace("+\"use client\";", "+// \"use client\";") } },
    { ...valid, contentBlocks: [{ type: "text", text: "Successfully replaced 1 block(s) in app/other/page.tsx." }] },
    nextEdit({ before, after, reads: [NEXT, { path: "app/orders/page.tsx", text: "export default function Other() {}\n" }] }),
    nextEdit({ before, after, reads: [NEXT, { path: "app/orders/page.tsx", text: before + "\n[1 more lines in file. Use offset=2 to continue.]\n" }] }),
  ];
  silent.forEach((item, index) => {
    assert.deepEqual(ruleIds(evaluateRules(item)), [], `silent case ${index}`);
  });

  const longPath = `app/${"a".repeat(90)}/page.tsx`;
  const longResult = evaluateRules(nextEdit({ path: longPath, before, after, reads: [NEXT, { path: longPath, text: before }] }));
  assert.deepEqual(ruleIds(longResult.length === 0 ? [] : [longResult]), []);
});
