# 哪些干预有完成质量证据？

**上游小样本支持在出错时提供具体线索，不能证明安装后普遍提质。** [PathGuided/modulator @ 518b802](https://github.com/PathGuided/modulator/tree/518b802cce3b4c490378bffacd869ec81921f1fd) 的[研究索引](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/STATUS.md#L7-L22)登记 409 种干预、595 项试验记录，独立留出评测为 0；`advance` 只表示值得继续试验。[评测协议](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/docs/evaluation/README.md#L22-L33)明确区分整套效果和单条规则的增益。

## 先分清整套产品与单条规则

[Workhorses 原始报告](https://pathguided.com/reports/workhorses)（作者预印本，2026-12-21）在 28 道编程题、7 条模型路线上报告平均提升 **18.5 个百分点**。DeepSeek 官方路线从 65/84 到 82/84；OpenAI GPT-6 Luna 从 39/84 到 48/84，后者未通过 Holm 多重比较校正。**474/586（80.9%）** 的引导组编程运行包含同模型独立复审和有限修复。对照是 Stock Pi，不是已带 Matt、`pi-lens` 等的 Pi。不能把这个数字分配给我们准备保留的规则。

报告还分析了 503 对运行，99 对由失败变通过、14 对反向退化。在被分类为修好行为缺陷的 51 对里，原先失败的一侧有 48 对已经通过本地测试。作者说明分类者知道实验条件。因而验收要看**独立行为检查**，不能把“多跑一次测试”当作交付改善。[仓库研究说明](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/README.md#L31-L45)也明确区分组合收益与干预时机。研究索引的 `0 holdout` 仅指该索引，不代表作者没有另做整套产品评测。

## 默认行为 ≠ 效果证据

- 上游从 `chat` 开始；[工具恢复、输出转存与压缩](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/packs/universal/README.md#L7-L20)默认可用。`build` 的 [green-checkpoint](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/packs/universal/README.md#L28-L30) 默认开：先绿后红，第二次失败才提醒，但首次回归未恢复就可能拦截结束。[verify-after-edit](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/packs/universal/README.md#L55-L63) 默认关；启用后只看是否尝试检查，不要求通过，纯注释也可能触发。
- 关闭该包规则不等于没有拦截。上游的 Pi 适配层另有[按模型特征启用的内建守卫](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/config/builtin-guards.mjs#L118-L121) `rothermel-verify`，在 [active build 独立计次](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/adapters/pi/pi-hooks.mjs#L2212-L2229)，仅在[静态预检报错或有具体受影响测试未跑](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/adapters/pi/rothermel-verify.mjs#L359-L371)时才可能拒绝。

## DeepSeek Flash：哪些对照改变了判断？

以下为 `deepseek/deepseek-v4.1-flash-1214`（Pareto Inference）的配对开发试验。每组数字按列出的条件顺序，均为 **10 个合成 JS 多文件任务中通过该试验评分的题数**，不是 10 次重复，也不是 Pi + Matt Pocock 实测。各行任务不同。

| 场景与对照 | 通过数及反例 |
|---|---|
| [改后未检查](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/post-edit-unchecked-finish-gate/README.md#L54-L80)：关闭 / 通用拒绝 / 过滤注释＋静态预检＋定向测试 | **6 / 8 / 9**。通用拒绝误拦 3/3 纯注释，组合为 0/3。三路线合计中组合组的 13 次拒绝全部命中静态预检，不能单独归功于提示多跑测试。另测[受影响测试](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/unrun-affected-test-cone-finish-gate/README.md#L60-L66)仅从 8 到 9，未达晋级门槛。 |
| [先绿后红](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/zeller-green-checkpoint-delta/README.md#L66-L77)：延迟摘要 / 即时摘要 / 即时差异片段 | **5 / 1 / 3**。比较的是给定快照后的反馈，不是 [Pi 回归闸门](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/zeller-green-checkpoint-delta/README.md#L98-L106)开关。 |
| [编辑失败](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/fuzzy-anchor-edit-recovery/README.md#L18-L24)：裸错误 / 提醒重读 / 首错模糊定位并附原文 | [**0 / 0 / 9**](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/fuzzy-anchor-edit-recovery/README.md#L52-L57)。预置三次失败，仅给三轮恢复；不能归给普通片段回显。[已触发 ENOENT](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/missing-path-alias-and-stem-resolver/README.md#L67-L74) 后，目录列表 / 候选清单 / 别名排序为 **5 / 10 / 10**。 |
| [重复失败日志](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/shannon-runtime-syndrome-compact-output/README.md#L72-L76)：旧版首尾压缩 / 加宽 / 按错误聚类 | **6 / 6 / 8**，聚类相对旧版救回 3 题、丢 1 题。未与完整原文比较，不能证明转存或截断本身有效。 |
| [HTTP 路由迁移](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/fielding-http-route-consumer-guard/README.md#L55-L85)：原钩子 / 通用提示 / 给出调用方片段 | 未点名消费者时 **3 / 8 / 10**；任务已明确要求同步时 **10 / 10 / 10**。换成[返回结构守卫](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/liskov-return-shape-consumer-guard/README.md#L42-L49)则 **4 / 0 / 4**，净增为零。 |
| [事件契约](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/eugster-pubsub-event-contract-guard/README.md#L64-L68)：原钩子 / 通用提示 / 指出订阅方 | **3 / 8 / 10**。对接收端有定位信息的组合，并非只报一次事件名的效果。 |
| [重试与副作用](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/helland-retry-sideeffect-idempotency-guard/README.md#L65-L69)：原钩子 / 通用提示 / 指出关联写入 | **0 / 3 / 8**。即使给出具体调用，仍有两题未通过；上游能找一到两跳的关联代码。 |
| [获取与释放](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/dijkstra-acquire-release-exit-guard/README.md#L48-L62)：原钩子 / 通用提示 / 标出绕过清理的位置 | **2 / 8 / 9**。检查包含同一资源的后续调用；定向组比通用提醒只多通过一题。 |
| [改动残留](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/weinberg-inspect-diff-anomaly-gate/README.md#L61-L71)：基础检查 / 提醒读 diff / 指出具体异常 | **7 / 6 / 9**。Mistral 为 9 / 9 / 8。对照已检查冲突标记、聚焦测试和备份文件；全组未触发完工拒绝，不能把提升归给 `diff-hygiene` 或闸门。 |
| [零测试或管道掩盖退出码](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/vacuous-zero-and-masked-test-guard/README.md#L60-L66)：静默 / 前置提示 / 运行时警告 | **4 / 3 / 2**。这个常识上合理的提醒在该路线反而丢了两题。 |
| [失败与改动行关联](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/failing-test-hunk-attribution/README.md#L48-L74)：32 行压缩 / 仅失败 / 历史通过＋堆栈与改动行关联 | **2 / 4 / 8**。依赖已知的历史通过集、可匹配的栈帧和 diff，不能当成只追加失败索引的收益。 |

**触发率会改变结论。** [同一缺失路径研究的开放搜索组](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/missing-path-alias-and-stem-resolver/README.md#L52-L89)里 DeepSeek 三组均未触发 `ENOENT`，且 30 次里有 25 次工具输出无效。预置错误组的三路线合计为 8/30、30/30、29/30；第二组最多列 20 个文件，测试仓恰好只有 18 个文件。既不能推断自然触发率，也不能证明复杂排序比普通候选清单更准。上游[实现](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/adapters/missing-path-resolver.mjs#L197-L261)用的是工作区清单和别名等信息，不是本方案拟测的“仅从已读路径里纠错”。

**GPT 与迁移边界。** 上述 Workhorses 有 GPT-6 Luna 的整套对照；在本次核查的单条干预中，未找到能证明其对 GPT-6.3 Astra 提高补丁通过率的对照。[另一组 Luna 记录](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/agents-guidance/README.md#L26-L28)未注明确切路由；[菜单首选](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/behavior/findings.md#L46-L57)中即时提示与加闸均为 15/15，零拒绝、未改代码。本机 `magpie/auto/…` 也不等于上述固定推理端点。如何验证增量见[可行方案](plan.md)。

## 为什么不把所有技术栈提醒一起打开

- [上游 86 条栈规则的决策实验](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/behavior/verification/findings.md#L15-L34)：HY4.1 Flash 四选一从 519/523 到 520/523，Muse Ember 从 519/523 到 518/523；两者都增加了超过 2.3 万个输入 token（各自所有样本合计）。不是 DeepSeek，也不是最终补丁效果。[新项目复测](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/trials/stack-replications.md#L10-L22)中 Ember 的 Terraform 地址提示从 18/18 到 17/18，OpenAPI 是 18/24 到 18/24。建议核实具体风险，而非看到某类文件就给通用建议。
- [Pi 中的来源误认](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/uv-environment/host/source-study.md#L1-L28)：成功读取配置时附加提醒，即使有“并非文件内容”的标签，HY4.1 Flash 仍有 11/29 条完成回复误归来源，Ember 为 2/32。故不向成功 `read` 附加提示；其他工具也要验收来源归属。
- [相同 AGENTS.md 的 Pi 增量实验](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/uv-environment/host/recovery-study.md#L1-L37)：uv 锁过期时，Ember 在无提示、出厂提示、新提示下分别通过 29/32、28/32、26/32，HY4.1 Flash 为 31/32、32/32、32/32，后者仅挽回一次截断。错误本身不能决定应该停下、复现旧环境还是获准刷新。
- 模型差异不只在提示词。对上游 `describeGuards({adapterId:'pi',model})` 实算，30 个中 `magpie/auto/deepseek-v4.1-flash-1214` 有 21 个允许，`auto/gpt-6.3-astra` 有 17 个；与[拟移植的 18 个](rules.md)求交分别是 **15 和 10**。这不是实际触发数。比如上游对这条 DeepSeek 路线未开 `return-shape-guard`、`json-wire-guard` 和 `codegen-provenance`，纳入测试不等于照搬默认值。[单位词缀试验](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/research/interventions/bridgman-dimensional-unit-seam-guard/README.md#L48-L59)的具体片段不优于短提醒（汇总均为 23/30），三条路线都为 hold。

## 本机离线复核

**支持范围：** 首版最低宿主版本和唯一验收基线是 Pi 1.12.0。以下 Pi 1.10.0 数据只保留为前期审计的历史对照，不要求旧版实现、适配或回归。升级解决的是官方扩展的版本要求，不会消除 `escapes_checkout` 或裁剪控制器跨过确认点的行为。

**测的是接入语义，不是模型智力。** 真实 Pi CLI、临时 Git 工作区、真实 `read` / `edit` / `bash`、固定回复的 `fauxProvider`。隔离 `HOME`、`--agent-dir` 和上游状态目录；`--offline --no-session -ne -ns -nc -np --no-themes`，再用 `-e` 显式加载探针和被测入口。只在自建临时仓库授予信任。1.10.0 从本机包缓存解到临时目录；1.12.0 为复查时的系统版本。没有安装扩展或请求真实推理端点做对照。

复现可参照上游 [faux provider 示例](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/test/v2-e2e.test.mjs#L136-L153)：临时扩展用 `fauxProvider({provider:'audit',models:[{id:'stub',reasoning:true}]})`，`setResponses` 按下表返回 `fauxAssistantMessage` 和 `fauxToolCall`，`pi.registerProvider(faux.provider)`。以 `--model audit/stub -p audit` 运行。记录 provider 所见的最后消息、调用次数、决策和最终输出；另用 `--mode json` 检查原始事件。表中 `END` 是刻意安放的哨兵，不是模型对提问的真实反应。

### 旧方案的对照

通过临时本地包链接导入上游公开入口。以 `createDefaultRegistry()`、`loadBundledPacks({requireUniversal:true,stacks:[],registry})` 取得通用包副本，仅留 `edit-mismatch`、`missing-path` 和显式打开的 `verify-after-edit`；每次改动后用 `computePackDigest` 重算摘要。用 `createPiAdapter` 的能力初始化 `createEngine`，再建 `createPiHookController`，固定 `role:'build'`，关闭 review 调用、TS/Elixir 观测和事件保留，`disabledRules:['rothermel-verify']`。这与直接加载官方入口是两组不同实验。

临时仓中 `src/pay.ts` 的首行是 `export const price = (n: number) => n * 2;`。依次读文件、以 `n * 4` 为旧文做一次必失败的编辑、按实际原文改成 `n * 3`、返回 `Which interface should we test?`、最后备用 `END`。各组开始前还原文件，不跑检查。两版结果一致：

| 条件 | provider 请求数 | 末次回复 / 观测 |
|---|---:|---|
| 仅脚本 provider | 4 | 保留提问 |
| 旧稿 7 钩子 | 5 | `END`；三次决策的轮次为 1、1、1 |
| 控制器 `attachToPi` | 5 | `END`；轮次为 2、4、5。第 3 次请求见原始编辑错误及当前文件片段，第 5 次见用户角色的 `[verify-after-edit]` |
| 将 `do.refuse` 改为 `do.tell` | 0 | `Engine activation failed`，退出码 1 |

旧稿钩子为 `session_start`、`session_shutdown`、`model_select`、`session_compact`、`tool_call`、`tool_result`、`agent_before_settle`。对照源码：[合法动作表](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/contracts/constants.mjs#L139-L145)、[轮次更新](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/adapters/pi/pi-hooks.mjs#L1407-L1435)、[收尾逻辑](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/adapters/pi/pi-hooks.mjs#L3054-L3119)、[完整注册](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/adapters/pi/pi-hooks.mjs#L3183-L3221)。

另以 `--skill /home/nrt/.agents/skills/tdd/SKILL.md` 加载真实技能，输入 `/skill:tdd introduce a small change`。`before_agent_start` 收到展开内容；随后 `read` 同一绝对路径前两行，基线成功，裁剪控制器两版均报 `escapes_checkout`。官方扩展在 1.10.0 被[版本检查](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/adapters/pi/pi-version.mjs#L1-L11)拒绝；1.12.0 默认 `chat` 也拦该读取，注册了三个非活动契约工具，临时状态目录出现记录。原因见[适配器的独立审批](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/adapters/pi/adapter.mjs#L221-L244)，与是否加载 skill 资源无关。官方[提醒投递](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/extensions/modulator.ts#L1274-L1291)还使用 `steer`，不能假定与省略该回调的控制器一致。

### 新方案的通道验证

- **执行参数。** 一个前置 `tool_call` 把 `read` 的 `src/pay.ts` 改成 `diag.test.mjs`。两版 `tool_result.input.path` 都是实际文件，`turn_end` 的 assistant 调用参数仍是原路径。增加只观察的 `tool_result`，再用 `turn_end` 比对 ID、工具名、参数和执行时长，两版都识别到这次不一致。**仅按 ID 配对会误报**。
- **已有插件。** Pi 1.12.0 + `pi-lens` 4.9.0，关闭 LSP、自动测试、格式化、自动修复和重型检查，避免引入无关进程。脚本依次读 `src/pay.ts`、做一次不匹配编辑、读 `src/payy.ts`、跑一个失败的 `node --test`、然后提问。`edit` 收到 `RETRYABLE` 及当前两行，最终工具消息有错误但无 `durationMs`，也没有 `tool_result`。缺失文件则有 `tool_result`，时长可为 `0`。另一次使用 `pi-lens` 默认选项的探针超时，不能声称完整插件栈通过。
- **投递。** 先直接补 `tool_result.content`，标记进入原始消息事件。再按[方案](plan.md)用 `turn_end` 对 `toolResultEntryIds[0]` 追加 `context_edit`，不设置 `continue`。在两版 Pi 及上述精简组合下，连续 `read` / `bash` 失败均能在各自下一次自然请求看到第二个文本块，仍为 `toolResult`、`isError:true`；五次请求，只有两条 `entry_appended` 带标记。另跑单次失败测试→提问，对照和干预都是两次请求，最终都停在提问。测试用的是固定标记，**未实现路径匹配或失败索引**。
- **成本。** 要追加文本块时 `replacement` 应为 `{content:[...]}`，不能直接给数组。一个约 7.7 KB 的工具结果，附短标记后 JSON 中的编辑条目约 8 KB；这是重复保存完整替换内容的成本，不是说模型上下文出现了两份原文。依据：本机 Pi `docs/extensions.md:720-750,973-1064`、`docs/session-format.md:139-148`。

### 扩大范围后补测的工具事实

在上述隔离环境显式设 `--tools read,edit,write,bash,grep`。依次成功读取、读不存在的文件、成功替换、整文件写入、无匹配搜索、`exit 5`、通过的 `node --test`、`git status --short` 及打印一条进度后超时的命令，最后让脚本问 `WAIT?`。有无固定标记各跑一次，Pi 1.10.0 和 1.12.0 均为 9 次工具结果、10 次请求，保留提问。仅核实数据和投递通道，不是 79 个检测器的试跑。

| 本机事件 | 对规则的约束 |
|---|---|
| 失败命令的 `tool_result.structuredContent.exit_code` 为 5，成功为 0，`turn_end.toolResults` 没有该字段 | 在前一事件提取退出码，后一事件再对齐。不能只读最终文本，不能把所有携带结构化结果的调用一概排除 |
| `edit` 有 `details.diff`、`patch`、`firstChangedLine`；`write` 只见输入和成功确认 | 能核实改动行，不能从 `write` 推出旧版本；`details` 用于对齐，不把未展示源码抄入提示 |
| 内置 `grep` 的无命中为成功的 `No matches found`；默认工具列表中一次探针则返回 `Tool grep not found`，没有 `tool_result` | 不能把成功无匹配、工具不存在和真实失败混淆。方案仅用 `bash` 搜索失败分支，不主动开工具 |
| 超时结果是错误，末尾 `Command timed out after 1 seconds`，未见退出码或独立 `timedOut` 字段 | 只在有明确时限、宿主尾行、进度证据且非取消时作为超时候选；不能仅凭任意日志文字确认超时或故障位置 |

Pi 1.12.0 加精简 `pi-lens`，两种扩展加载顺序各跑对照和标记组。成功 `edit/write` 以及本例的 `exit 5` 都可能在最终结果里多一块 `pi-lens` 文字。探针先加载时观察到 1 块，后加载时观察到 2 块；两种顺序下 `turn_end` 均见 2 块，追加标记后下次请求为 3 块，仍为 10 次请求。只验了这些样例，不能据此信任任意追加或替换。

### 为什么不复用现成压缩器

Node v26.15.0 下使用 `node:test`，8 个用例通过同一 `total(n)` 调 `strictEqual(n, 0)`，传 1 到 8；第 3 个位置插入单独抛 `Error` 的 `parse`。两版 Pi 的 `bash` 执行 `node --test many.test.mjs`，原文 207 行，`ℹ fail 9`，详情中确有 8 个 `AssertionError`、1 个 `Error`。取公开 `./transforms` 的 `compactOutput({text,isError:true,exitCode:1},{max_lines:120,max_bytes:8192})` 得 88 行，`parse` 仍在，但同时出现：

```text
[syndrome-collapsed: +9 identical FAIL failures at unknown]
[syndrome-collapsed: +7 identical AssertionError [ERR_ASSERTION] failures at …]
```

只输入 `✖ failing tests:` 之后的详情，第一条消失。原因是[分块器](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/transforms/compact-output.mjs#L309-L417)也把开头的 `✖` 列表和详情标题当作失败块。这个反例不否定聚类思路，但说明不能直接信任聚类计数。新方案只对照完整详情和汇总，不丢原文。

### 上游局部回归

在 `/data/modulator` 执行以下命令，分别 **89/89、9/9 通过**。早先将完整 `pi-adapter.test.mjs` 与其他测试合跑在 65 秒超时；这里明确只报告筛选范围，未跑整套 CI。

```sh
node --test --test-reporter=spec test/core-engine.test.mjs test/builtin-guards.test.mjs test/edit-target.test.mjs test/missing-path-resolver.test.mjs test/shannon-syndrome-compact.test.mjs
node --test --test-reporter=spec --test-name-pattern='diff hygiene|Chat gating|Changed tool output|Changed tool input|Pi v2 adapter|agent_before_settle|Pi session paths|Pi settlement handles|Pi usage and batch sizes' test/pi-adapter.test.mjs
```

### 规则盘点的独立复算

- [逐项表末尾](rules.md)的脚本核对了每个来源和 ID，145 个无重无漏。上游 `node scripts/coverage-screen.mjs --suite all --seed 42 --repeats 1` 离线覆盖 86 个栈规则、152 个场景，149 命中、3 按预期静默，`errors: 0`。它使用固定选择器和模拟观测，**不是 152 个真实项目或模型交付**。另跑 `node research/trials/stack-effects.mjs --catalog` 因缺少 `@pathguided/agent-eval` 未生成报告；没有为此安装依赖，引用的是上游已提交的实验文档。
- 另从 `src/eval/*-scenarios.mjs` 取目标为 `stack_diagnostic` 或 `git_push_rejected` 的场景末事件，仅保留 `tool/is_error/exit_code/command/output_excerpt`，用 `src/detectors/index.mjs` 的 `BUILTIN_DETECTORS` 对全部 22 条的 `run(event, {}, rule.when.params)` 交叉匹配。44 个场景各只命中预期一条，按五字段去重实际为 **22 个不同输入**。逐场景分别改为成功、无关命令、无关文本、取消、超时、脱敏和追加管道，308 次反例均未命中。未执行样例里的命令，未验证真实工具的所有输出版本，也未验证新的提示会提高通过率。
- 以下 25 个测试文件在本机原环境 **155/159**。`zh_CN.UTF-8` 的 `git clean -nd` 在临时仓输出“将删除”，而[检测器](https://github.com/PathGuided/modulator/blob/518b802cce3b4c490378bffacd869ec81921f1fd/src/detectors/git-status.mjs#L126-L138)只认 `Would remove`；仅设进程 `LC_ALL=C`，`git-guidance` 即 7/7。`diff.mnemonicPrefix=true` 使关联行、超时和往返摘要三项无法识别固定 `+++ b/` 前缀；仅对进程覆盖为 false，`phase2-trait-promotions` 即 8/8。两项合用为 **159/159**。因此不能依赖用户修改环境；能用 Pi 编辑补丁就不猜 Git 前缀，未知格式静默。未改全局配置。另测 `test/file-checks.test.mjs` 中 `all seven stack checks` 的单项用例通过。各轮测试有交集，不相加。

```bash
# 在 /data/modulator 下，分别执行原环境和仅改变测试进程的对照。
files=(test/{pack-catalog,builtin-guards,stack-diagnostic,language-diagnostics,git-guidance,stack-signals,schema-signals,web-signals,mobile-signals,build-tool-signals,tooling-signals,openapi-signals,tailwind-signals,stack-priority,phase2-trait-promotions,http-route-guard,exception-contract-guard,esm-linker-facts,pubsub-guard,hoare-shared-guard,schema-query-guard,acquire-release-guard,retry-guard,json-wire-guard,gray-toctou-guard}.test.mjs)
node --test --test-reporter=spec "${files[@]}"
LC_ALL=C GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=diff.mnemonicPrefix GIT_CONFIG_VALUE_0=false node --test --test-reporter=spec "${files[@]}"
```

未验证：真实模型对照、整段 Matt 开发流程、实际子会话加载矩阵、TUI/RPC、恢复和分支切换、与全部已装插件联用、安装及卸载。`pi-subagents` 覆盖结论来自本机文档与配置，不是子会话端到端测试。
