# 独立交付质量评测（离线样例与工具）

本目录实现 T02（GitHub Issue #3）的离线评测工具与自建样例。它用**隔离的任务/对照工作区 + 独立行为检查脚本 + 合成已知答案**校验「能否独立判定交付是否修好目标行为且未破坏既有行为」这一评测口径。

范围与边界：

- 不依赖、不加载扩展实现，不加载 `/data/modulator` 的上游入口、引擎或适配器；不调用真实推理服务或付费模型。
- 不读取个人会话、凭据或用户配置；不引入生产遥测。子进程使用最小化环境变量并重定向 Git 配置。
- 所有样例均为自建脱敏材料；离线样例中的 usage/trigger 数值是**合成测试输入**，用于验证统计与未知值处理，**不是真实模型成绩**，也不证明 pi-modulator 的效果。报告始终记录 `provenance.kind = "offline-synthetic-fixture"` 与 `provenance.realModelResults = "not-run"`。
- 真实效果评测需要在另行确认费用、样本量、最小有意义增益与成本上限后接入真实运行器；本目录只提供可复用的评分、配对统计、分层统计与 manifest 记录缝。

## 复现命令

需要 Node.js（本仓库验证环境 v26.15.0）和 `git`，无第三方依赖。以下命令均可在仓库根目录直接运行：

```sh
# 1. 全部自动断言（单元 + 集成 + CLI 端到端）
node --test eval/test/

# 2. 运行离线已知答案校验（失败时退出码非 0；输出 JSON）
node eval/cli.mjs verify

# 3. 独立评分一个已有工作区
node eval/cli.mjs score --task cart-contract --workspace <workspace-dir>

# 4. 从同一仓库起点生成彼此隔离的任务/对照工作区
node eval/cli.mjs workspaces --task cart-contract --out <dir> \
  --labels control,task --variants control=base,task=fixed

# 5. 帮助
node eval/cli.mjs help
```

`verify` 默认在临时目录生成工作区并在结束后清理；`--work-root <dir>` 可保留现场以便排查。

## 目录结构

```text
eval/
  cli.mjs                         命令入口（verify / score / workspaces / help）
  README.md                       本说明
  lib/
    workspace.mjs                 同一仓库起点 → 隔离工作区；fixture 摘要与固定起点提交
    scoring.mjs                   工作区独立行为评分；本地 node --test 仅作旁路观测
    pair-stats.mjs                配对统计、Wilson/Clopper-Pearson 区间与精确 McNemar 检验
    metrics.mjs                   请求/token/成本/缓存/延迟/人工纠正/重复失败/触发统计与 UNKNOWN 语义
    manifest.mjs                  起点、权限、推理设置、预算、随机分组顺序与留出集
    report.mjs                    汇总报告：all/holdout/tuning 配对统计、分层、指标与排除清单
    assertions.mjs                离线校验的断言收集与比较工具
    known-answer-checks.mjs       已知答案断言：结果、配对、排除、未触发、分层与指标
    offline-verify.mjs            离线样例端到端校验（自动断言）
  fixtures/
    tasks.mjs                     自建任务与行为检查脚本清单；tuning/holdout 划分
    tasks/<task>/base/...         任务起点文件（自建脱敏）
    tasks/<task>/variants/<v>/... 变体叠加文件（在起点提交之上覆盖）
    checks/<task>/<check>.mjs     与工作区独立的行为检查脚本
  samples/known-answer.json       离线样例运行记录、可复现 manifest 与合成已知答案
  test/*.test.mjs                 使用 node:test 的自动断言
```

## 工作区生成与评分缝

### 隔离工作区

`materializeWorkspace` / `createIsolatedWorkspaces`：

- 从 `fixtures/tasks/<task>/base` 复制出独立目录，各自 `git init` 并提交为固定起点提交（固定作者、时间、禁用签名与全局配置）。同一任务的多个工作区共享相同 `startingCommit` 与 `fixtureDigest`（sha256），验证起点可复现。
- 每个工作区有独立 `.git`、独立临时 `home` 和 `session` 目录（位于输出根目录 `.eval/` 下，不写入仓库）；互不共享可写状态。
- 变体作为起点提交之上的工作区覆盖（类似模型完成后的最终工作区），`git status` 可见改动；未知变体、重复/越界标签和已存在目录会直接报错。
- `fixtureDigest` 只覆盖 base 文件，不把变体混入起点标识。

### 独立行为评分

`scoreWorkspace({ workspaceDir, checks, timeoutMs, homeDir })`：

- 每个行为检查脚本由独立 Node 进程执行，参数为工作区路径（同时提供 `EVAL_WORKSPACE`），工作目录为工作区；退出码 0 为通过，非 0 为行为失败。
- 脚本拥有自己的断言与已知期望值，**不读取模型最终回复、不读取提示命中数、不信任工作区内的本地测试绿灯**。`runLocalTests` 只额外记录本地 `node --test` 是否通过，供区分「本地检查通过但消费方失败」。
- 超时、信号、工作区缺失、检查脚本缺失或启动失败返回 `status: "invalid"` 及原因，不会静默当作通过或失败。
- 评分进程环境只保留最小必需变量（`PATH`、locale、`TZ`、`EVAL_WORKSPACE`），不继承用户配置变量。

### 后续扩展实现接入

- 真实运行器只需产出**最终工作区目录**与一条运行记录，然后调用 `scoreWorkspace`（或 `node eval/cli.mjs score`）即可得到独立行为结果；工作区不必由本工具生成，也不要求安装扩展或真实模型参与评分。
- 组别只是评测脚本内部划分：`baseline`（0 项）、`a33`（F+R 共 33 项）、`b79`（F+R+E 共 79 项）。它们对应 `samples/known-answer.json` 的 `groups` 元数据；**不是**扩展的用户配置、开关或命令。
- 新增任务：在 `fixtures/tasks/<id>/base` 放自建起点，在 `variants/<v>` 放变体覆盖，在 `fixtures/checks/<id>/` 放行为检查脚本，并在 `fixtures/tasks.mjs` 注册 `split`（`tuning`/`holdout`）与 `variants`。

运行记录字段（报告与校验的输入契约）：

| 字段 | 含义 |
|---|---|
| `taskId` | 任务 ID |
| `group` | `baseline` / `a33` / `b79`（评测内部分组） |
| `status` | `completed` / `interrupted` / `invalid` |
| `reason` | 非 `completed` 时的原因，例如 `request-budget-exhausted`、`workspace-missing` |
| `variant` | `completed` 运行对应的工作区变体 |
| `metadata` | 分层字段：`role`（`main`/`worker`）、`extensionLoaded`（布尔）、`triggerMode`（`natural`/`forced`/`not-applicable`） |
| `usage` | `requests`、`inputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`costUsd`、`latencyMs`、`manualCorrections`、`repeatedFailures` |
| `observed` | `triggerCount`、`suppressedMissingEvidence`、`suppressedBudget`、`duplicateDiagnostics`、`equivalentHints`、`unfixedDefects` |

缺失、未观测或不适用值写为 `"unknown"`（或省略字段），统计会记作未知计数，不会补成 0。

## 离线样例覆盖

样例共 5 个自建任务、15 条运行记录（`tuning` 3 个、`holdout` 2 个：`event-consumer`、`resource-release`）：

| 任务 | 划分 | 变体 | 样例用途 |
|---|---|---|---|
| `cart-contract` | tuning | `base` / `target-only` / `fixed` / `regression` | 响应字段改名；`target-only` 本地测试通过但消费方检查失败；`regression` 丢失既有 `currency` 字段 |
| `retry-idempotency` | tuning | `base` / `fixed` / `regression` | 重试重复写入；`regression` 吞掉异常 |
| `event-consumer` | holdout | `base` / `target-only` / `fixed` | 事件载荷改名；订阅方仍读旧字段 |
| `resource-release` | holdout | `base` / `fixed` | 缓存命中路径释放锁遗漏 |
| `pricing-rounding` | tuning | `base` | 提供中断/无效运行的基线起点 |

已知答案同时校验：修复（`fixed` 通过）、引入回归（`regression` 仅回归检查失败）、本地检查通过但消费方失败（`localGreenConsumerFailures` 中本地 `node --test` 通过而独立 `consumer` 检查失败）、各组均通过 / 均失败、未触发任务、中断（`request-budget-exhausted`）与无效（`workspace-missing`）运行及原因。

## 统计与报告口径

- **主指标**：所有有效配对任务中，实验组最终工作区通过独立行为验收且既有行为无回归的比例。**有效配对包含未触发任务**（样例中 `a33`/`b79` 各含一个 `triggerCount = 0` 的有效配对）；不按触发与否、模型自报或提示命中数筛选分母。
- **配对分类**：对 `a33` 与 `b79` 分别相对 `baseline` 统计 `rescued`（救回）、`lost`（丢失）、`bothPass`（同过）、`bothFail`（同败）。`incrementalPairStats` 另给出相邻实验组 `b79_vs_a33` 的配对对照，用于比较「仅 33 项失败恢复」与「全部 79 项」的三组净收益；作用域同样为 `all` / `holdout` / `tuning`。
- **排除项**：`interrupted`、`invalid`、缺失运行/缺失评分均不进入有效配对，单独列出任务、组别与原因；不选择性丢弃失败。
- **不确定性**：各组通过率给出 Wilson 95% 区间；配对差值给出点估计与基于不一致对的精确条件 Clopper–Pearson 95% 区间（无不一致对时标为 `unknown` / `no-discordant-pairs`），并给出精确双侧 McNemar p 值。零有效配对时相关比率与区间为 `unknown`，不写作 0。
- **分报**：`pairStats` 分别输出 `all`、`holdout`、`tuning`；`strata` 按 `triggerMode`（自然/强制/不适用）、`role`（主会话/worker）、`extensionLoaded`（实际加载/未加载）逐组分开；缺失分层字段归入 `unknown`，不误当 `false`。
- **统计指标**：`metrics.overall` 与 `metrics.byGroup` 汇总请求、token、缓存、成本、延迟、人工纠正、重复失败、触发与抑制/重复诊断等；每项包含 `knownCount`、`unknownCount`、已知项 `sum`/`mean` 与 `complete`。全部未知时 `sum`/`mean` 为 `"unknown"`；已知 0 与未知明确区分。
- **可复现记录**：`manifest` 记录起点（每个 fixture 的 `fixtureDigest` 与 `baseCommit`）、权限标志、推理设置、预算、带种子的分组随机顺序（每个任务一组排列）与留出集划分。离线样例的推理/预算/权限字段为明确声明或 `"unknown"`，不伪造真实模型配置。

## 限制与未验证项

- 离线已知答案只能证明评分、排除、分层和统计实现正确，**不能证明真实模型交付质量提升**，也不能替代经授权的效果评测。
- 样例只覆盖自建 Node.js 小任务与本地模块行为检查，不代表所有语言或真实仓库；真实运行器需要为更复杂的任务提供自建/脱敏 fixture 与独立检查脚本。
- 未接入真实 Pi 会话、真实推理端点、用户会话目录、生产遥测或扩展实现；未验证真实环境中的成本、缓存与延迟数值（这些在离线样例中均为合成数据或 `unknown`）。
- 未修改或加载 `/data/modulator`；未读取 `/home` 下的用户配置与会话。
