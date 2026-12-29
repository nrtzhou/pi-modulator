# Pi、Matt 及现有扩展兼容性（T26 · Issue #27）

本文件记录 **T26** 的隔离环境离线验收方法、实际结果、不兼容项与未测项。本票不新增运行时行为或配置；扩展入口仍只有 `./extensions/pi-modulator.ts`。

- **验收基线**：Pi `1.12.0`、Node `v26.15.0`、Linux。
- **隔离方式**：每次运行使用临时 `HOME`、`PI_CODING_AGENT_DIR`、`PI_CODING_AGENT_SESSION_DIR`(`--session-dir`)、`TMPDIR` 与 `PI_LENS_HOME`；设置 `PI_OFFLINE=1`、`npm_config_offline=true`。不读取或修改 `~/.pi/agent/settings.json` 与用户会话。
- **实际插件版本**：`pi-lens 4.9.0`、`pi-cache-optimizer 2.10.14`、`billion-context 0.1.219`、`pi-subagents 0.91.0`、`@dietrichgebert/ponytail 5.4.0`、`pi-browser-use-lite 0.19.0`。完整组合测试在隔离设置中通过只读绝对路径引用这 6 个已安装包，并复制当前 `~/.pi/agent/extensions/` 中存在的环境扩展（Herdr/Orca/Omarchy、`subagent/config.json`）到隔离配置；不修改全局配置。
- **自动检查结果（最终集成 `integration/pi-modulator` `af2bb98` 后）**：
  - `node --test --test-concurrency=1 tests/t26-*.test.mjs` → **12 pass / 0 fail / 0 skip**（耗时随机器负载波动）。
  - `npm run typecheck` → 通过（退出码 0）。
  - `npm test` → **498 pass / 0 fail / 2 skip**（总计 500 项，约 1098 秒）。跳过项为仓库既有真实工具用例：F04（未找到 mypy 可执行文件）与 F07（离线 pnpm 未复现 `ERR_PNPM_ADDING_TO_ROOT`），不属于 T26 检查。
  - `git diff --check` → 通过。

## 复现方式

```bash
# 全部 T26 隔离离线验收（推荐）
node --test --test-concurrency=1 tests/t26-lifecycle.test.mjs tests/t26-workflow.test.mjs tests/t26-extensions.test.mjs tests/t26-isolation.test.mjs

# 或按通配符
node --test --test-concurrency=1 tests/t26-*.test.mjs
```

测试默认从 `$HOME/.pi/agent/npm/node_modules` 读取已安装的现有扩展包；可用 `T26_GLOBAL_PACKAGES_DIR` / `T26_GLOBAL_AGENT_DIR` 指向其他只读位置。缺少某个包时，对应测试显式 `skip` 并给出原因，不会伪造通过。测试不访问网络；`pi-lens` 的自动安装通过 `PI_LENS_DISABLE_LSP_INSTALL=1` 与 `PI_LENS_DISABLE_TOOL_INSTALL=1` 关闭（默认配置下它会尝试从 npm registry 安装 `typescript`/`typescript-language-server`，即使在 `PI_OFFLINE=1` 下也会联网，见下文限制）。

同一测试接缝可手工复跑，例如临时加载与安装/禁用/移除（均需使用独立的 `HOME` 和 `PI_CODING_AGENT_DIR`）：

```bash
export HOME=$(mktemp -d) PI_CODING_AGENT_DIR=$(mktemp -d) PI_OFFLINE=1
cd <临时项目目录>

# 临时加载（不改设置）
pi --offline --no-session -ne -ns -nc -np --no-themes --no-mcp --approve \
  --agent-dir "$PI_CODING_AGENT_DIR" --tools read,edit,write,bash --model audit/stub \
  -e <repo>/tests/fixtures/provider.ts -e <repo>/tests/fixtures/probe.ts -e <repo> \
  -p --mode json audit

# 安装、禁用（交互式 `pi config` 按空格切换、Esc/Ctrl+C 保存退出）、移除
pi install <repo>
pi config
pi remove <repo>
```

## AC1 · 独立配置生命周期、模式与持久化

`tests/t26-lifecycle.test.mjs` 覆盖临时加载、安装、禁用、卸载、新会话回退与 `print`/JSON/TUI/RPC 四种模式。

| 步骤 | 实测设置/结果 |
|---|---|
| 仅加载 provider/probe，不加载扩展 | 2 次脚本请求，无 `entry_appended`，最终回复 `WAIT_CONFIRMATION?`，哨兵未消耗 |
| `-e <repo>` 临时加载 | 设置文件不变；命中 1 条 `context_edit`，目标工具结果原块保留并追加 `[pi-modulator · 观察，非工具原文]` 事实块；请求数仍为 2 |
| `pi install <repo>` | 隔离设置写入本地包路径；新会话自动加载并同样投递 |
| `pi config` 禁用 | 设置变为 `{"packages":[{"source":"<repo>","extensions":["-extensions/pi-modulator.ts"]}]}`；新会话无扩展、无提示；再次 `pi config` 可切回 `["+extensions/pi-modulator.ts"]` |
| `pi remove <repo>` | 设置回到 `{"packages":[]}`；新会话无提示；未安装时仍可 `-e` 临时加载 |
| 四种模式（临时加载配置） | `-p`（print 文本）stdout 仅为提问；`--mode json` 正常发出 `entry_appended`；`--mode rpc` 的 `prompt` 响应、`agent_settled` 与最终回复不变；`--tui-mode regular`（通过 `script` 驱动 PTY）最终提问保留、请求数 2。四者均只在目标工具结果上追加 1 个事实块。 |

### 持久化的替换内容与禁用后保留的条目

开启会话持久化（`--session-dir` + `--session-id`）后的实测会话文件同时保留：

1. 原始 `message` 条目（`role: "toolResult"`，内容只有工具原文，未被改写）。
2. 追加的 `context_edit` 条目，包含 `targetId`（指向该 `toolResult` 条目）和完整的 `replacement.content`：

```json
{
  "type": "context_edit",
  "targetId": "<toolResult-entry-id>",
  "replacement": {
    "content": [
      { "type": "text", "text": "<工具原始文本，完整复制>" },
      { "type": "text", "text": "[pi-modulator · 观察，非工具原文] <事实模板>" }
    ]
  }
}
```

实测成本与回退语义：

- `replacement.content` 会**再次完整复制原结果块**（不是只存短提示）；JSON 流同时出现 `entry_appended`。原块仍保留在原始 `message` 条目中，因此磁盘/会话体积增加；提示的 token 与持久化成本未在本票做量化。
- 禁用（或 `pi remove`）后，**已有会话文件不会删除该 `context_edit` 条目**。新会话不加载扩展、不产生新条目、没有提示。
- 用已禁用的配置恢复旧会话时，实测 Pi 核心仍按持久化的 `context_edit` 投影模型上下文：旧工具结果仍带原提示块，但扩展不再投递新提示（本次恢复只产生 1 次请求）。这是 Pi 的上下文编辑回放行为，不是扩展仍在运行。
- 同一目标以后一次 `context_edit` 以最后一次为准、以及删除旧会话条目，需要用户自行处理；本扩展不提供清理命令。

## AC2 · Matt 工作流对照

`tests/t26-workflow.test.mjs` 使用真实 Pi 1.12.0、真实内置工具和同一脚本 provider，比较不加载/临时加载扩展。

| 场景 | 断言与实测 |
|---|---|
| 技能展开（`--skill <外部技能>` + `/skill:t26-check ...`） | 首个请求的用户内容包含技能正文，系统提示/技能目录一致；基线与加载组相同 |
| 仓外资料按需读取 | `read` 绝对路径成功（`isError:false`），内容保留；成功读取不加提示 |
| 编辑失败再成功 | 第一次 `edit` 失败（`isError:true`），第二次成功；无 `context_edit`；错误状态与原始消息与基线一致 |
| 预期 TDD 红灯 | 直接运行单个红灯断言失败（`isError:true`）；不触发长日志索引；无提示 |
| 等待确认 + 哨兵 | 最终回复均为 `WAIT_CONFIRMATION?`；脚本请求数均为 5（哨兵未消耗）；`stderr` 无哨兵 |
| 整体对比 | 去掉可能提示后，provider 收到的消息序列、系统提示 `sections`、工具 `toolsAdded`、原始 `tool_use/tool_end/turn_end/agent_end` 事件与基线深度相等；0 条 `context_edit` |

双轴评审用 RPC 发送两个独立用户请求（Standards、Spec），各自返回独立回复，实测：

- 基线/加载组均 4 次请求、最终回复分别为 `STANDARDS: independent finding A` 与 `SPEC: independent finding B`；哨兵未消耗；0 条 `context_edit`。
- 加载组去掉提示后与基线的 provider 请求深度相等；扩展不改写审查发现、不另发复审请求。

## AC3 · pi-lens、缓存/上下文扩展与不可还原性

### pi-lens 4.9.0 双向加载顺序

`tests/t26-extensions.test.mjs` 在隔离离线配置加载真实 `pi-lens`，测试两次 `-e` 顺序：`product-first`（`provider, probe, product, lens`）与 `lens-first`（`provider, probe, lens, product`）。

| 场景 | product-first | lens-first |
|---|---|---|
| 编辑定位失败（`oldText` 不存在）前置拦截 | pi-lens 返回 `RETRYABLE` 错误；不发生 `tool_result` 观察事件；不投递 R01 | 同左 |
| 后续成功编辑（新增 `@ts-ignore`/`as any`）纯追加诊断 | pi-lens 在原生结果块后追加诊断块；扩展识别为纯追加，保留全部块并投递 E08 提示，最终该工具结果共 3 块（原生 + pi-lens + 提示） | pi-lens 在同一 `turn_end` 先提出 `pilens:finding` `custom_message` 边界条目；扩展按“已有其他边界提案时不投递”保持静默；工具结果只有原生 + pi-lens 2 块 |
| 既有等价提示 | pi-lens 的 `RETRYABLE` 行号/当前片段使 R01 静默；`interfere` 夹具追加与 F03 完全相同的提示文本时（两种加载顺序）扩展也静默 | 同左 |
| 流程与哨兵 | 最终提问保留、请求数 5、哨兵未消耗 | 同左 |

> **不兼容项（显式列出，未标作通过）**：当 `pi-lens` 比 `pi-modulator` 先加载，且它在某个 `turn_end` 提出自己的 `pilens:finding` 条目时，`E08` 等本回合提示会被边界提案规则抑制；`product-first` 顺序下可正常投递且不丢 pi-lens 块。R01 在 pi-lens 前置拦截时永不触发（无需重复提示，属于设计预期，不是失败）。

### 完整插件组合、缓存与上下文管理扩展

`tests/t26-extensions.test.mjs` 的完整组合测试加载全部 6 个已配置包（含 `pi-cache-optimizer` 与 `billion-context`）及隔离复制到的环境扩展，再对照仅缺 `pi-modulator` 的基线。

- **读类证据（F01）**：加载组新增 1 条 `context_edit`（提示 `[pi-modulator · 观察，非工具原文] 此前成功读取的相近路径：src/pay.ts（未重新检查，不确认仍存在）。`），基线 0 条；请求数均为 4；去掉提示后的 provider 请求、系统提示 `sections`、工具声明与原始事件深度相等；哨兵未消耗。
- **Bash 证据（F03）——不兼容项（未标作通过）**：完整组合下 `billion-context 0.1.219` 在执行 `bash` 时给实际输入注入默认 `timeout: 60`（模型请求参数为 `{"command":"pytest"}`，`tool_result.input` 为 `{"command":"pytest","timeout":60}`）。扩展按“实际参数与模型请求不一致即改参”拒绝投递，因此完整组合下 bash 规则静默；读/编辑类证据不受影响。未修改扩展规则来绕过此参数比对。

### 未知改写、脱敏、压缩与事件冲突不还原原文

| 干扰 | 实测 |
|---|---|
| 其他扩展整块替换为 `[REDACTED] replaced output`（product-first） | 扩展放弃投递；下一次模型请求只含替换后的脱敏文本，不含原始 `collected 0 items`；0 条 `context_edit` |
| 其他扩展整块替换为未知文本 `UNKNOWN_REWRITE_OUTPUT`（interfere-first） | 静默；下一次请求只含 `UNKNOWN_REWRITE_OUTPUT`，原始文本未被恢复 |
| 追加与事实完全相同的提示文本（两种加载顺序） | 等价提示去重，静默；原结果块保留 |
| 其他扩展在 `turn_end` 提案 `custom_message`（interfere-first） | 该提案保留为唯一 `entry_appended`；扩展不覆盖、不 appended 自己的条目 |
| 真实 RPC `compact` 压缩 | 压缩后请求只保留摘要（含 `SUMMARY_TEXT`）和后续新消息，不再含压缩前 `export const price = (n: number) => n * 2;` 原文；随后相似 ENOENT 读取只有 1 块、无 F01 提示、无 `SOURCE_LABEL`；未被扩展还原 |

## AC4 · 子代理、隔离维度与加载范围

### 本地前后台子代理（`tests/t26-isolation.test.mjs`）

测试在隔离配置中使用真实 `pi-subagents 0.91.0` 和本仓库测试 agent；父会话加载 `pi-modulator`，分别设置：

| 模式 | 子代理加载配置 | 子会话 bash 结果 | 子进程 pid | 父会话子代理结果 |
|---|---|---|---|---|
| 前台排除（`FG_EXCLUDE`） | `extensions: []`（前台不继承 ambient 扩展） | 1 块，无提示 | 与父相同（in-process） | 2 块 pi-subagents 摘要，无 `SOURCE_LABEL` |
| 前台显式加载（`FG_INCLUDE`） | `extensions: []` + `subagentOnlyExtensions: <repo>/extensions/pi-modulator.ts` | 2 块，含 F03 提示 | 与父相同 | 2 块 pi-subagents 摘要，无扩展提示 |
| 后台排除（`BG_EXCLUDE`） | `extensions: <provider.ts>`（不含产品） | 1 块，无提示 | 与父不同（detached） | 无扩展提示 |
| 后台显式加载（`BG_INCLUDE`） | `extensions: <provider.ts>,<repo>/extensions/pi-modulator.ts` | 2 块，含 F03 提示 | 与父不同 | 无扩展提示 |

- 父会话不解析子代理摘要：`IGNORE_SUMMARY` 场景中，父会话先读 `src/pay.ts`，子代理结束时摘要带有 `CHILD_DONE` 与伪造的 `ENOENT` 文本；父会话子代理结果块中仍只有 pi-subagents 自身输出，没有追加 F01/F03 提示，0 条 `context_edit`。
- 不修改全局设置，不强制注入：所有配置仅在临时 agent-dir；父会话工具声明与系统提示不因子代理测试改变；没有给 reviewer 强制加规则或改变 `agentOverrides`。测试环境中的 `PI_SUBAGENT_CHILD` 等继承变量被清空，避免宿主 worker 环境污染隔离配置。

### 其他隔离维度

| 维度 | 测试 | 实测 |
|---|---|---|
| 权限（未受信项目） | `--no-approve`，读 `pay.ts` 后读不存在 `payy.ts` | 基线与加载组均 0 `context_edit`；请求/原始事件/最终回复一致 |
| 不同工作树与分支 | 主工作树 `main` 读 `pay.ts`；`git worktree` `feature` 分支复用同一 session id 读不存在的 `payy.ts`（Pi 因工作目录不同创建新项目会话） | 新工作树未继承旧历史，ENOENT 结果只有 1 块、无 F01 |
| Fork 分支 | `--fork <session-file>` 读不存在的 `payy.ts` | 新分支无 F01 提示（旧读未继承） |
| 恢复（resume） | 同 session id 恢复后再读不存在文件 | 无 F01 提示；旧会话文件仍保留之前条目 |
| 重载（TUI `/reload`） | TUI 中先读 `pay.ts`，`/reload` 后重写脚本再读不存在文件 | 出现第二次 `session_start`；重载后请求只有 ENOENT 1 块、无 F01、无 `SOURCE_LABEL` |
| 模型变化（RPC `set_model`） | 同模型对照先读 `pay.ts` 再读不存在 `payy.ts`；实验组中间 `set_model` 到 `audit/other` | 同模型对照：F01 命中（2 块 + 1 条 `context_edit`）；切模型后：无提示（1 块、0 条） |
| 压缩（RPC `compact`） | 见 AC3 压缩项 | 无 F01；旧原文未被恢复 |
| 读证据正向对照 | 完整组合读 `pay.ts` 后读不存在 `payy.ts`（同一进程两次调用） | F01 命中，验证“无提示”结果不是规则未生效 |

## 兼容性限制与不兼容项汇总

1. **`billion-context 0.1.219`**：给 `bash` 执行输入注入默认 `timeout: 60`，使实际参数与模型请求不一致，扩展按改参规则静默。完整组合下 bash 规则不通过；读/编辑规则可正常投递。
2. **`pi-lens 4.9.0` 加载顺序**：`lens-first` 且 pi-lens 在 `turn_end` 提出 `pilens:finding` 条目时，扩展按“已有其他边界提案”静默；`product-first` 下投递 E08 并保留 pi-lens 块。未修改边界规则。
3. **`pi-lens` 前置拦截**：编辑不匹配直接变成 `RETRYABLE` 工具错误，不产生 `tool_result` 事件，因此 R01 不会触发；这是避免重复提示的预期边界。
4. **`pi-lens` 离线限制**：默认会自动安装 TypeScript 工具链；即使 `PI_OFFLINE=1` 仍会访问 npm registry。离线验收必须设置 `PI_LENS_DISABLE_LSP_INSTALL=1`、`PI_LENS_DISABLE_TOOL_INSTALL=1`（测试已设置）。未验证启用真实语言服务器/自动安装的完整 pi-lens 组合。
5. **Pi 工具参数规范化**：`edit` 的简写参数会被宿主规范化为 `edits: [...]`，若模型请求与执行参数不一致，扩展按改参规则静默；测试使用规范 `edits` 参数。

## 实测 / 未测矩阵

### 已测（隔离离线自动断言 + 本次实际结果）

| 范围 | 结果 |
|---|---|
| 临时加载、安装、禁用、卸载、新会话回退、旧会话持久化回放 | 通过（`t26-lifecycle`） |
| print / JSON / TUI regular / RPC 模式 | 通过（`t26-lifecycle`） |
| 技能展开、仓外读取、编辑失败再成功、TDD 红灯、等待确认与哨兵 | 通过（`t26-workflow`） |
| Standards/Spec 双轴评审独立回复与请求数 | 通过（`t26-workflow`） |
| pi-lens 双向加载、前置拦截、纯追加、等价提示 | 通过；lens-first 投递抑制已作为不兼容项列出（`t26-extensions`） |
| 完整 6 包 + 环境扩展组合的读规则共存与基线一致 | 通过（`t26-extensions`；bash 限制已列出） |
| 未知改写、脱敏、等价提示、事件冲突、RPC 压缩 | 通过（`t26-extensions`） |
| 本地前台/后台子代理、显式加载/排除、父会话不解析摘要 | 通过（`t26-isolation`） |
| 未受信权限、不同工作树/分支、fork、resume、reload、模型变化 | 通过（`t26-isolation`） |
| 压缩 | 通过（`t26-extensions`） |

### 未测 / 未宣称通过

- 真实模型推理、真实费用/延迟/token 增量与最终工作区提质效果（属于 T28）；未测量 `context_edit` 实际 token 成本。
- `pi-lens` 启用真实 LSP/自动安装/默认网络能力时的完整行为；本票仅验证离线禁用自动安装后的完整组合与单独 pi-lens 顺序场景。
- 完整插件组合的 TUI 与 RPC 模式（完整组合只自动验证了 print/JSON；TUI/RPC 在临时加载配置验证）。
- TUI fullscreen 模式、终端鼠标/图片/主题交互；只验证了 `--tui-mode regular` 的文本流程。
- 交互式 `/tree` 分支切换；只验证了 fork、resume、工作树/分支与压缩等非 `/tree` 路径（`src/history.ts` 的 tree/compact 重置于已有单元测试覆盖）。
- 子代理能力上限、`allowedAgents` 嵌套、`capabilityCeiling`、Herdr/Rex 远程机、外部 CLI adapter、模型/权限覆盖矩阵；只在本地临时 agent 中验证了 `extensions` / `subagentOnlyExtensions` 显式加载与排除。
- 用户全局 `agentOverrides`（如 worker/reviewer 的 `extensions: []`）的实际配置；测试使用隔离 agent-dir 与测试 agent 定义，未改动全局设置。环境扩展是否在 TUI 中产生显示/交互未单独断言。
