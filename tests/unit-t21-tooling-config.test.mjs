import assert from "node:assert/strict";
import test from "node:test";
import { SOURCE_LABEL } from "../src/budget.ts";
import { evaluateRules } from "../src/rules/index.ts";
import { appendWriteRecord, editTurn } from "./t21-helpers.mjs";

const UV_PROJECT = "[project]\nname = \"receipts\"\n";
const UV_LOCK = "version = 1\n\n[[package]]\nname = \"taxcalc\"\nversion = \"2.7.0\"\n";
const PNPM_LOCK = "lockfileVersion: '9.0'\nimporters:\n  .: {}\n";
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function ruleIds(candidates) {
  return candidates.map((candidate) => candidate.ruleId);
}

function wrapperProperties(archive, sum, host = "mirror.invalid") {
  const lines = [`distributionUrl=https\\://${host}/dists/${archive}`];
  if (sum !== undefined) lines.push(`distributionSha256Sum=${sum}`);
  return `${lines.join("\n")}\n`;
}

function compose(portLine, options = {}) {
  const serviceHeader = options.anchor ? "  api: &defaults" : "  api:";
  const dash = options.aligned ? "    - " : "      - ";
  return [
    ...(options.prefix ? [options.prefix] : []),
    "services:",
    serviceHeader,
    "    image: example/api:dev",
    "    ports:",
    `${dash}${portLine}`,
    "  worker:",
    "    image: example/worker:dev",
    "",
  ].join("\n");
}

function tfResource(type, name, attribute = "input", value = '"batch"') {
  return `resource "${type}" "${name}" {\n  ${attribute} = ${value}\n}\n`;
}

test("T21 E32 unit boundaries: active uv manifests, versioned locks, conflicts, partial reads and stale evidence", () => {
  const workspaceManifest = "[tool.uv.workspace]\nmembers = [\"src\"]\n";
  const hit = evaluateRules(
    editTurn({
      path: "api/uv.lock",
      before: UV_LOCK,
      oldText: 'version = "2.7.0"',
      newText: 'version = "2.7.1"',
      reads: [
        ["api/pyproject.toml", workspaceManifest],
        ["api/uv.lock", UV_LOCK],
      ],
    }),
  );
  assert.deepEqual(ruleIds(hit), ["E32"]);
  assert.ok(hit[0].hint.startsWith(SOURCE_LABEL));
  assert.equal(hit[0].hint.includes('2.7.1'), false);
  assert.equal(hit[0].hint.includes("taxcalc"), false);

  const crlf = UV_LOCK.replace(/\n/g, "\r\n");
  const crlfHit = evaluateRules(
    editTurn({
      path: "uv.lock",
      before: crlf,
      oldText: 'version = "2.7.0"',
      newText: 'version = "2.7.1"',
      reads: [
        ["pyproject.toml", UV_PROJECT],
        ["uv.lock", crlf],
      ],
    }),
  );
  assert.deepEqual(ruleIds(crlfHit), ["E32"]);

  const disabledTopLevel = evaluateRules(
    editTurn({
      path: "uv.lock",
      before: UV_LOCK,
      oldText: 'version = "2.7.0"',
      newText: 'version = "2.7.1"',
      reads: [
        ["pyproject.toml", `tool.uv.managed = false\n${UV_PROJECT}`],
        ["uv.lock", UV_LOCK],
      ],
    }),
  );
  assert.deepEqual(ruleIds(disabledTopLevel), []);

  const multilineExampleOnly = evaluateRules(
    editTurn({
      path: "uv.lock",
      before: UV_LOCK,
      oldText: 'version = "2.7.0"',
      newText: 'version = "2.7.1"',
      reads: [
        ["pyproject.toml", 'description = """\n[project]\nname = "x"\n"""\n'],
        ["uv.lock", UV_LOCK],
      ],
    }),
  );
  assert.deepEqual(ruleIds(multilineExampleOnly), []);

  const multilineExampleWithRealProject = evaluateRules(
    editTurn({
      path: "uv.lock",
      before: UV_LOCK,
      oldText: 'version = "2.7.0"',
      newText: 'version = "2.7.1"',
      reads: [
        ["pyproject.toml", `${UV_PROJECT}description = """\nmanaged = false\n"""\n`],
        ["uv.lock", UV_LOCK],
      ],
    }),
  );
  assert.deepEqual(ruleIds(multilineExampleWithRealProject), ["E32"]);

  const conflict = evaluateRules(
    editTurn({
      path: "uv.lock",
      before: UV_LOCK,
      oldText: 'version = "2.7.0"',
      newText: 'version = "2.7.1"',
      reads: [
        ["pyproject.toml", UV_PROJECT],
        ["pdm.lock", "content\n"],
        ["uv.lock", UV_LOCK],
      ],
    }),
  );
  assert.deepEqual(ruleIds(conflict), []);

  const partialManifest = evaluateRules(
    editTurn({
      path: "uv.lock",
      before: UV_LOCK,
      oldText: 'version = "2.7.0"',
      newText: 'version = "2.7.1"',
      reads: [
        ["pyproject.toml", `${UV_PROJECT}\n\n[5 more lines in file. Use offset=2 to continue.]\n`],
        ["uv.lock", UV_LOCK],
      ],
    }),
  );
  assert.deepEqual(ruleIds(partialManifest), []);

  const staleManifestTurn = editTurn({
    path: "uv.lock",
    before: UV_LOCK,
    oldText: 'version = "2.7.0"',
    newText: 'version = "2.7.1"',
    reads: [
      ["pyproject.toml", UV_PROJECT],
      ["uv.lock", UV_LOCK],
    ],
  });
  appendWriteRecord(staleManifestTurn, "pyproject.toml", UV_PROJECT);
  assert.deepEqual(ruleIds(evaluateRules(staleManifestTurn)), []);

  const longDir = "a".repeat(60);
  const longPath = `${longDir}/${longDir}/uv.lock`;
  const overLimit = evaluateRules(
    editTurn({
      path: longPath,
      before: UV_LOCK,
      oldText: 'version = "2.7.0"',
      newText: 'version = "2.7.1"',
      reads: [
        [`${longDir}/${longDir}/pyproject.toml`, UV_PROJECT],
        [longPath, UV_LOCK],
      ],
    }),
  );
  assert.deepEqual(ruleIds(overLimit), []);
});

test("T21 E33 unit boundaries: prior pnpm selection variants, target managers, lock signatures and conflicts", () => {
  const manifest = '{"name":"app","packageManager":"pnpm@9.15.0"}\n';
  const hit = evaluateRules(
    editTurn({
      path: "apps/web/package.json",
      before: manifest,
      oldText: '"pnpm@9.15.0"',
      newText: '"bun@1.2.3"',
      reads: [
        ["apps/web/pnpm-lock.yaml", PNPM_LOCK],
        ["apps/web/package.json", manifest],
      ],
    }),
  );
  assert.deepEqual(ruleIds(hit), ["E33"]);
  assert.ok(hit[0].hint.includes("bun@1.2.3"));
  assert.equal(hit[0].hint.includes("apps/web/pnpm-lock.yaml"), false);

  const devEnginesOnly = '{"name":"app","devEngines":{"packageManager":{"name":"pnpm"}}}\n';
  const devHit = evaluateRules(
    editTurn({
      path: "package.json",
      before: devEnginesOnly,
      oldText: '"name":"app"',
      newText: '"name":"app","packageManager":"yarn@4.1.0"',
      reads: [
        ["pnpm-lock.yaml", "lockfileVersion: 5.4\n"],
        ["package.json", devEnginesOnly],
      ],
    }),
  );
  assert.deepEqual(ruleIds(devHit), ["E33"]);

  const devEnginesArrayConflict = '{"name":"app","packageManager":"pnpm@9.15.0","devEngines":{"packageManager":[{"name":"pnpm"},{"name":"yarn"}]}}\n';
  const conflict = evaluateRules(
    editTurn({
      path: "package.json",
      before: devEnginesArrayConflict,
      oldText: '"pnpm@9.15.0"',
      newText: '"npm@10.9.0"',
      reads: [
        ["pnpm-lock.yaml", PNPM_LOCK],
        ["package.json", devEnginesArrayConflict],
      ],
    }),
  );
  assert.deepEqual(ruleIds(conflict), []);

  const unversionedPrior = evaluateRules(
    editTurn({
      path: "package.json",
      before: '{"name":"app","packageManager":"pnpm"}\n',
      oldText: '"pnpm"',
      newText: '"npm@10.9.0"',
      reads: [
        ["pnpm-lock.yaml", PNPM_LOCK],
        ["package.json", '{"name":"app","packageManager":"pnpm"}\n'],
      ],
    }),
  );
  assert.deepEqual(ruleIds(unversionedPrior), []);

  for (const target of ["npm", "yarn", "bun", "npm@10.9.0-beta.1+", "yarn@4", "bun@1.2.3"]) {
    const result = evaluateRules(
      editTurn({
        path: "package.json",
        before: manifest,
        oldText: '"pnpm@9.15.0"',
        newText: JSON.stringify(target),
        reads: [
          ["pnpm-lock.yaml", PNPM_LOCK],
          ["package.json", manifest],
        ],
      }),
    );
    if (target === "npm" || target === "yarn" || target === "bun") assert.deepEqual(ruleIds(result), [], target);
    else assert.deepEqual(ruleIds(result), ["E33"], target);
  }

  const conflictLock = evaluateRules(
    editTurn({
      path: "package.json",
      before: manifest,
      oldText: '"pnpm@9.15.0"',
      newText: '"npm@10.9.0"',
      reads: [
        ["pnpm-lock.yaml", PNPM_LOCK],
        ["bun.lock", "lockfile\n"],
        ["package.json", manifest],
      ],
    }),
  );
  assert.deepEqual(ruleIds(conflictLock), []);

  const badLock = evaluateRules(
    editTurn({
      path: "package.json",
      before: manifest,
      oldText: '"pnpm@9.15.0"',
      newText: '"npm@10.9.0"',
      reads: [
        ["pnpm-lock.yaml", "lockfileVersion: latest\n"],
        ["package.json", manifest],
      ],
    }),
  );
  assert.deepEqual(ruleIds(badLock), []);

  const partialLock = evaluateRules(
    editTurn({
      path: "package.json",
      before: manifest,
      oldText: '"pnpm@9.15.0"',
      newText: '"npm@10.9.0"',
      reads: [
        ["pnpm-lock.yaml", `${PNPM_LOCK}\n\n[100 more lines in file. Use offset=5 to continue.]\n`],
        ["package.json", manifest],
      ],
    }),
  );
  assert.deepEqual(ruleIds(partialLock), []);

  const invalidJson = evaluateRules(
    editTurn({
      path: "package.json",
      before: "{invalid",
      oldText: "{invalid",
      newText: '{"packageManager":"npm@10.9.0"}',
      reads: [
        ["pnpm-lock.yaml", PNPM_LOCK],
        ["package.json", "{invalid"],
      ],
    }),
  );
  assert.deepEqual(ruleIds(invalidJson), []);
});

test("T21 E34 unit boundaries: escaped URLs, uppercase checksums, malformed fields, archives and checksum changes", () => {
  const path = "shop/gradle/wrapper/gradle-wrapper.properties";
  const before = `# wrapper\n${wrapperProperties("gradle-8.10.1-bin.zip", SHA_A, "mirror.example:8443")}`;
  const hit = evaluateRules(
    editTurn({
      path,
      before,
      oldText: "gradle-8.10.1-bin.zip",
      newText: "gradle-8.10.2-all.zip",
      reads: [[path, before]],
    }),
  );
  assert.deepEqual(ruleIds(hit), ["E34"]);
  assert.ok(hit[0].hint.includes("gradle-8.10.2-all.zip"));
  assert.ok(hit[0].hint.includes("被复用"));

  const upper = `distributionUrl=https\\://mirror.invalid/dists/gradle-8.10.1-bin.zip\ndistributionSha256Sum=${SHA_A.toUpperCase()}\n`;
  const upperHit = evaluateRules(
    editTurn({
      path,
      before: upper,
      oldText: "8.10.1",
      newText: "8.10.2",
      reads: [[path, upper]],
    }),
  );
  assert.deepEqual(ruleIds(upperHit), ["E34"]);

  const updated = evaluateRules(
    editTurn({
      path,
      before: wrapperProperties("gradle-8.10.1-bin.zip", SHA_A),
      oldText: `${SHA_A}`,
      newText: SHA_B,
      reads: [[path, wrapperProperties("gradle-8.10.1-bin.zip", SHA_A)]],
    }),
  );
  assert.deepEqual(ruleIds(updated), []);

  const duplicate = `distributionUrl=https\\://a.invalid/dists/gradle-8.10.1-bin.zip\ndistributionUrl=https\\://b.invalid/dists/gradle-8.10.2-bin.zip\ndistributionSha256Sum=${SHA_A}\n`;
  const duplicateHit = evaluateRules(
    editTurn({
      path,
      before: duplicate,
      oldText: "8.10.1",
      newText: "8.10.2",
      reads: [[path, duplicate]],
    }),
  );
  assert.deepEqual(ruleIds(duplicateHit), []);

  const continuation = `distributionUrl=https\\://mirror.invalid/dists/gradle-8.10.1-bin.zip\\\ndistributionSha256Sum=${SHA_A}\n`;
  const continuationHit = evaluateRules(
    editTurn({
      path,
      before: continuation,
      oldText: "8.10.1",
      newText: "8.10.2",
      reads: [[path, continuation]],
    }),
  );
  assert.deepEqual(ruleIds(continuationHit), []);

  const http = `distributionUrl=http://mirror.invalid/dists/gradle-8.10.1-bin.zip\ndistributionSha256Sum=${SHA_A}\n`;
  const httpHit = evaluateRules(
    editTurn({
      path,
      before: http,
      oldText: "8.10.1",
      newText: "8.10.2",
      reads: [[path, http]],
    }),
  );
  assert.deepEqual(ruleIds(httpHit), []);

  const mirrorOnly = evaluateRules(
    editTurn({
      path,
      before: wrapperProperties("gradle-8.10.2-bin.zip", SHA_A, "mirror.invalid"),
      oldText: "mirror.invalid",
      newText: "alt.invalid",
      reads: [[path, wrapperProperties("gradle-8.10.2-bin.zip", SHA_A, "mirror.invalid")]],
    }),
  );
  assert.deepEqual(ruleIds(mirrorOnly), []);
});

test("T21 E35 unit boundaries: aligned sequences, anchors, duplicates, long syntax, variables and scoped paths", () => {
  const before = compose('"127.0.0.1:8080:80"', { aligned: true, anchor: true });
  const hit = evaluateRules(
    editTurn({
      path: "ops/compose.yaml",
      before,
      oldText: '"127.0.0.1:8080:80"',
      newText: "'8080:80/tcp'",
      reads: [["ops/compose.yaml", before]],
    }),
  );
  assert.deepEqual(ruleIds(hit), ["E35"]);
  assert.ok(hit[0].hint.includes("ops/compose.yaml"));
  assert.ok(hit[0].hint.includes("8080:80/tcp"));
  assert.ok(hit[0].hint.includes("省略地址"));

  const duplicateBefore = compose('"127.0.0.1:8080:80"\n      - "127.0.0.1:8080:80"');
  const duplicateBeforeHit = evaluateRules(
    editTurn({
      path: "compose.yaml",
      before: duplicateBefore,
      oldText: '"127.0.0.1:8080:80"\n      - "127.0.0.1:8080:80"',
      newText: '"8080:80"',
      reads: [["compose.yaml", duplicateBefore]],
    }),
  );
  assert.deepEqual(ruleIds(duplicateBeforeHit), []);

  const afterDuplicate = compose('"8080:80"\n      - "8080:80"');
  const duplicateAfterHit = evaluateRules(
    editTurn({
      path: "compose.yaml",
      before: compose('"127.0.0.1:8080:80"'),
      oldText: '"127.0.0.1:8080:80"',
      newText: '"8080:80"\n      - "8080:80"',
      reads: [["compose.yaml", compose('"127.0.0.1:8080:80"')]],
    }),
  );
  assert.deepEqual(ruleIds(duplicateAfterHit), []);
  assert.ok(afterDuplicate.includes("services:"));

  for (const replacement of [
    "target: 80",
    '"${HOST}:8080:80"',
    '"[::1]:8080:80"',
    '"192.0.2.8:8080:80"',
    '"127.0.0.1:8080:80/udp"',
  ]) {
    const result = evaluateRules(
      editTurn({
        path: "compose.yaml",
        before: compose('"127.0.0.1:8080:80"'),
        oldText: '"127.0.0.1:8080:80"',
        newText: replacement,
        reads: [["compose.yaml", compose('"127.0.0.1:8080:80"')]],
      }),
    );
    assert.deepEqual(ruleIds(result), [], replacement);
  }

  const nestedServices = "metadata:\n  services:\n    api:\n      ports:\n        - \"127.0.0.1:8080:80\"\n";
  const nestedHit = evaluateRules(
    editTurn({
      path: "compose.yaml",
      before: nestedServices,
      oldText: '"127.0.0.1:8080:80"',
      newText: '"8080:80"',
      reads: [["compose.yaml", nestedServices]],
    }),
  );
  assert.deepEqual(ruleIds(nestedHit), []);

  const override = evaluateRules(
    editTurn({
      path: "compose.override.yml",
      before: compose('"127.0.0.1:8080:80"'),
      oldText: '"127.0.0.1:8080:80"',
      newText: '"8080:80"',
      reads: [["compose.override.yml", compose('"127.0.0.1:8080:80"')]],
    }),
  );
  assert.deepEqual(ruleIds(override), []);
});

test("T21 E36 unit boundaries: comments, heredocs, migration ordering, empty results, multiple addresses and scoped paths", () => {
  const before = tfResource("terraform_data", "legacy");
  const hit = evaluateRules(
    editTurn({
      path: "main.tf",
      before,
      oldText: 'resource "terraform_data" "legacy"',
      newText: 'resource "terraform_data" "billing"',
      reads: [["main.tf", before]],
    }),
  );
  assert.deepEqual(ruleIds(hit), ["E36"]);
  assert.ok(hit[0].hint.includes("terraform_data.legacy"));
  assert.ok(hit[0].hint.includes("不推断必然销毁"));

  const movedAfter = `${tfResource("terraform_data", "billing")}\nmoved {\n  to   = terraform_data.billing\n  from = terraform_data.legacy\n}\n`;
  const accounted = evaluateRules(
    editTurn({
      path: "main.tf",
      before,
      oldText: before,
      newText: movedAfter,
      reads: [["main.tf", before]],
    }),
  );
  assert.deepEqual(ruleIds(accounted), []);

  const removedWithLifecycle = `${tfResource("terraform_data", "billing")}\nremoved {\n  lifecycle {\n    destroy = false\n  }\n  from = terraform_data.legacy\n}\n`;
  const removedAccounted = evaluateRules(
    editTurn({
      path: "main.tf",
      before,
      oldText: before,
      newText: removedWithLifecycle,
      reads: [["main.tf", before]],
    }),
  );
  assert.deepEqual(ruleIds(removedAccounted), []);

  const commentedMoved = `${tfResource("terraform_data", "billing")}\n# moved { from = terraform_data.legacy }\n`;
  const commentedMovedResult = evaluateRules(
    editTurn({
      path: "main.tf",
      before,
      oldText: before,
      newText: commentedMoved,
      reads: [["main.tf", before]],
    }),
  );
  assert.deepEqual(ruleIds(commentedMovedResult), ["E36"]);

  const removedOther = `${tfResource("terraform_data", "billing")}\nremoved { from = terraform_data.other }\n`;
  const removedOtherResult = evaluateRules(
    editTurn({
      path: "main.tf",
      before,
      oldText: before,
      newText: removedOther,
      reads: [["main.tf", before]],
    }),
  );
  assert.deepEqual(ruleIds(removedOtherResult), ["E36"]);

  const movedInString = tfResource("terraform_data", "billing", "input", '"moved { from = terraform_data.legacy }"');
  const movedInStringResult = evaluateRules(
    editTurn({
      path: "main.tf",
      before,
      oldText: before,
      newText: movedInString,
      reads: [["main.tf", before]],
    }),
  );
  assert.deepEqual(ruleIds(movedInStringResult), ["E36"]);

  const emptied = evaluateRules(
    editTurn({
      path: "main.tf",
      before,
      oldText: before,
      newText: "",
      reads: [["main.tf", before]],
    }),
  );
  assert.deepEqual(ruleIds(emptied), ["E36"]);

  const commentedResourceOnly = '# resource "terraform_data" "legacy" {\n#   input = "batch"\n# }\n';
  const commentedOnly = evaluateRules(
    editTurn({
      path: "main.tf",
      before: commentedResourceOnly,
      oldText: "legacy",
      newText: "billing",
      reads: [["main.tf", commentedResourceOnly]],
    }),
  );
  assert.deepEqual(ruleIds(commentedOnly), []);

  const stringWithCommentMarker = `${tfResource("terraform_data", "legacy", "input", '"# not a comment { "')}\n`;
  const stringHit = evaluateRules(
    editTurn({
      path: "main.tf",
      before: stringWithCommentMarker,
      oldText: 'resource "terraform_data" "legacy"',
      newText: 'resource "terraform_data" "billing"',
      reads: [["main.tf", stringWithCommentMarker]],
    }),
  );
  assert.deepEqual(ruleIds(stringHit), ["E36"]);

  const heredoc = "locals {\n  example = <<EOF\nresource \"example_subnet\" \"app\" {\n  cidr = \"10.0.0.0/24\"\n}\nEOF\n}\n";
  const heredocResult = evaluateRules(
    editTurn({
      path: "main.tf",
      before: heredoc,
      oldText: '"app"',
      newText: '"store"',
      reads: [["main.tf", heredoc]],
    }),
  );
  assert.deepEqual(ruleIds(heredocResult), []);

  const twoResources = `${tfResource("terraform_data", "b")}${tfResource("terraform_data", "a")}`;
  const twoHit = evaluateRules(
    editTurn({
      path: "main.tf",
      before: twoResources,
      oldText: twoResources,
      newText: "locals {}\n",
      reads: [["main.tf", twoResources]],
    }),
  );
  assert.deepEqual(ruleIds(twoHit), ["E36"]);
  assert.ok(twoHit[0].hint.includes("terraform_data.a"));
  assert.ok(twoHit[0].hint.includes("等 2 个"));

  const terragruntResult = evaluateRules(
    editTurn({
      path: "infra/main.tf",
      before,
      oldText: 'resource "terraform_data" "legacy"',
      newText: 'resource "terraform_data" "billing"',
      reads: [
        ["infra/terragrunt.hcl", "terraform {}\n"],
        ["infra/main.tf", before],
      ],
    }),
  );
  assert.deepEqual(ruleIds(terragruntResult), []);

  for (const path of ["main.tf.json", "main_test.tf", "docs/main.tf"]) {
    const result = evaluateRules(
      editTurn({
        path,
        before,
        oldText: 'resource "terraform_data" "legacy"',
        newText: 'resource "terraform_data" "billing"',
        reads: [[path, before]],
      }),
    );
    assert.deepEqual(ruleIds(result), [], path);
  }
});
