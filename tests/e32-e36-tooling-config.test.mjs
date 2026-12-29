import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPiBaseline,
  contextEditEntries,
  createProject,
  finalAssistantText,
  findHintBlocksInRequest,
  SOURCE_LABEL,
} from "./harness.mjs";
import { assertHintDeliveries, assertSilentRun } from "./t09-helpers.mjs";
import { QUESTION, resetProjectRepo, SENTINEL, writeProjectFile } from "./t11-helpers.mjs";
import { runT03 } from "./t03-harness.mjs";

const UV_PROJECT = [
  "[project]",
  'name = "receipts"',
  'version = "0.1.0"',
  'dependencies = ["taxcalc==2.7.1"]',
  "",
].join("\n");

const UV_LOCK = [
  "version = 1",
  "revision = 2",
  "",
  "[[package]]",
  'name = "taxcalc"',
  'version = "2.7.0"',
  'source = { registry = "https://packages.example.org/simple" }',
  "",
].join("\n");

function readCall(path) {
  return { kind: "toolCalls", calls: [{ name: "read", args: { path } }] };
}

function editCall(path, oldText, newText) {
  return { kind: "toolCalls", calls: [{ name: "edit", args: { path, edits: [{ oldText, newText }] } }] };
}

function writeFixtureFiles(project, files) {
  for (const [path, content] of Object.entries(files)) {
    writeProjectFile(project, project.projectDir, path, content);
  }
}

function runPairT03(project, prepare, options) {
  resetProjectRepo(project);
  prepare(project);
  const baseline = runT03(project, { ...options, product: false });
  resetProjectRepo(project);
  prepare(project);
  const loaded = runT03(project, { ...options, product: true });
  return { baseline, loaded };
}

function turnEnds(run) {
  return run.probeRecords.filter((record) => record.kind === "turn_end");
}

function e32Hint(path) {
  return `${SOURCE_LABEL} 本次直接编辑了 ${path} 的锁记录（同目录已见 uv 清单与版本化锁文件）；请核对输入依赖与锁变更范围，这不授权刷新锁。`;
}

test("E32 uv-lock-edit: a direct lock record edit beside a visible same-directory uv manifest delivers one bounded hint", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () => writeFixtureFiles(project, { "pyproject.toml": UV_PROJECT, "uv.lock": UV_LOCK });
    const responses = [
      readCall("pyproject.toml"),
      readCall("uv.lock"),
      editCall("uv.lock", 'version = "2.7.0"', 'version = "2.7.1"'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    const expected = e32Hint("uv.lock");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.ok(edits[0].replacement.content[0].text.startsWith("Successfully replaced 1 block(s)"));
    assert.ok(edits[0].replacement.content[1].text.startsWith(SOURCE_LABEL));
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
    assert.equal(expected.includes("2.7.1"), false);
    assert.equal(expected.includes("taxcalc"), false);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    const ends = turnEnds(loaded);
    assert.equal(edits[0].targetId, ends[2].toolResultEntryIds[0]);
    assert.equal(ends[2].toolResults[0].toolName, "edit");
    assert.equal(ends[2].toolResults[0].isError, false);
  } finally {
    project.cleanup();
  }
});

test("E32 uv-lock-edit: missing manifest evidence, inactive uv manifests, non-lock content, conflicts, comments and nested projects stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFixtureFiles(project, {
        "nomatch/uv.lock": UV_LOCK,
        "inactive/pyproject.toml": "[build-system]\nrequires = []\n",
        "inactive/uv.lock": UV_LOCK,
        "managed/pyproject.toml": `${UV_PROJECT}[tool.uv]\nmanaged = false\n`,
        "managed/uv.lock": UV_LOCK,
        "simple/pyproject.toml": UV_PROJECT,
        "simple/uv.lock": "version = 1\n",
        "conflict/pyproject.toml": UV_PROJECT,
        "conflict/uv.lock": UV_LOCK,
        "conflict/poetry.lock": '[[package]]\nname = "other"\n',
        "comments/pyproject.toml": UV_PROJECT,
        "comments/uv.lock": "# lock comment\nversion = 1\n\n[[package]]\nname = \"taxcalc\"\n",
        "pyproject.toml": UV_PROJECT,
        "child/uv.lock": UV_LOCK,
      });
    const responses = [
      readCall("nomatch/uv.lock"),
      editCall("nomatch/uv.lock", 'version = "2.7.0"', 'version = "2.7.1"'),
      readCall("inactive/pyproject.toml"),
      readCall("inactive/uv.lock"),
      editCall("inactive/uv.lock", 'version = "2.7.0"', 'version = "2.7.1"'),
      readCall("managed/pyproject.toml"),
      readCall("managed/uv.lock"),
      editCall("managed/uv.lock", 'version = "2.7.0"', 'version = "2.7.1"'),
      readCall("simple/pyproject.toml"),
      readCall("simple/uv.lock"),
      editCall("simple/uv.lock", "version = 1", "version = 2"),
      readCall("conflict/pyproject.toml"),
      readCall("conflict/poetry.lock"),
      readCall("conflict/uv.lock"),
      editCall("conflict/uv.lock", 'version = "2.7.0"', 'version = "2.7.1"'),
      readCall("comments/pyproject.toml"),
      readCall("comments/uv.lock"),
      editCall("comments/uv.lock", "# lock comment", "# changed comment"),
      readCall("pyproject.toml"),
      readCall("child/uv.lock"),
      editCall("child/uv.lock", 'version = "2.7.0"', 'version = "2.7.1"'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 21);
  } finally {
    project.cleanup();
  }
});

const PNPM_LOCK = "lockfileVersion: '9.0'\nimporters:\n  .: {}\n";

function e33Hint(path, manager) {
  return `${SOURCE_LABEL} 本次编辑把 ${path} 的 packageManager 由 pnpm 改为 ${manager}，同目录仍见 pnpm-lock.yaml；请核对迁移意图与锁/CI 一致性，不判断是否应迁移。`;
}

test("E33 pnpm-manager-change: a pnpm manifest switching to another manager beside a visible local pnpm lock delivers one bounded hint", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFixtureFiles(project, {
        "package.json": '{"name":"checkout","private":true,"packageManager":"pnpm@9.15.0"}\n',
        "pnpm-lock.yaml": PNPM_LOCK,
      });
    const responses = [
      readCall("pnpm-lock.yaml"),
      readCall("package.json"),
      editCall("package.json", '"pnpm@9.15.0"', '"npm@10.9.0"'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    const expected = e33Hint("package.json", "npm@10.9.0");
    const edits = assertHintDeliveries(baseline, loaded, [expected]);
    assert.equal(edits.length, 1);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(edits[0].replacement.content.length, 2);
    assert.ok(Buffer.byteLength(expected, "utf8") <= 256);
    assert.equal(expected.includes("checkout"), false);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    const ends = turnEnds(loaded);
    assert.equal(edits[0].targetId, ends[2].toolResultEntryIds[0]);
    assert.equal(ends[2].toolResults[0].toolName, "edit");
    assert.equal(ends[2].toolResults[0].isError, false);
  } finally {
    project.cleanup();
  }
});

test("E33 pnpm-manager-change: missing lock or prior pnpm selection, conflicts, nested locks, invalid managers and comments stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFixtureFiles(project, {
        "nolock/package.json": '{"name":"nolock","packageManager":"pnpm@9.15.0"}\n',
        "nopkg/package.json": '{"name":"nopkg"}\n',
        "nopkg/pnpm-lock.yaml": PNPM_LOCK,
        "other/package.json": '{"name":"other","packageManager":"npm@9.0.0"}\n',
        "other/pnpm-lock.yaml": PNPM_LOCK,
        "bump/package.json": '{"name":"bump","packageManager":"pnpm@9.15.0"}\n',
        "bump/pnpm-lock.yaml": PNPM_LOCK,
        "conflict/package.json": '{"name":"conflict","packageManager":"pnpm@9.15.0"}\n',
        "conflict/pnpm-lock.yaml": PNPM_LOCK,
        "conflict/yarn.lock": "# yarn lock\n",
        "pnpm-lock.yaml": PNPM_LOCK,
        "child/package.json": '{"name":"child","packageManager":"pnpm@9.15.0"}\n',
        "remove/package.json": '{"name":"remove","packageManager":"pnpm@9.15.0"}\n',
        "remove/pnpm-lock.yaml": PNPM_LOCK,
        "badlock/package.json": '{"name":"badlock","packageManager":"pnpm@9.15.0"}\n',
        "badlock/pnpm-lock.yaml": "not a pnpm lock\n",
        "dev/package.json":
          '{"name":"dev","packageManager":"pnpm@9.15.0","devEngines":{"packageManager":{"name":"yarn"}}}\n',
        "dev/pnpm-lock.yaml": PNPM_LOCK,
        "invalid/package.json": '{"name":"invalid","packageManager":"pnpm@9.15.0"}\n',
        "invalid/pnpm-lock.yaml": PNPM_LOCK,
        "docs/package.json": '{"name":"docs","packageManager":"pnpm@9.15.0"}\n',
        "docs/pnpm-lock.yaml": PNPM_LOCK,
      });
    const responses = [
      readCall("nolock/package.json"),
      editCall("nolock/package.json", '"pnpm@9.15.0"', '"npm@10.9.0"'),
      readCall("nopkg/pnpm-lock.yaml"),
      readCall("nopkg/package.json"),
      editCall("nopkg/package.json", '"name":"nopkg"', '"name":"nopkg","packageManager":"npm@10.9.0"'),
      readCall("other/pnpm-lock.yaml"),
      readCall("other/package.json"),
      editCall("other/package.json", '"npm@9.0.0"', '"yarn@4.0.0"'),
      readCall("bump/pnpm-lock.yaml"),
      readCall("bump/package.json"),
      editCall("bump/package.json", '"pnpm@9.15.0"', '"pnpm@10.0.0"'),
      readCall("conflict/pnpm-lock.yaml"),
      readCall("conflict/yarn.lock"),
      readCall("conflict/package.json"),
      editCall("conflict/package.json", '"pnpm@9.15.0"', '"npm@10.9.0"'),
      readCall("pnpm-lock.yaml"),
      readCall("child/package.json"),
      editCall("child/package.json", '"pnpm@9.15.0"', '"npm@10.9.0"'),
      readCall("remove/pnpm-lock.yaml"),
      readCall("remove/package.json"),
      editCall("remove/package.json", ',"packageManager":"pnpm@9.15.0"', ""),
      readCall("badlock/pnpm-lock.yaml"),
      readCall("badlock/package.json"),
      editCall("badlock/package.json", '"pnpm@9.15.0"', '"npm@10.9.0"'),
      readCall("dev/pnpm-lock.yaml"),
      readCall("dev/package.json"),
      editCall("dev/package.json", '"pnpm@9.15.0"', '"npm@10.9.0"'),
      readCall("invalid/pnpm-lock.yaml"),
      readCall("invalid/package.json"),
      editCall("invalid/package.json", '"pnpm@9.15.0"', '"yarn"'),
      readCall("docs/pnpm-lock.yaml"),
      readCall("docs/package.json"),
      editCall("docs/package.json", '"pnpm@9.15.0"', '"npm@10.9.0"'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 33);
  } finally {
    project.cleanup();
  }
});

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function wrapperProperties(archive, sum) {
  const lines = [`distributionUrl=https\\://mirror.invalid/dists/${archive}`];
  if (sum !== undefined) lines.push(`distributionSha256Sum=${sum}`);
  return `${lines.join("\n")}\n`;
}

function e34Hint(path, archive, state) {
  return `${SOURCE_LABEL} ${path} 的 Gradle wrapper 归档改为 ${archive}，旧校验字段${state}；仅比较配置，未验证下载物，请核对新归档校验。`;
}

test("E34 gradle-wrapper-checksum: a changed archive with a reused or removed checksum field delivers bounded hints without claiming verification", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFixtureFiles(project, {
        "gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.1-bin.zip", SHA_A),
        "shop/gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.1-all.zip", SHA_A),
      });
    const responses = [
      readCall("gradle/wrapper/gradle-wrapper.properties"),
      readCall("shop/gradle/wrapper/gradle-wrapper.properties"),
      editCall("gradle/wrapper/gradle-wrapper.properties", "gradle-8.10.1-bin.zip", "gradle-8.10.2-bin.zip"),
      editCall(
        "shop/gradle/wrapper/gradle-wrapper.properties",
        `gradle-8.10.1-all.zip\ndistributionSha256Sum=${SHA_A}\n`,
        "gradle-8.10.2-all.zip\n",
      ),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    const expected = [
      e34Hint("gradle/wrapper/gradle-wrapper.properties", "gradle-8.10.2-bin.zip", "被复用"),
      e34Hint("shop/gradle/wrapper/gradle-wrapper.properties", "gradle-8.10.2-all.zip", "消失"),
    ];
    const edits = assertHintDeliveries(baseline, loaded, expected);
    assert.equal(edits.length, 2);
    for (const hint of expected) assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(expected[0].includes(SHA_A), false);
    assert.equal(expected[1].includes("mirror.invalid"), false);
    assert.equal(expected[1].includes("已校验"), false);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 2);
    const ends = turnEnds(loaded);
    assert.equal(edits[0].targetId, ends[2].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, ends[3].toolResultEntryIds[0]);
  } finally {
    project.cleanup();
  }
});

test("E34 gradle-wrapper-checksum: mirror-only moves, updated checksums, missing prior checksums, invalid URLs and non-wrapper paths stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFixtureFiles(project, {
        "updated/gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.1-bin.zip", SHA_A),
        "mirror/gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.2-bin.zip", SHA_A),
        "nosum/gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.1-bin.zip", undefined),
        "dynamic/gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.1-bin.zip", SHA_A),
        "badsum/gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.1-bin.zip", "not-a-checksum"),
        "same/gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.1-bin.zip", SHA_A),
        "docs/gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.1-bin.zip", SHA_A),
      });
    const responses = [
      readCall("updated/gradle/wrapper/gradle-wrapper.properties"),
      editCall(
        "updated/gradle/wrapper/gradle-wrapper.properties",
        `gradle-8.10.1-bin.zip\ndistributionSha256Sum=${SHA_A}`,
        `gradle-8.10.2-bin.zip\ndistributionSha256Sum=${SHA_B}`,
      ),
      readCall("mirror/gradle/wrapper/gradle-wrapper.properties"),
      editCall("mirror/gradle/wrapper/gradle-wrapper.properties", "mirror.invalid", "alt.invalid"),
      readCall("nosum/gradle/wrapper/gradle-wrapper.properties"),
      editCall("nosum/gradle/wrapper/gradle-wrapper.properties", "gradle-8.10.1-bin.zip", "gradle-8.10.2-bin.zip"),
      readCall("dynamic/gradle/wrapper/gradle-wrapper.properties"),
      editCall("dynamic/gradle/wrapper/gradle-wrapper.properties", "gradle-8.10.1-bin.zip", "gradle-latest-bin.zip"),
      readCall("badsum/gradle/wrapper/gradle-wrapper.properties"),
      editCall("badsum/gradle/wrapper/gradle-wrapper.properties", "gradle-8.10.1-bin.zip", "gradle-8.10.2-bin.zip"),
      readCall("same/gradle/wrapper/gradle-wrapper.properties"),
      editCall("same/gradle/wrapper/gradle-wrapper.properties", `distributionSha256Sum=${SHA_A}\n`, ""),
      readCall("docs/gradle/wrapper/gradle-wrapper.properties"),
      editCall("docs/gradle/wrapper/gradle-wrapper.properties", "gradle-8.10.1-bin.zip", "gradle-8.10.2-bin.zip"),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 14);
  } finally {
    project.cleanup();
  }
});

function composeContent(service, mapping, extra = "") {
  return [
    ...(extra ? [extra] : []),
    "services:",
    `  ${service}:`,
    "    image: example/api:dev",
    "    ports:",
    `      - ${mapping}`,
    "  worker:",
    "    image: example/worker:dev",
    "",
  ].join("\n");
}

function e35Hint(path, service, mapping, current) {
  return `${SOURCE_LABEL} ${path} 中服务 ${service} 的 ${mapping} 短映射丢失显式 127.0.0.1 绑定（现为${current}）；仅比较配置，不表示已对外可达，请核对绑定地址。`;
}

test("E35 compose-port-binding: losing an explicit loopback binding on the same service, port and protocol delivers bounded hints", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFixtureFiles(project, {
        "compose.yaml": composeContent("api", '"127.0.0.1:8080:80"'),
        "ops/compose.yml": composeContent("db", '"127.0.0.1:9090:90/tcp"'),
      });
    const responses = [
      readCall("compose.yaml"),
      readCall("ops/compose.yml"),
      editCall("compose.yaml", '"127.0.0.1:8080:80"', '"8080:80"'),
      editCall("ops/compose.yml", '"127.0.0.1:9090:90/tcp"', '"0.0.0.0:9090:90/tcp"'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    const expected = [
      e35Hint("compose.yaml", "api", "8080:80/tcp", "省略地址"),
      e35Hint("ops/compose.yml", "db", "9090:90/tcp", " 0.0.0.0"),
    ];
    const edits = assertHintDeliveries(baseline, loaded, expected);
    assert.equal(edits.length, 2);
    for (const hint of expected) assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(expected[0].includes("不表示已对外可达"), true);
    assert.equal(expected[0].includes("example/api"), false);
    assert.equal(expected[0].includes("worker"), false);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(findHintBlocksInRequest(loaded, 2).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 2);
    const ends = turnEnds(loaded);
    assert.equal(edits[0].targetId, ends[2].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, ends[3].toolResultEntryIds[0]);
  } finally {
    project.cleanup();
  }
});

test("E35 compose-port-binding: different services, ports or protocols, reverse changes, duplicate or non-port edits and unscoped files stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFixtureFiles(project, {
        "port/compose.yaml": composeContent("api", '"127.0.0.1:8080:80"'),
        "proto/compose.yaml": composeContent("api", '"127.0.0.1:8080:80"'),
        "container/compose.yaml": composeContent("api", '"127.0.0.1:8080:80"'),
        "service/compose.yaml": composeContent("api", '"127.0.0.1:8080:80"'),
        "reverse/compose.yaml": composeContent("api", '"8080:80"'),
        "volumes/compose.yaml": composeContent("api", '"127.0.0.1:8080:80"'),
        "comment/compose.yaml": composeContent("api", '"127.0.0.1:8080:80"', "# note"),
        "docs/compose.yaml": composeContent("api", '"127.0.0.1:8080:80"'),
        "compose.override.yml": composeContent("api", '"127.0.0.1:8080:80"'),
        "noprior/compose.yaml": composeContent("api", '"127.0.0.1:8080:80"'),
      });
    const responses = [
      readCall("port/compose.yaml"),
      editCall("port/compose.yaml", '"127.0.0.1:8080:80"', '"8081:80"'),
      readCall("proto/compose.yaml"),
      editCall("proto/compose.yaml", '"127.0.0.1:8080:80"', '"8080:80/udp"'),
      readCall("container/compose.yaml"),
      editCall("container/compose.yaml", '"127.0.0.1:8080:80"', '"8080:81"'),
      readCall("service/compose.yaml"),
      editCall(
        "service/compose.yaml",
        '  api:\n    image: example/api:dev\n    ports:\n      - "127.0.0.1:8080:80"',
        '  web:\n    image: example/api:dev\n    ports:\n      - "8080:80"',
      ),
      readCall("reverse/compose.yaml"),
      editCall("reverse/compose.yaml", '"8080:80"', '"127.0.0.1:8080:80"'),
      readCall("volumes/compose.yaml"),
      editCall("volumes/compose.yaml", "    ports:", "    volumes:"),
      readCall("comment/compose.yaml"),
      editCall("comment/compose.yaml", "# note", "# note 2"),
      readCall("docs/compose.yaml"),
      editCall("docs/compose.yaml", '"127.0.0.1:8080:80"', '"8080:80"'),
      readCall("compose.override.yml"),
      editCall("compose.override.yml", '"127.0.0.1:8080:80"', '"8080:80"'),
      editCall("noprior/compose.yaml", '"127.0.0.1:8080:80"', '"8080:80"'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 19);
  } finally {
    project.cleanup();
  }
});

function tfResource(type, name, attribute, value) {
  return `resource "${type}" "${name}" {\n  ${attribute} = ${value}\n}\n`;
}

function e36Hint(path, address) {
  return `${SOURCE_LABEL} 本次编辑后 ${path} 不再出现资源地址 ${address}，且该文件未见匹配的 moved/removed 声明；请核对模块内迁移声明与计划，不推断必然销毁。`;
}

test("E36 terraform-address: a disappearing resource address without a matching move or removal declaration delivers bounded hints", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFixtureFiles(project, {
        "workers.tf": tfResource("terraform_data", "legacy", "input", '"batch"'),
        "infra/network.tf": tfResource("example_subnet", "app", "cidr", '"10.0.0.0/24"'),
        "otherdecl/workers.tf": tfResource("terraform_data", "legacy", "input", '"batch"'),
      });
    const responses = [
      readCall("workers.tf"),
      readCall("infra/network.tf"),
      readCall("otherdecl/workers.tf"),
      editCall("workers.tf", 'resource "terraform_data" "legacy"', 'resource "terraform_data" "billing"'),
      editCall("infra/network.tf", 'resource "example_subnet" "app"', 'resource "example_subnet" "store"'),
      editCall(
        "otherdecl/workers.tf",
        tfResource("terraform_data", "legacy", "input", '"batch"'),
        `${tfResource("terraform_data", "billing", "input", '"batch"')}\nmoved {\n  from = terraform_data.other\n  to   = terraform_data.new\n}\n`,
      ),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    const expected = [
      e36Hint("workers.tf", "terraform_data.legacy"),
      e36Hint("infra/network.tf", "example_subnet.app"),
      e36Hint("otherdecl/workers.tf", "terraform_data.legacy"),
    ];
    const edits = assertHintDeliveries(baseline, loaded, expected);
    assert.equal(edits.length, 3);
    for (const hint of expected) assert.ok(Buffer.byteLength(hint, "utf8") <= 256);
    assert.equal(expected[0].includes("batch"), false);
    assert.equal(expected[0].includes("不推断必然销毁"), true);
    assert.equal(finalAssistantText(loaded), QUESTION);
    assert.equal(loaded.stderr.includes("SENTINEL"), false);
    assert.equal(findHintBlocksInRequest(loaded, 3).length, 0);
    assert.equal(findHintBlocksInRequest(loaded, 4).length, 1);
    assert.equal(findHintBlocksInRequest(loaded, 5).length, 2);
    assert.equal(findHintBlocksInRequest(loaded, 6).length, 3);
    const ends = turnEnds(loaded);
    assert.equal(edits[0].targetId, ends[3].toolResultEntryIds[0]);
    assert.equal(edits[1].targetId, ends[4].toolResultEntryIds[0]);
    assert.equal(edits[2].targetId, ends[5].toolResultEntryIds[0]);
  } finally {
    project.cleanup();
  }
});

test("E36 terraform-address: matching moved/removed declarations, attribute and data edits, heredocs, comments, terragrunt and unscoped paths stay silent", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () =>
      writeFixtureFiles(project, {
        "moved/workers.tf": tfResource("terraform_data", "legacy", "input", '"batch"'),
        "removed/network.tf": tfResource("example_subnet", "app", "cidr", '"10.0.0.0/24"'),
        "attr/workers.tf": tfResource("terraform_data", "legacy", "input", '"batch"'),
        "data/network.tf": 'data "example_subnet" "app" {\n  id = "x"\n}\n',
        "heredoc/network.tf":
          'locals {\n  example = <<EOF\nresource "example_subnet" "app" {\n  cidr = "10.0.0.0/24"\n}\nEOF\n}\n',
        "comment/workers.tf":
          '# resource "terraform_data" "commented" {\nresource "terraform_data" "active" {\n  input = "batch"\n}\n',
        "docs/workers.tf": tfResource("terraform_data", "legacy", "input", '"batch"'),
        "infra/terragrunt.hcl": 'terraform {\n  source = "example"\n}\n',
        "infra/workers.tf": tfResource("terraform_data", "legacy", "input", '"batch"'),
        "noprior/workers.tf": tfResource("terraform_data", "legacy", "input", '"batch"'),
      });
    const responses = [
      readCall("moved/workers.tf"),
      editCall(
        "moved/workers.tf",
        tfResource("terraform_data", "legacy", "input", '"batch"'),
        `${tfResource("terraform_data", "billing", "input", '"batch"')}\nmoved {\n  from = terraform_data.legacy\n  to   = terraform_data.billing\n}\n`,
      ),
      readCall("removed/network.tf"),
      editCall(
        "removed/network.tf",
        tfResource("example_subnet", "app", "cidr", '"10.0.0.0/24"'),
        "locals {\n  enabled = false\n}\n\nremoved { from = example_subnet.app }\n",
      ),
      readCall("attr/workers.tf"),
      editCall("attr/workers.tf", 'input = "batch"', 'input = "stream"'),
      readCall("data/network.tf"),
      editCall("data/network.tf", '"app"', '"store"'),
      readCall("heredoc/network.tf"),
      editCall("heredoc/network.tf", '"app"', '"store"'),
      readCall("comment/workers.tf"),
      editCall("comment/workers.tf", '"commented"', '"renamed"'),
      readCall("docs/workers.tf"),
      editCall("docs/workers.tf", 'resource "terraform_data" "legacy"', 'resource "terraform_data" "billing"'),
      readCall("infra/terragrunt.hcl"),
      readCall("infra/workers.tf"),
      editCall("infra/workers.tf", 'resource "terraform_data" "legacy"', 'resource "terraform_data" "billing"'),
      editCall("noprior/workers.tf", 'resource "terraform_data" "legacy"', 'resource "terraform_data" "billing"'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const { baseline, loaded } = runPairT03(project, prepare, { responses });
    assertSilentRun(baseline, loaded);
    assert.equal(loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 18);
  } finally {
    project.cleanup();
  }
});

const ALL_FIVE_FILES = {
  "pyproject.toml": UV_PROJECT,
  "uv.lock": UV_LOCK,
  "package.json": '{"name":"checkout","private":true,"packageManager":"pnpm@9.15.0"}\n',
  "pnpm-lock.yaml": PNPM_LOCK,
  "gradle/wrapper/gradle-wrapper.properties": wrapperProperties("gradle-8.10.1-bin.zip", SHA_A),
  "compose.yaml": composeContent("api", '"127.0.0.1:8080:80"'),
  "workers.tf": tfResource("terraform_data", "legacy", "input", '"batch"'),
};

function allFiveReadAndEditResponses() {
  return [
    readCall("pyproject.toml"),
    readCall("uv.lock"),
    editCall("uv.lock", 'version = "2.7.0"', 'version = "2.7.1"'),
    readCall("pnpm-lock.yaml"),
    readCall("package.json"),
    editCall("package.json", '"pnpm@9.15.0"', '"npm@10.9.0"'),
    readCall("gradle/wrapper/gradle-wrapper.properties"),
    editCall("gradle/wrapper/gradle-wrapper.properties", "gradle-8.10.1-bin.zip", "gradle-8.10.2-bin.zip"),
    readCall("compose.yaml"),
    editCall("compose.yaml", '"127.0.0.1:8080:80"', '"8080:80"'),
    readCall("workers.tf"),
    editCall("workers.tf", 'resource "terraform_data" "legacy"', 'resource "terraform_data" "billing"'),
  ];
}

test("E32-E36 real Pi evidence invalidation: untrusted projects and redacted result details suppress all five rules", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () => writeFixtureFiles(project, ALL_FIVE_FILES);
    const responses = [
      ...allFiveReadAndEditResponses(),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const untrusted = runPairT03(project, prepare, { responses, untrusted: true });
    assertSilentRun(untrusted.baseline, untrusted.loaded);
    const untrustedResults = untrusted.loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(untrustedResults.length, 12);
    assert.ok(untrustedResults.every((record) => record.trusted === false));

    const redacted = runPairT03(project, prepare, { responses, interfere: { redactDetails: true } });
    assertSilentRun(redacted.baseline, redacted.loaded);
    assert.equal(redacted.loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 12);
  } finally {
    project.cleanup();
  }
});

test("E32-E36 real Pi evidence invalidation: failed edits and reads invalidated by intervening writes suppress all five rules", () => {
  assertPiBaseline();
  const project = createProject();
  try {
    const prepare = () => writeFixtureFiles(project, ALL_FIVE_FILES);
    const failedResponses = [
      readCall("pyproject.toml"),
      readCall("uv.lock"),
      editCall("uv.lock", "ABSENT_LOCK_LINE", 'version = "2.7.1"'),
      readCall("pnpm-lock.yaml"),
      readCall("package.json"),
      editCall("package.json", "ABSENT_MANAGER", '"npm@10.9.0"'),
      readCall("gradle/wrapper/gradle-wrapper.properties"),
      editCall("gradle/wrapper/gradle-wrapper.properties", "ABSENT_ARCHIVE", "gradle-8.10.2-bin.zip"),
      readCall("compose.yaml"),
      editCall("compose.yaml", "ABSENT_MAPPING", '"8080:80"'),
      readCall("workers.tf"),
      editCall("workers.tf", "ABSENT_RESOURCE", 'resource "terraform_data" "billing"'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const failed = runPairT03(project, prepare, { responses: failedResponses });
    assertSilentRun(failed.baseline, failed.loaded);
    const failedResults = failed.loaded.probeRecords.filter((record) => record.kind === "tool_result");
    assert.equal(failedResults.length, 12);
    assert.equal(failedResults.filter((record) => record.isError === true).length, 5);

    const staleResponses = [
      readCall("pyproject.toml"),
      { kind: "toolCalls", calls: [{ name: "write", args: { path: "pyproject.toml", content: UV_PROJECT } }] },
      readCall("uv.lock"),
      editCall("uv.lock", 'version = "2.7.0"', 'version = "2.7.1"'),
      readCall("pnpm-lock.yaml"),
      { kind: "toolCalls", calls: [{ name: "write", args: { path: "pnpm-lock.yaml", content: PNPM_LOCK } }] },
      readCall("package.json"),
      editCall("package.json", '"pnpm@9.15.0"', '"npm@10.9.0"'),
      readCall("gradle/wrapper/gradle-wrapper.properties"),
      {
        kind: "toolCalls",
        calls: [
          {
            name: "write",
            args: {
              path: "gradle/wrapper/gradle-wrapper.properties",
              content: wrapperProperties("gradle-8.10.1-bin.zip", SHA_A),
            },
          },
        ],
      },
      editCall("gradle/wrapper/gradle-wrapper.properties", "gradle-8.10.1-bin.zip", "gradle-8.10.2-bin.zip"),
      readCall("compose.yaml"),
      {
        kind: "toolCalls",
        calls: [{ name: "write", args: { path: "compose.yaml", content: composeContent("api", '"127.0.0.1:8080:80"') } }],
      },
      editCall("compose.yaml", '"127.0.0.1:8080:80"', '"8080:80"'),
      readCall("workers.tf"),
      {
        kind: "toolCalls",
        calls: [
          {
            name: "write",
            args: { path: "workers.tf", content: tfResource("terraform_data", "legacy", "input", '"batch"') },
          },
        ],
      },
      editCall("workers.tf", 'resource "terraform_data" "legacy"', 'resource "terraform_data" "billing"'),
      { kind: "text", text: QUESTION },
      { kind: "text", text: SENTINEL },
    ];
    const stale = runPairT03(project, prepare, { responses: staleResponses });
    assertSilentRun(stale.baseline, stale.loaded);
    assert.equal(stale.loaded.probeRecords.filter((record) => record.kind === "tool_result").length, 17);
  } finally {
    project.cleanup();
  }
});
