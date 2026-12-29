import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { verifyOfflineSample } from "../eval/lib/offline-verify.mjs";
import { T27_CASES } from "./t27-cases.mjs";
import { repoRoot } from "./harness.mjs";

const RULES_DOC = join(repoRoot, "docs", "rules.md");
const ACCEPTANCE_DOC = join(repoRoot, "docs", "acceptance.md");
const COMPATIBILITY_DOC = join(repoRoot, "docs", "compatibility.md");
const EVALUATION_DOC = join(repoRoot, "docs", "evaluation.md");
const DECISIONS_PATH = join(repoRoot, "tests", "fixtures", "t28-default-decisions.json");
const T27_ACTUAL_PATH = join(repoRoot, "tests", "fixtures", "t27-acceptance-actual.json");

const BASE_BLOCKERS = [
  "real-model-evaluation-not-authorized",
  "budget-not-approved",
  "sample-size-not-approved",
  "minimum-meaningful-gain-not-approved",
  "cost-cap-not-approved",
];

const COMPATIBILITY_LIMIT_CODES = [
  "billion-context-bash-param-injection",
  "pi-edit-param-normalization",
  "pi-lens-edit-mismatch-preemption",
];

const GLOBAL_COMPATIBILITY_LIMIT_CODES = [
  "pi-lens-lens-first-boundary-proposal",
  "pi-lens-offline-auto-install",
];

function selectedDocRows() {
  const text = readFileSync(RULES_DOC, "utf8");
  return [...text.matchAll(/^\| ([FRESX]) \| ([a-z0-9-]+) \| `([a-z0-9-]+)` \|/gm)]
    .filter((match) => "FRE".includes(match[1]))
    .map((match) => ({ group: match[1], source: match[2], upstreamId: match[3] }));
}

function expectedCompatibilityLimits(ruleId) {
  const rule = T27_CASES.find((candidate) => candidate.id === ruleId);
  assert.ok(rule, `missing T27 case for ${ruleId}`);
  const kinds = new Set((rule.hit.turns ?? []).map((turn) => turn.kind));
  const limits = [];
  if (kinds.has("bash") || kinds.has("bash-timeout")) {
    limits.push("billion-context-bash-param-injection");
  }
  if (kinds.has("edit") || kinds.has("edit-fail")) {
    limits.push("pi-edit-param-normalization");
  }
  if (ruleId === "R01") limits.push("pi-lens-edit-mismatch-preemption");
  return limits;
}

function loadDecisions() {
  return JSON.parse(readFileSync(DECISIONS_PATH, "utf8"));
}

test("T28 default decisions cover all 79 IDs with engineering pass, compatibility evidence and pending-verification status", () => {
  const docRows = selectedDocRows();
  const docIds = docRows.map((row) => row.upstreamId);
  assert.equal(docIds.length, 79, `docs/rules.md must select 79 IDs, got ${docIds.length}`);
  assert.equal(new Set(docIds).size, 79, "selected IDs must be unique");
  assert.deepEqual(
    ["F", "R", "E"].map((group) => docRows.filter((row) => row.group === group).length),
    [24, 9, 46],
    "selected group counts must be 24 F + 9 R + 46 E",
  );

  const decisions = loadDecisions();
  assert.equal(decisions.schemaVersion, 1);
  assert.equal(decisions.ticket, "T28");
  assert.equal(decisions.issue, 29);

  const provenance = decisions.provenance;
  assert.equal(provenance.kind, "offline-engineering-decision");
  assert.equal(provenance.realModelResults, "not-run");
  assert.equal(provenance.benefitClaimed, false);
  assert.equal(provenance.defaultReleaseApproved, false);
  assert.equal(provenance.paidRequestsRun, false);
  assert.equal(provenance.externalModelsCalled, false);

  const authorization = decisions.authorization.realModelEvaluation;
  assert.equal(authorization.authorized, false);
  assert.equal(authorization.costApproved, false);
  assert.equal(authorization.sampleSizeApproved, false);
  assert.equal(authorization.minimumMeaningfulGainApproved, false);
  assert.equal(authorization.costCapApproved, false);
  for (const blocker of BASE_BLOCKERS) {
    assert.ok(authorization.blockers.includes(blocker), `authorization must list ${blocker}`);
  }

  assert.deepEqual(Object.keys(decisions.groups), ["baseline", "a33", "b79"]);
  assert.deepEqual(
    {
      baseline: [decisions.groups.baseline.rules, decisions.groups.baseline.ruleGroups],
      a33: [decisions.groups.a33.rules, decisions.groups.a33.ruleGroups],
      b79: [decisions.groups.b79.rules, decisions.groups.b79.ruleGroups],
    },
    {
      baseline: [0, []],
      a33: [33, ["F", "R"]],
      b79: [79, ["F", "R", "E"]],
    },
  );
  for (const group of Object.values(decisions.groups)) {
    assert.equal(group.evaluationOnly, true, "evaluation groups must not be user configuration");
  }

  assert.equal(decisions.offlineEvaluation.command, "node eval/cli.mjs verify");
  assert.equal(decisions.offlineEvaluation.sample, "eval/samples/known-answer.json");
  assert.equal(decisions.offlineEvaluation.provenanceKind, "offline-synthetic-fixture");
  assert.equal(decisions.offlineEvaluation.realModelResults, "not-run");
  assert.equal(decisions.offlineEvaluation.claimsNetBenefit, false);
  assert.deepEqual(decisions.offlineEvaluation.threeGroups, ["baseline", "a33", "b79"]);

  for (const code of COMPATIBILITY_LIMIT_CODES) {
    assert.ok(decisions.compatibilityLimits[code], `missing compatibility limit ${code}`);
    assert.match(decisions.compatibilityLimits[code].docReference, /docs\/compatibility\.md/);
  }
  for (const code of GLOBAL_COMPATIBILITY_LIMIT_CODES) {
    assert.ok(decisions.globalCompatibilityLimits[code], `missing global compatibility limit ${code}`);
    assert.match(decisions.globalCompatibilityLimits[code].docReference, /docs\/compatibility\.md/);
  }

  const compatibilityText = readFileSync(COMPATIBILITY_DOC, "utf8");
  for (const phrase of [
    "兼容性限制与不兼容项汇总",
    "billion-context 0.1.219",
    "pi-lens 4.9.0",
    "前置拦截",
    "PI_LENS_DISABLE_LSP_INSTALL=1",
    "规范化",
  ]) {
    assert.ok(compatibilityText.includes(phrase), `docs/compatibility.md must document ${phrase}`);
  }

  const acceptanceText = readFileSync(ACCEPTANCE_DOC, "utf8");
  const actual = JSON.parse(readFileSync(T27_ACTUAL_PATH, "utf8"));
  assert.equal(decisions.rules.length, 79);
  const ruleIds = decisions.rules.map((rule) => rule.id);
  assert.equal(new Set(ruleIds).size, 79, "decision rule IDs must be unique");
  assert.deepEqual(ruleIds.slice().sort(), T27_CASES.map((rule) => rule.id).sort());
  assert.deepEqual(
    decisions.rules.map((rule) => rule.upstreamId).sort(),
    docIds.slice().sort(),
    "decision upstream IDs must match docs/rules.md selected IDs",
  );
  assert.deepEqual(
    ["F", "R", "E"].map((group) => decisions.rules.filter((rule) => rule.group === group).length),
    [24, 9, 46],
    "decision group counts must be 24 F + 9 R + 46 E",
  );

  for (const rule of decisions.rules) {
    const docRow = docRows.find((row) => row.upstreamId === rule.upstreamId);
    assert.ok(docRow, `${rule.id}: upstream ID must exist in docs/rules.md`);
    assert.equal(docRow.group, rule.group, `${rule.id}: group must match docs/rules.md`);
    assert.equal(
      rule.evaluationGroup,
      rule.group === "E" ? "b79" : "a33",
      `${rule.id}: evaluation group must map F/R to a33 and E to b79`,
    );

    assert.equal(rule.engineering.status, "pass", `${rule.id}: engineering result must be pass`);
    assert.equal(rule.engineering.evidence, `docs/acceptance.md（${rule.id} 行）`);
    assert.deepEqual(rule.engineering.behaviorChecks, ["hit", "silent", "invalid"]);
    assert.equal(
      rule.engineering.actualResults,
      `tests/fixtures/t27-acceptance-actual.json（rules.${rule.id}）`,
    );
    assert.ok(
      acceptanceText.includes(`| ${rule.id} | \`${rule.upstreamId}\` |`),
      `${rule.id}: docs/acceptance.md must list the rule`,
    );
    const acceptanceRow = acceptanceText
      .split("\n")
      .find((line) => line.startsWith(`| ${rule.id} | \`${rule.upstreamId}\` |`));
    assert.ok(acceptanceRow?.includes("通过"), `${rule.id}: docs/acceptance.md row must record pass`);

    const actualRule = actual.rules[rule.id];
    assert.ok(actualRule, `${rule.id}: missing T27 actual result`);
    assert.equal(actualRule.upstreamId, rule.upstreamId);
    assert.equal(actualRule.hit.delivered, true, `${rule.id}: hit must deliver`);
    assert.equal(actualRule.silent.delivered, false, `${rule.id}: adjacent silent must not deliver`);
    assert.equal(actualRule.invalid.delivered, false, `${rule.id}: invalid evidence must not deliver`);

    const expectedLimits = expectedCompatibilityLimits(rule.id);
    assert.deepEqual(rule.compatibility.limits, expectedLimits, `${rule.id}: compatibility limits`);
    assert.equal(rule.compatibility.evidence, "docs/compatibility.md");
    assert.equal(
      rule.compatibility.status,
      expectedLimits.length > 0 ? "verified-offline-with-limits" : "verified-offline",
    );
    for (const limit of expectedLimits) {
      assert.ok(COMPATIBILITY_LIMIT_CODES.includes(limit), `${rule.id}: unknown limit ${limit}`);
    }

    assert.equal(rule.defaultEnable.status, "pending-verification", `${rule.id}: must be pending verification`);
    assert.equal(rule.defaultEnable.approved, false, `${rule.id}: must not be approved`);
    for (const blocker of BASE_BLOCKERS) {
      assert.ok(rule.defaultEnable.blockers.includes(blocker), `${rule.id}: missing blocker ${blocker}`);
    }
    for (const limit of expectedLimits) {
      assert.ok(
        rule.defaultEnable.blockers.includes(`compatibility-${limit}`),
        `${rule.id}: missing compatibility blocker for ${limit}`,
      );
    }
  }

  const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  assert.deepEqual(packageJson.pi, { extensions: ["./extensions/pi-modulator.ts"] });
});

test("T28 offline three-group evaluation reproduces isolation, independent scoring and report without benefit claims", () => {
  const result = verifyOfflineSample();
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.ok(result.assertions >= 270, `expected at least 270 assertions, got ${result.assertions}`);

  const { report } = result;
  assert.equal(report.provenance.kind, "offline-synthetic-fixture");
  assert.equal(report.provenance.realModelResults, "not-run");
  assert.deepEqual(Object.keys(report.groupDefinitions), ["baseline", "a33", "b79"]);
  assert.deepEqual(
    {
      baseline: [report.groupDefinitions.baseline.rules, report.groupDefinitions.baseline.ruleGroups],
      a33: [report.groupDefinitions.a33.rules, report.groupDefinitions.a33.ruleGroups],
      b79: [report.groupDefinitions.b79.rules, report.groupDefinitions.b79.ruleGroups],
    },
    {
      baseline: [0, []],
      a33: [33, ["F", "R"]],
      b79: [79, ["F", "R", "E"]],
    },
  );
  assert.deepEqual(report.manifest.holdout, {
    taskIds: ["event-consumer", "resource-release"],
    tuningTaskIds: ["cart-contract", "retry-idempotency", "pricing-rounding"],
  });
  assert.equal(report.manifest.randomOrder.seed, 20261229);
  assert.equal(report.manifest.permissions.paidModels, false);
  assert.equal(report.manifest.permissions.network, false);
  assert.equal(report.manifest.permissions.personalSessions, false);
  assert.equal(report.manifest.permissions.productionTelemetry, false);
  assert.equal(report.manifest.permissions.userConfigRead, false);
  assert.equal(report.manifest.inference.provider, "none-offline-scripted");
  for (const fixture of report.manifest.startingPoint.fixtures) {
    assert.match(fixture.fixtureDigest, /^[0-9a-f]{64}$/);
    assert.match(fixture.baseCommit, /^[0-9a-f]{40}$/);
  }

  const a33 = report.pairStats.all.a33;
  assert.equal(a33.validPairs, 4);
  assert.deepEqual(a33.counts, { rescued: 1, lost: 1, bothPass: 1, bothFail: 1 });
  assert.equal(a33.passRate.difference, 0);
  assert.deepEqual(
    a33.excludedPairs.map((pair) => [pair.taskId, pair.reason, pair.experimentReason]),
    [["pricing-rounding", "experiment-interrupted", "request-budget-exhausted"]],
  );

  const b79 = report.pairStats.all.b79;
  assert.equal(b79.validPairs, 4);
  assert.deepEqual(b79.counts, { rescued: 1, lost: 1, bothPass: 1, bothFail: 1 });
  assert.equal(b79.passRate.difference, 0);
  assert.deepEqual(
    b79.excludedPairs.map((pair) => [pair.taskId, pair.reason, pair.experimentReason]),
    [["pricing-rounding", "experiment-invalid", "workspace-missing"]],
  );

  const incremental = report.incrementalPairStats.all.b79_vs_a33;
  assert.equal(incremental.validPairs, 4);
  assert.deepEqual(incremental.counts, { rescued: 2, lost: 2, bothPass: 0, bothFail: 0 });
  assert.equal(incremental.passRate.difference, 0);
  assert.deepEqual(
    incremental.excludedPairs.map((pair) => [pair.taskId, pair.reason, pair.experimentReason]),
    [["pricing-rounding", "baseline-interrupted", "workspace-missing"]],
  );

  assert.deepEqual(report.excluded, {
    interrupted: [{ taskId: "pricing-rounding", group: "a33", reason: "request-budget-exhausted" }],
    invalid: [{ taskId: "pricing-rounding", group: "b79", reason: "workspace-missing" }],
  });
  assert.deepEqual(Object.keys(report.strata), ["triggerMode", "role", "extensionLoaded"]);
  assert.equal(report.metrics.byGroup.baseline.runCount, 5);
  assert.equal(report.metrics.byGroup.a33.runCount, 5);
  assert.equal(report.metrics.byGroup.b79.runCount, 5);
});

test("T28 evaluation document records the real-model protocol, pending status and per-ID decision table", () => {
  const evaluationText = readFileSync(EVALUATION_DOC, "utf8");
  const decisions = loadDecisions();
  const docRows = [...evaluationText.matchAll(/^\| ([FRE]\d{2}) \| `([a-z0-9-]+)` \|/gm)].map((match) => ({
    id: match[1],
    upstreamId: match[2],
    line: match[0],
  }));
  assert.equal(docRows.length, 79, `docs/evaluation.md must list 79 decision rows, got ${docRows.length}`);

  for (const rule of decisions.rules) {
    const row = docRows.find((candidate) => candidate.id === rule.id);
    assert.ok(row, `${rule.id}: missing decision row in docs/evaluation.md`);
    assert.equal(row.upstreamId, rule.upstreamId);
    const line = evaluationText.split("\n").find((candidate) => candidate.startsWith(`| ${rule.id} |`));
    assert.ok(line?.includes("docs/acceptance.md"), `${rule.id}: row must cite docs/acceptance.md`);
    assert.ok(line?.includes("docs/compatibility.md"), `${rule.id}: row must cite docs/compatibility.md`);
    assert.ok(line?.includes("通过"), `${rule.id}: row must record engineering pass`);
    assert.ok(line?.includes("待验证"), `${rule.id}: row must record pending verification`);
    if (rule.compatibility.limits.length > 0) {
      assert.ok(line?.includes("含兼容性阻碍"), `${rule.id}: row must record compatibility blocker`);
    }
  }

  const requiredPhrases = [
    "三组只用于评测",
    "用户配置、开关或命令",
    "offline-synthetic-fixture",
    'realModelResults = "not-run"',
    "node eval/cli.mjs verify",
    "node --test eval/test/",
    "node --test tests/t28-evaluation.test.mjs",
    "固定",
    "模型路线",
    "推理设置",
    "仓库起点",
    "权限",
    "现有插件",
    "预算",
    "随机交换组别顺序",
    "留出未调参样本",
    "普通修复",
    "服务端与客户端联调",
    "事件消费",
    "重复请求",
    "资源复用",
    "全部有效配对任务中，独立行为通过且无回归的比例",
    "包含未触发任务",
    "救回",
    "丢失",
    "同过",
    "同败",
    "不确定性",
    "中断原因",
    "自然触发",
    "强制触发",
    "主会话",
    "worker",
    "实际加载",
    "缺证",
    "退化",
    "人工纠正",
    "费用",
    "延迟",
    "逐组或逐项",
    "最终候选组合",
    "重跑整包对照",
    "零违规",
    "增益可信",
    "成本达标",
    "待验证",
    "未授权",
    "不运行任何付费请求",
    "不调用外部模型",
    "不宣称提质或净收益",
    "不批准默认发布",
    "不自动安装、发布或修改用户配置",
    "费用、样本量、最小有意义增益和成本上限",
  ];
  for (const phrase of requiredPhrases) {
    assert.ok(evaluationText.includes(phrase), `docs/evaluation.md must include ${JSON.stringify(phrase)}`);
  }

  assert.equal(decisions.provenance.realModelResults, "not-run");
  assert.equal(decisions.provenance.benefitClaimed, false);
  assert.equal(decisions.provenance.defaultReleaseApproved, false);
  assert.ok(
    decisions.rules.every(
      (rule) => rule.defaultEnable.status === "pending-verification" && rule.defaultEnable.approved === false,
    ),
    "no rule may be approved for default release without authorized real-model results",
  );
});
