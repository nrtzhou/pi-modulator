# 整包效果评测与默认集合决策（T28 · Issue #29）

本文件是 **T28** 的离线评测记录、真实模型评测协议与 79 项逐 ID 默认启用决策。它把整包规则验收（T27，[docs/acceptance.md](acceptance.md)）、兼容性验收（T26，[docs/compatibility.md](compatibility.md)）与独立交付评测（`eval/`）串联起来，并明确区分「工程通过」与「有证据支持的默认启用」。

**当前结论：只有离线工程验收结果，没有真实模型效果证据。** 本次未获费用、样本量、最小有意义增益和成本上限批准，因此没有运行任何付费请求、没有调用外部模型、没有宣称提质或净收益，也没有批准默认发布或修改任何用户配置。79 项默认启用状态全部是**待验证**。

## 1. 三组定义与边界

| 组 | 规则数 | 规则组 | 含义 |
|---|---:|---|---|
| `baseline` | 0 | 无 | 现有 Pi 1.12 + Matt 工作流 + 现有插件，不加载 `pi-modulator` |
| `a33` | 33 | F + R | 仅 33 项失败恢复（24 F + 9 R） |
| `b79` | 79 | F + R + E | 全部 79 项（24 F + 9 R + 46 E） |

- 三组只用于评测脚本、样例和报告，**不是** `pi-modulator` 的用户配置、开关或命令；`package.json` 的 `pi.extensions` 仍只有 `./extensions/pi-modulator.ts`，不新增 `/modulator`、环境开关或配置项。
- 本票不修改 `src/` 或 `extensions/` 运行时规则行为；`eval/` 只做离线评分与报告，不加载真实推理服务。
- 79 项分组数量以 [docs/rules.md](rules.md) 和 [docs/acceptance.md](acceptance.md) 为准：**24 F + 9 R + 46 E = 79**（F01–F24、R01–R09、E01–E46）。

## 2. 离线评测复现

需要 Node.js（仓库验证环境 v26.15.0）和 `git`，无第三方依赖。以下命令均在仓库根目录运行：

```sh
# 1. 离线三组选择、工作区隔离、独立评分、报告与合成已知答案校验（JSON 输出；失败退出码非 0）
node eval/cli.mjs verify

# 2. eval 工具全部自动断言（单元 + 集成 + CLI 端到端）
node --test eval/test/

# 3. 查看工作区生成、独立评分和帮助
node eval/cli.mjs workspaces --task cart-contract --out <dir> \
  --labels control,task --variants control=base,task=fixed
node eval/cli.mjs score --task cart-contract --workspace <workspace-dir>
node eval/cli.mjs help
```

### 2.1 本次实际离线结果

- `node eval/cli.mjs verify`：退出码 0，`ok: true`，`assertions: 270`，`errors: []`。
- `node --test eval/test/`：**39 pass / 0 fail / 0 skip**。
- 样例来源始终标记为 `provenance.kind = "offline-synthetic-fixture"`、`provenance.realModelResults = "not-run"`；样例中的 usage、触发次数和费用是**合成测试输入**，用于验证统计与未知值处理，不是真实模型成绩，也不证明 `pi-modulator` 的效果。
- 样例包含 5 个自建脱敏任务、15 条运行记录：`tuning` 为 `cart-contract`、`retry-idempotency`、`pricing-rounding`；`holdout` 为 `event-consumer`、`resource-release`。
- 工作区隔离：同一任务的多组工作区共享 `fixtureDigest`（sha256）与固定 `baseCommit`，各自拥有独立 `.git`、临时 `home` 和 `session` 目录；变体只作为起点提交之上的覆盖。`verify` 每次断言共享起点并清理临时目录。
- 独立评分：每个行为检查脚本由独立 Node 进程执行，退出码 0 才算通过；不读取模型回复、提示命中数或工作区内本地测试绿灯。`runLocalTests` 只作旁路观测，用于识别「本地检查通过但消费方失败」。
- 报告：`pairStats` 对 `all` / `holdout` / `tuning` 分别输出 `a33` 与 `b79` 相对 `baseline` 的配对统计；`incrementalPairStats` 输出 `b79_vs_a33` 对照；`metrics` 按总体和分组汇总请求、token、缓存、费用、延迟、人工纠正、重复失败、触发与抑制；`strata` 按 `triggerMode`（自然/强制/不适用）、`role`（主会话/worker）、`extensionLoaded`（实际加载）分层；`excluded` 单列中断和无效运行。
- `manifest` 记录固定起点、权限标志、推理设置、预算、带种子的随机组别顺序（seed `20261229`，每个任务一组排列）与留出集划分。

### 2.2 三组离线配对结果（合成已知答案，非真实成绩）

`scope = all` 的三组对照：

| 对照 | 有效配对 | 救回 | 丢失 | 同过 | 同败 | 基线通过率 | 实验组通过率 | 差值（95% 区间） | 精确 McNemar p | 排除 |
|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---|
| `a33` vs `baseline` | 4 | 1 | 1 | 1 | 1 | 0.5 | 0.5 | 0（-0.487 ~ 0.487） | 1 | `pricing-rounding`：`experiment-interrupted`（`request-budget-exhausted`） |
| `b79` vs `baseline` | 4 | 1 | 1 | 1 | 1 | 0.5 | 0.5 | 0（-0.487 ~ 0.487） | 1 | `pricing-rounding`：`experiment-invalid`（`workspace-missing`） |
| `b79` vs `a33`（增量 E） | 4 | 2 | 2 | 0 | 0 | 0.5 | 0.5 | 0（-0.865 ~ 0.865） | 1 | `pricing-rounding`：`baseline-interrupted`（实验侧 `workspace-missing`） |

- `holdout`：`a33` 有效配对 2（同过 1、同败 1，差值 0，无不一致对时区间标为 `unknown`）；`b79` 有效配对 2（救回 1、丢失 1，差值 0）；`b79_vs_a33` 救回 1、丢失 1。
- `tuning`：`a33` 有效配对 2（救回 1、丢失 1，排除 `pricing-rounding` 中断）；`b79` 有效配对 2（同过 1、同败 1，排除 `pricing-rounding` 无效）；`b79_vs_a33` 救回 1、丢失 1。
- 有效配对包含未触发任务：`a33` 的 `event-consumer`（`triggerCount = 0`）与 `b79` 的 `retry-idempotency`（`triggerCount = 0`）仍在分母中，不按触发筛选。
- 样例中三组差值均为 0、p 值为 1，**没有任何净收益证据**；它只说明离线工具、隔离、评分和统计口径可复现。

## 3. 工程验收与兼容性输入

- **规则工程验收（T27）**：从同一产品入口 `extensions/pi-modulator.ts` 运行，79 个唯一上游 ID 各验证命中、相邻静默、证据失效三类行为，共 **1938 个行为断言**（测试断言 ≥237）；79 项全部通过，实测结果见 `tests/fixtures/t27-acceptance-actual.json`，逐项清单见 [docs/acceptance.md](acceptance.md)。工程通过只说明规则在离线受控输入下按预期触发或静默，不等于真实模型交付质量提升。
- **兼容性验收（T26）**：隔离离线验证 Pi 1.12.0 生命周期、Matt 工作流对照、`pi-lens` 双向加载、完整 6 插件组合、子代理加载范围、权限/工作树/fork/resume/reload/模型切换/压缩等，结果见 [docs/compatibility.md](compatibility.md)。已列出的限制与不兼容项：
  1. `billion-context 0.1.219` 给 `bash` 执行输入注入默认 `timeout: 60`，实际参数与模型请求不一致，扩展按改参规则静默；完整组合下 bash 规则不通过，读/编辑规则可正常投递。
  2. `pi-lens 4.9.0` 比 `pi-modulator` 先加载且在同一 `turn_end` 提出 `pilens:finding` 时，本回合提示会被边界提案规则抑制（文档以 E08 为例）；`product-first` 顺序可正常投递且保留 pi-lens 块。
  3. `pi-lens` 前置拦截编辑定位失败时，不产生 `tool_result` 事件，因此 R01 不会触发；这是避免重复提示的预期边界。
  4. `pi-lens` 默认自动安装 TypeScript 工具链；离线验收必须设置 `PI_LENS_DISABLE_LSP_INSTALL=1` 与 `PI_LENS_DISABLE_TOOL_INSTALL=1`。
  5. Pi 宿主会把 `edit` 简写参数规范化为 `edits: [...]`；若模型请求与执行参数不一致，扩展按改参规则静默，验收使用规范 `edits` 参数。
- 以上兼容性限制已逐项映射到下面的逐 ID 决策数据；工程通过不代表默认启用，兼容性限制和未授权的真实评测共同构成阻碍。

## 4. 逐项默认启用决策（79 ID）

判定口径：

- **工程验收**：引用 [docs/acceptance.md](acceptance.md) 对应行与 `tests/fixtures/t27-acceptance-actual.json` 的命中/相邻静默/证据失效结果；79 项全部为「通过」。
- **兼容性**：引用 [docs/compatibility.md](compatibility.md) 的「兼容性限制与不兼容项汇总」；按触发工具映射专项限制，全局限制 2/4/5 适用于所有项。
- **默认启用建议**：由于真实模型评测未获授权，79 项全部为**待验证（未批准）**，不是批准默认发布；所有项的共同阻碍是缺少真实评测费用批准、样本量批准、最小有意义增益批准、成本上限批准（`real-model-evaluation-not-authorized`、`budget-not-approved`、`sample-size-not-approved`、`minimum-meaningful-gain-not-approved`、`cost-cap-not-approved`）。带兼容性限制的项另列 `compatibility-<限制>` 阻碍。
- 机器可校验数据：`tests/fixtures/t28-default-decisions.json`；校验测试：`tests/t28-evaluation.test.mjs`。

| 编号 | 上游 ID | 组 | 工程验收（docs/acceptance.md） | 兼容性限制（docs/compatibility.md） | 默认启用建议 |
|---|---|---|---|---|---|
| F01 | `missing-path` | F | 通过：docs/acceptance.md（F01 行；命中/相邻静默/证据失效） | 无专项限制（docs/compatibility.md 全局限制 2/4/5） | 待验证（未批准） |
| F02 | `shell-output-compact` | F | 通过：docs/acceptance.md（F02 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F03 | `pytest-empty-selection` | F | 通过：docs/acceptance.md（F03 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F04 | `mypy-untyped-import` | F | 通过：docs/acceptance.md（F04 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F05 | `ruff-package-export` | F | 通过：docs/acceptance.md（F05 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F06 | `uv-lock-stale` | F | 通过：docs/acceptance.md（F06 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F07 | `pnpm-workspace-root` | F | 通过：docs/acceptance.md（F07 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F08 | `pnpm-frozen-install` | F | 通过：docs/acceptance.md（F08 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F09 | `go-module-drift` | F | 通过：docs/acceptance.md（F09 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F10 | `rust-lock-drift` | F | 通过：docs/acceptance.md（F10 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F11 | `elixir-lock-mismatch` | F | 通过：docs/acceptance.md（F11 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F12 | `elixir-test-path` | F | 通过：docs/acceptance.md（F12 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F13 | `prisma-shadow-database` | F | 通过：docs/acceptance.md（F13 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F14 | `prisma-failed-migration` | F | 通过：docs/acceptance.md（F14 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F15 | `django-migration-conflict` | F | 通过：docs/acceptance.md（F15 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F16 | `rails-pending-migration` | F | 通过：docs/acceptance.md（F16 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F17 | `rails-irreversible` | F | 通过：docs/acceptance.md（F17 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F18 | `next-client-hook` | F | 通过：docs/acceptance.md（F18 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F19 | `expo-dependency-mismatch` | F | 通过：docs/acceptance.md（F19 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F20 | `flutter-async-context` | F | 通过：docs/acceptance.md（F20 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F21 | `compose-stopped-service` | F | 通过：docs/acceptance.md（F21 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F22 | `terraform-stale-plan` | F | 通过：docs/acceptance.md（F22 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F23 | `terraform-state-lock` | F | 通过：docs/acceptance.md（F23 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| F24 | `git-push-rejected` | F | 通过：docs/acceptance.md（F24 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| R01 | `edit-mismatch` | R | 通过：docs/acceptance.md（R01 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化）；docs/compatibility.md 限制 3（pi-lens 前置拦截不触发） | 待验证（未批准；含兼容性阻碍） |
| R02 | `green-checkpoint` | R | 通过：docs/acceptance.md（R02 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默）；docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| R03 | `ts-node-esm-import-extension` | R | 通过：docs/acceptance.md（R03 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| R04 | `esm-linker-facts` | R | 通过：docs/acceptance.md（R04 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| R05 | `zero-hit-search-fallback` | R | 通过：docs/acceptance.md（R05 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| R06 | `ochiai-failing-test-triage` | R | 通过：docs/acceptance.md（R06 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默）；docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| R07 | `timeout-liveness-triage` | R | 通过：docs/acceptance.md（R07 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| R08 | `stuck-repair-tabu-ledger` | R | 通过：docs/acceptance.md（R08 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默）；docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| R09 | `charnov-oscillation-reset` | R | 通过：docs/acceptance.md（R09 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默）；docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E01 | `recover-truncated-write` | E | 通过：docs/acceptance.md（E01 行；命中/相邻静默/证据失效） | 无专项限制（docs/compatibility.md 全局限制 2/4/5） | 待验证（未批准） |
| E02 | `diff-hygiene` | E | 通过：docs/acceptance.md（E02 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E03 | `git-unmerged` | E | 通过：docs/acceptance.md（E03 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| E04 | `git-mixed-index` | E | 通过：docs/acceptance.md（E04 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| E05 | `git-stage-review` | E | 通过：docs/acceptance.md（E05 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| E06 | `git-clean-preview` | E | 通过：docs/acceptance.md（E06 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| E07 | `diff3-conflict` | E | 通过：docs/acceptance.md（E07 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 1（billion-context bash 改参静默） | 待验证（未批准；含兼容性阻碍） |
| E08 | `typescript-safety` | E | 通过：docs/acceptance.md（E08 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E09 | `rust-error` | E | 通过：docs/acceptance.md（E09 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E10 | `react-hook-order` | E | 通过：docs/acceptance.md（E10 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E11 | `react-async-effect` | E | 通过：docs/acceptance.md（E11 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E12 | `next-client-server` | E | 通过：docs/acceptance.md（E12 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E13 | `angular-import-scope` | E | 通过：docs/acceptance.md（E13 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E14 | `vue-prop-mutation` | E | 通过：docs/acceptance.md（E14 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E15 | `convex-arguments` | E | 通过：docs/acceptance.md（E15 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E16 | `valdi-react-hook` | E | 通过：docs/acceptance.md（E16 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E17 | `tailwind-config-removed` | E | 通过：docs/acceptance.md（E17 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E18 | `expo-native-dependency` | E | 通过：docs/acceptance.md（E18 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E19 | `compose-state` | E | 通过：docs/acceptance.md（E19 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E20 | `swift-observed-object` | E | 通过：docs/acceptance.md（E20 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E21 | `flutter-generated` | E | 通过：docs/acceptance.md（E21 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E22 | `go-generated-edit` | E | 通过：docs/acceptance.md（E22 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E23 | `prisma-client` | E | 通过：docs/acceptance.md（E23 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E24 | `prisma-output-edit` | E | 通过：docs/acceptance.md（E24 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E25 | `openapi-binding-edit` | E | 通过：docs/acceptance.md（E25 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E26 | `openapi-input-edit` | E | 通过：docs/acceptance.md（E26 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E27 | `codegen-provenance` | E | 通过：docs/acceptance.md（E27 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E28 | `django-schema` | E | 通过：docs/acceptance.md（E28 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E29 | `django-removal` | E | 通过：docs/acceptance.md（E29 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E30 | `rails-removal` | E | 通过：docs/acceptance.md（E30 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E31 | `rails-snapshot-edit` | E | 通过：docs/acceptance.md（E31 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E32 | `uv-lock-edit` | E | 通过：docs/acceptance.md（E32 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E33 | `pnpm-manager-change` | E | 通过：docs/acceptance.md（E33 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E34 | `gradle-wrapper-checksum` | E | 通过：docs/acceptance.md（E34 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E35 | `compose-port-binding` | E | 通过：docs/acceptance.md（E35 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E36 | `terraform-address` | E | 通过：docs/acceptance.md（E36 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E37 | `http-route-guard` | E | 通过：docs/acceptance.md（E37 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E38 | `pubsub-contract-guard` | E | 通过：docs/acceptance.md（E38 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E39 | `schema-query-guard` | E | 通过：docs/acceptance.md（E39 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E40 | `exception-contract-guard` | E | 通过：docs/acceptance.md（E40 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E41 | `return-shape-guard` | E | 通过：docs/acceptance.md（E41 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E42 | `json-wire-guard` | E | 通过：docs/acceptance.md（E42 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E43 | `retry-idempotency-guard` | E | 通过：docs/acceptance.md（E43 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E44 | `acquire-release-guard` | E | 通过：docs/acceptance.md（E44 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E45 | `hoare-shared-guard` | E | 通过：docs/acceptance.md（E45 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |
| E46 | `gray-async-toctou-guard` | E | 通过：docs/acceptance.md（E46 行；命中/相邻静默/证据失效） | docs/compatibility.md 限制 5（edit 参数规范化） | 待验证（未批准；含兼容性阻碍） |

## 5. 真实模型评测协议（须另行批准后才可执行）

### 5.1 授权门槛与禁止项

执行前必须单独获得以下批准，缺一项即保持待验证：

1. **费用**批准（总预算与计费口径）。
2. **样本量**批准（任务数、每组重复数、留出集规模）。
3. **最小有意义增益**批准（主指标上可接受的最小提升及其统计判定）。
4. **成本上限**批准（每任务/每组的请求、token、费用与延迟上限）。

未获授权时：**不运行任何付费请求、不调用外部模型、不宣称提质或净收益、不批准默认发布**；不自动安装、发布或修改用户配置（包括 `~/.pi/agent/settings.json` 与项目配置）。

### 5.2 固定条件

获批后固定并记录以下条件，所有组别一致：

- **模型路线**：固定 provider / model（本机默认 `magpie/auto/deepseek-v4.1-flash-1214` 不是审计模型，也不能假定等于上游固定端点；以实际获批路线为准）。
- **推理设置**：固定 reasoning 等级、温度、最大输出等推理参数。
- **仓库起点**：每个任务固定 `fixtureDigest` 与 `baseCommit`，从同一提交生成隔离工作区。
- **权限**：固定项目信任状态、工具权限与审批策略。
- **现有插件**：固定 Pi 1.12.0、Matt 工作流及现有插件组合（`pi-lens 4.9.0`、`pi-cache-optimizer 2.10.14`、`billion-context 0.1.219`、`pi-subagents 0.91.0`、`@dietrichgebert/ponytail 5.4.0`、`pi-browser-use-lite 0.19.0`）与加载顺序。
- **预算**：固定每任务/每组请求数、token、费用与延迟上限。

### 5.3 随机化、留出与任务覆盖

- **随机交换组别顺序**：每个任务独立随机排列 `baseline` / `a33` / `b79` 的执行顺序，记录 seed 与排列。
- **留出未调参样本**：调参任务与 holdout 任务分离；报告分别输出 `all`、`holdout`、`tuning`，不拿留出集调参。
- **任务覆盖**：至少覆盖普通修复、服务端与客户端联调、事件消费、重复请求（重试幂等）、资源复用（获取与释放）五类任务；每类均需独立行为检查脚本。

### 5.4 指标与报告

- **主指标**：**全部有效配对任务中，独立行为通过且无回归的比例**；**包含未触发任务**，不按触发与否、模型自报或提示命中数筛选分母。`interrupted` / `invalid` 运行不进入有效配对，单列任务、组别与原因。
- **配对分类**：逐任务列出救回（`rescued`）、丢失（`lost`）、同过（`bothPass`）、同败（`bothFail`）、不确定性与中断原因（如 `request-budget-exhausted`、`workspace-missing`）。
- **分层**：区分自然触发（`natural`）与强制触发（`forced`）、主会话（`main`）与 worker、实际加载（`extensionLoaded`）；缺失分层字段记为 `unknown`，不误当 `false`。
- **辅助指标**：报告缺证（`suppressedMissingEvidence`）、预算抑制（`suppressedBudget`）、退化（`unfixedDefects` 与回归检查）、人工纠正（`manualCorrections`）、费用（`costUsd`）、延迟（`latencyMs`）；另报请求数、token、缓存、重复失败、重复诊断与等价提示。
- **退化归因**：发生退化时逐组或逐项关闭做归因；最终候选组合必须重跑整包对照，不能只看局部规则。
- **推荐条件**：工作流零违规（不越权、不泄露、不冒充文件内容、不跳过用户确认、不主动发起额外请求），且独立任务上增益可信、成本达标，才可推荐默认启用；未满足则逐项说明阻碍。

### 5.5 当前状态

- **未授权、未运行、待验证**：`authorization.realModelEvaluation` 全部为 `false`；没有真实模型结果、费用或延迟数据。
- 当前可交付的是离线工具、离线合成结果、工程验收与兼容性验收证据、逐 ID 决策数据和可复现协议；**不得**把离线结果当作提质或净收益证据。
- 待验证/阻碍包括：缺少费用、样本量、最小有意义增益和成本上限批准；真实模型路线与推理设置未固定；真实环境中的兼容性限制（尤其是 bash 规则在完整插件组合下的静默、R01 前置拦截、lens-first 边界提案抑制与 edit 参数规范化）尚未在真实模型会话中验证。

## 6. 复现与校验命令

```sh
npm run typecheck
node --test tests/t28-evaluation.test.mjs
node --test eval/test/
node eval/cli.mjs verify
git diff --check
```

- `node --test tests/t28-evaluation.test.mjs` 校验：79 个 ID 完整且与 `docs/rules.md` / `docs/acceptance.md` 一致；每条有工程结果与默认启用状态；未授权限制与不宣称收益的机器字段和文档表述；逐 ID 决策表与 JSON 一致。
- `node eval/cli.mjs verify` 校验：三组选择、工作区隔离、独立评分、三组配对报告（含 `b79_vs_a33`）、分层与排除项。
