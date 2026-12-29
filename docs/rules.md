# pi-modulator 规则取舍表

**首版以 Pi 1.12.0 为基线，一次实现并验收 79 个 ID 对应的能力。** 下表以 [Modulator `518b802`](https://github.com/PathGuided/modulator/tree/518b802cce3b4c490378bffacd869ec81921f1fd) 的 **145 个出厂 v2 规则和 Pi 守卫 ID** 为全集。F、R、E 三组是工程范围，不是 79 条常驻指令或默认启用承诺。每个 ID 只计一次；一个信号可能只是另一条提示里的一个字段。上游默认状态、模型门槛、表外工作流和排重依据见[来源复核](rule-sources.md)；交付条件见[方案](plan.md)，试验与反例见[证据](evidence.md)。

| 来源 | F 常规失败 | R 扩展恢复 | E 成功后的异常 | S 辅助或反例 | X 排除 | 合计 | 拟移植 F+R+E |
|---|---:|---:|---:|---:|---:|---:|---:|
| 通用 | 2 | 2 | 2 | 0 | 17 | 23 | 6 |
| 技术栈 | 22 | 1 | 32 | 30 | 1 | 86 | 55 |
| Pi 命名守卫 | 0 | 6 | 12 | 2 | 10 | 30 | 18 |
| 偏好 | 0 | 0 | 0 | 0 | 6 | 6 | 0 |
| 合计 | 24 | 9 | 46 | 32 | 34 | 145 | **79** |

- **F + R = 33**：只在 `isError:true` 时投递。R 还需要编辑、检查历史或特定的失败证据。搜索未命中仅接受退出 1 的直接搜索命令，不给成功的内置 `grep` 加字。
- **E = 46**：只给成功的 `edit`、`write` 或特定 Git 操作增加有证据的异常提示。正常成功、仅成功读取、仅发现框架、刻意新增一个失败测试，均不发言。**不为扩展覆盖面额外读盘、运行程序或进入收尾阶段。**
- **S 和 X 均不计入 79**。S 只给其他判断提供作用域、排除条件或负例，不独立发言，也不要求为它们实现 32 个检测器。X 不接入。研究原型、归档 profile、模型画像和独立工作流不另计。

下表的来源 `universal` 指 `packs/universal/pack.json`，技术栈名指 `packs/stack/<名称>/pack.json`，`opinion` 指 `packs/opinion/*/pack.json`，`guard` 指 `src/config/builtin-guards.mjs`。第三列为精确上游 ID，最后一列是 **pi-modulator 拟保留的最小行为或排除理由**，不代表上游原样实现。来源按固定提交查阅。

## F：常规失败 24

前两项是原方案的缩减版；其余 **22 条跨 17 个栈包**，可直接借鉴的是判断条件，而非上游角色、原文、加载或投递机制。21 条共用 `stack_diagnostic`，另加 Git 推送拒绝。定位：`src/detectors/{stack-diagnostic,language-diagnostics,framework-diagnostics,git-status}.mjs`、`docs/{stack-diagnostics,language-diagnostics}.md`、`packs/universal/README.md`。

命令类必须有实际的单条调用、可信非零退出和相符的完整诊断。只接受列明的直接工具或可确认实际工具的显式启动器，不从脚本名猜命令。复合命令、管道、动态参数、帮助、取消、超时、截断、脱敏、状态冲突均静默。提示解释区别，不批准安装、改锁、操作数据库或推送。

| 组 | 来源 | 上游 ID | 触发证据与不触发边界 |
|---|---|---|---|
| F | universal | `missing-path` | `read` 的 ENOENT 与参数吻合；只报同目录、同扩展名且曾读成功的唯一近似文件，歧义即弃。 |
| F | universal | `shell-output-compact` | 完整 Node 测试长日志中的不同失败类别与首行；只附索引，不转存、不替换，汇总与详情不符即弃。 |
| F | python-pytest | `pytest-empty-selection` | pytest 退出 5 且确实零选中；区别于断言失败、用法错误。 |
| F | python-mypy | `mypy-untyped-import` | mypy 的 `[import-untyped]` 指向类型信息或存根，不套到模块不存在。 |
| F | ruff | `ruff-package-export` | `ruff check` 退出 1，F401 与同条 `__init__.py` 位置对应；不把相邻文件的诊断拼在一起。 |
| F | uv | `uv-lock-stale` | `lock --check`、`sync --locked` 或 `run --locked` 和报错开关一致；不判定应刷新还是归档复现。 |
| F | pnpm | `pnpm-workspace-root` | 直接 `pnpm add` 报 `ERR_PNPM_ADDING_TO_ROOT`，指出目标是工作区根，不建议强加到根。 |
| F | pnpm | `pnpm-frozen-install` | `install`/`i` 明报锁文件与输入不符；网络失败不算。 |
| F | go | `go-module-drift` | `go build/test/vet/list` 要求更新 `go.mod`；不自动 tidy。 |
| F | rust | `rust-lock-drift` | Cargo 因自己的 `--locked` 拒绝更新已有锁；不含测试参数、锁缺失或解析错误。 |
| F | elixir | `elixir-lock-mismatch` | `mix test/compile` 依赖条目紧跟 lock mismatch；依赖未下载不是此类错误。 |
| F | elixir | `elixir-test-path` | `mix test` 只有一个字面路径且与未匹配路径一致；不从标签筛选推断文件缺失。 |
| F | prisma | `prisma-shadow-database` | `migrate dev` 的 P3006 是影子库重放，优先于内嵌 P3018。 |
| F | prisma | `prisma-failed-migration` | `migrate dev/deploy/status` 的 P3009、P3018 或对应失败标记，排除 P3006；不判断已应用程度。 |
| F | django | `django-migration-conflict` | `migrate/makemigrations` 明示迁移图多叶节点；不推定可自动合并。 |
| F | rails | `rails-pending-migration` | Rails 测试被待迁移状态阻止；不推断目标数据库或执行权限。 |
| F | rails | `rails-irreversible` | 回滚、down、redo 报 `IrreversibleMigration`；不从异常推断数据已恢复。 |
| F | nextjs | `next-client-hook` | `next dev/build` 明报服务端组件引用客户端 Hook；不能据此给整页加客户端标记。 |
| F | expo | `expo-dependency-mismatch` | Expo Doctor 或 `install --check` 报 SDK 依赖版本不一致；与普通安装失败区分。 |
| F | flutter | `flutter-async-context` | Dart/Flutter 分析失败且有位置明确的 `use_build_context_synchronously`；普通提示不算。 |
| F | docker-compose | `compose-stopped-service` | `compose exec` 目标与未运行的服务同名；不把新建容器当作原容器。 |
| F | terraform | `terraform-stale-plan` | `apply` 明报保存的计划已过期；不自动重建或应用。 |
| F | terraform | `terraform-state-lock` | 受支持操作明确获取状态锁失败；不推定锁可删除。 |
| F | git | `git-push-rejected` | 已执行的 push 确有 ref 拒绝且原因为非快进或先获取；鉴权、钩子拒绝、仅建议文字均不算。 |

## R：扩展恢复 9

只根据当前分支仍可见、已核对过的证据进行关联。**只报告先后、交集或重复，不断言因果，不要求重跑**。定位：`src/detectors/stack-typescript.mjs:215-252`、`src/adapters/pi/pi-hooks.mjs:1795-1909,1960-1999` 及同目录的 `esm-linker-facts.mjs`、`zero-hit-search-fallback.mjs`、`ochiai-test-triage.mjs`、`timeout-liveness-triage.mjs`、`charnov-oscillation-reset.mjs`。

| 组 | 来源 | 上游 ID | 触发证据与不触发边界 |
|---|---|---|---|
| R | universal | `edit-mismatch` | 仅原生失败到达结果钩子、无等价恢复提示，且此前可见内容可唯一定位时给行号。`pi-lens` 已拦截或多处匹配时静默。 |
| R | universal | `green-checkpoint` | 同项目、同检查和同一既有用例先通过，生产改动后连续两次失败。新增红灯、测试定义改变或已恢复不算；删除完工拒绝。 |
| R | typescript-node | `ts-node-esm-import-extension` | 相对导入诊断、Node ESM 设置、已见目标及后缀证据一致；排除裸包、bundler、已有合法解析。 |
| R | guard | `esm-linker-facts` | 链接错误与已见导出、子路径映射或 CJS 形态对照；同一问题优先用上面的专用诊断，不探测磁盘。 |
| R | guard | `zero-hit-search-fallback` | 单条字面 `rg/grep` 退出 1 且无实际错误文本，已见符号存在唯一强匹配；不列全仓、不干预成功读取。 |
| R | guard | `ochiai-failing-test-triage` | 至少两例失败，已知通过历史且堆栈与本轮可确认的改动区间相交；只标交集，排除重复详情、失效行号。 |
| R | guard | `timeout-liveness-triage` | 明确的宿主超时与可辨的测试进度；只给末次进度、未闭合区间或已见相关改动，不把最后打印者定为卡点。手动取消不算。 |
| R | guard | `stuck-repair-tabu-ledger` | 不同改动后同一验证失败特征重复；只报尝试次数和重复现象。无修改的重跑不计新修复。 |
| R | guard | `charnov-oscillation-reset` | 仅增强上项：可核对的改动反复往返时附当前差异摘要；不执行 Git、不另发、不清空历史。 |

## E：成功后的具体异常 46

**2 条通用、32 条栈规则、12 个守卫**。先判项目和实际改动，再看信号。依赖完整文件、生成器映射、版本、先前 Git 状态或关联调用点时，证据必须已在本分支可见；缺一项就跳过，不能用目录名、语言名或“没看见”补证。上下游已有相同改动、同名不同项目、歧义替换、测试样本中的代码字符串均作反例。涉及项目策略时只描述差异，不替用户作决定。

定位：`src/adapters/{stack-signals,edit-evidence,*-signals}.mjs`、`docs/{stack-signals,web-signals,mobile-signals,tooling-guidance,build-tool-signals,schema-guidance,openapi-signals}.md`、`packs/stack/{git,tailwind}/README.md`。跨文件守卫见 `src/adapters/pi/pi-hooks.mjs:97-113,1910-2021` 及其导入模块。多数语义检查只覆盖 **JS/TS 可解析的局部模式**，不是全语言静态分析。

| 组 | 来源 | 上游 ID | 触发证据与不触发边界 |
|---|---|---|---|
| E | universal | `recover-truncated-write` | 完整成功写入的参数明确在未闭合结构处结束；只描述写入文本，不能声称当前磁盘损坏。排除片段、歧义语法和已有等价诊断。 |
| E | universal | `diff-hygiene` | 只抓实际新增的冲突行或测试文件中的聚焦标记；已有标记、普通 skip/todo 不算。不扫备份文件。 |
| E | git | `git-unmerged` | `status` 短格式或 porcelain 的明确未合并记录，优先于混合暂存。 |
| E | git | `git-mixed-index` | 同次状态有已暂存及未暂存/未跟踪内容；不把两者说成同一个人的改动。 |
| E | git | `git-stage-review` | 可见的操作前状态有改动，随后仓库级 `add -A/--all` 成功；只指出范围，不声称哪些文件实际入索引。路径限定或中间有不明操作则跳过。 |
| E | git | `git-clean-preview` | 已执行的 dry run 逐行明确列出将删除目标，含核实过的中英文格式；无预览或真实删除后不报。 |
| E | guard | `diff3-conflict` | 仅在随后 Git 状态确认同一路径未合并、已见完整三方标记时给基线和双方区间；并入未合并提示。不另取 Git 对象，不附到成功 `read`。 |
| E | typescript-node | `typescript-safety` | 新增 `@ts-ignore`、`@ts-nocheck` 或逃逸断言；字符串示例及原有写法不算。 |
| E | rust | `rust-error` | Cargo 生产源码中返回 `Result` 的函数新增 `unwrap/expect/panic!`，排除测试函数。 |
| E | react | `react-hook-order` | 已确认的 React Hook 新增条件调用或落到提前返回之后；Hook 内部条件不是同一现象。 |
| E | react | `react-async-effect` | 新出现直接传给 effect 的异步回调；同步回调内部异步函数除外。 |
| E | nextjs | `next-client-server` | App Router 页面/布局新组合客户端指令和服务端运行时导入；纯类型不算。 |
| E | angular | `angular-import-scope` | 明确 `standalone:false` 的组件新增组件级 `imports`；独立组件不算。 |
| E | vue | `vue-prop-mutation` | `defineProps` 绑定上出现直接修改或可确认的数组原地操作；修改副本不算。 |
| E | convex | `convex-arguments` | 公开处理器新增参数而完整注册对象未见参数校验；内部函数、展开和动态注册不猜。 |
| E | valdi | `valdi-react-hook` | 已确认的 Valdi 类组件中新增 React Hook；不凭 TSX 后缀或同名方法判断。 |
| E | tailwind | `tailwind-config-removed` | 已知 v4 CLI 入口保留导入却删掉唯一显式 `@config`；不推断实际产物一定缺样式。 |
| E | expo | `expo-native-dependency` | 已确认的 Expo 应用新增或改变受支持原生运行依赖；不等同版本不兼容，排除显式例外。 |
| E | jetpack-compose | `compose-state` | `@Composable` 内直接新建 `mutableStateOf`，排除 `remember` 和回调内部。 |
| E | swiftui | `swift-observed-object` | SwiftUI View 新增内联初始化的 `@ObservedObject`；已注入实例或 `@StateObject` 除外。 |
| E | flutter | `flutter-generated` | `lib/` 生成后缀与首行生成声明同时成立且被直接编辑。 |
| E | go | `go-generated-edit` | 已知 Go 模块，前后都有标准生成头且包声明后的有效代码改变。 |
| E | prisma | `prisma-client` | 已知所属包和客户端生成器，模型或字段实际改变；纯注释不提示。 |
| E | prisma | `prisma-output-edit` | 显式生成输出目录与前后 Prisma 生成头均吻合；仅名为 `generated` 不算。 |
| E | openapi | `openapi-binding-edit` | 已见唯一生成器映射、输出清单和绑定警告，对应 TS 绑定被直接修改。 |
| E | openapi | `openapi-input-edit` | 已知 TS 客户端映射的 OpenAPI 3 JSON 输入中 `paths/components/webhooks` 结构变化；忽略格式和单纯元信息。 |
| E | guard | `codegen-provenance` | 输入输出关系明确时补来源。Go、Flutter、OpenAPI、Prisma、Rails 已有专门证据时不重复，不执行生成器。 |
| E | django | `django-schema` | 已确认 Django 模型字段结构有改动，且不是普通数据类；不授权生成或应用迁移。 |
| E | django | `django-removal` | 编号迁移的 operations 新增直接 `RemoveField/DeleteModel`；不猜是否改名，排除仅状态操作。 |
| E | rails | `rails-removal` | `up/change` 里新增明确删除列或表；排除 `down` 和动态 helper。 |
| E | rails | `rails-snapshot-edit` | 带生成头的 `db/schema.rb` 中结构指令被直接修改；版本号或空白单改不算。 |
| E | uv | `uv-lock-edit` | 同项目 uv 清单和版本化锁文件有明确证据，锁记录被直接修改。 |
| E | pnpm | `pnpm-manager-change` | 原选 pnpm 的清单切到其他管理器，已知同目录还有 pnpm 锁的证据；不判定迁移意图。 |
| E | gradle | `gradle-wrapper-checksum` | wrapper 归档名变更而旧校验字段消失或原值复用；只比较配置，换镜像不算，不声称校验过下载物。 |
| E | docker-compose | `compose-port-binding` | 相同服务、端口及协议的短映射丢失显式回环绑定；不声称已对外可达。 |
| E | terraform | `terraform-address` | 有效资源地址从文件消失且本次没有匹配的移动或移除声明；不推断一定销毁。 |
| E | guard | `http-route-guard` | 同一方法和路由模板的响应字段、状态或请求要求改变，已见客户端仍依赖旧契约。 |
| E | guard | `pubsub-contract-guard` | 已见同一事件的发布与订阅，名称或载荷改变，订阅方仍引用旧形态。 |
| E | guard | `schema-query-guard` | 具体表/列变更与已见查询中的旧引用对应；同名异库或动态语句不猜。 |
| E | guard | `exception-contract-guard` | 导出的失败形式或异常判别值变化，已见调用方仍按原判别值处理。 |
| E | guard | `return-shape-guard` | 返回对象明确移除顶层键，已见调用点仍取该键。只加字段、动态展开不算。 |
| E | guard | `json-wire-guard` | 新值与已见普通 JSON 序列化边界不相容；排除自定义编码和仅进程内传递。 |
| E | guard | `retry-idempotency-guard` | 新重试路径包含可确认的重复写入或副作用调用；已见去重机制或间接关系不清则不报。 |
| E | guard | `acquire-release-guard` | 同函数存在配对获取和释放，新退出路径绕过释放；排除已保护的退出与所有权转移。 |
| E | guard | `hoare-shared-guard` | 已见共享默认对象的别名或浅拷贝指向被原地修改的嵌套值；区分独立副本和有意共享缓存。 |
| E | guard | `gray-async-toctou-guard` | 同一状态的检查与写入间新出现异步等待；事务、互斥、原子接口或身份不明则跳过。 |

## S：只作判断依据或回归反例 32

这些规则的原提示不移植。成功读取只提供证据；识别到框架不说明代码错了。检查记录只能排除误报或识别同一检查，不能证明所有工作已验证；**没有观察到检查不等于没有检查**。定位：`docs/{project-checks,behavior-context,stack-signals}.md`、`src/detectors/file-checks.mjs`、`src/adapters/pi/{nonvacuous-test-guard,rothermel-verify}.mjs`。

| 组 | 来源 | 上游 ID | 保留的判断或反例，不单独提示 |
|---|---|---|---|
| S | git | `git-history` | 普通脏工作区只作早期观察，不当作异常或所有权证据。 |
| S | go | `go-generate` | 生成头用于区分手写和生成文件，留给具体编辑判断。 |
| S | uv | `python-env` | 识别 uv 归属与显式例外，不能要求所有项目用同一开关。 |
| S | pnpm | `pnpm-choice` | 管理器声明与本包锁信息用于判别变更，不改用户安装方式。 |
| S | docker-compose | `docker-compose` | 区分服务、项目与操作对象，不提示启动容器。 |
| S | terraform | `terraform-plan` | 仅识别配置作用域和授权反例，不建议实际操作。 |
| S | gradle | `gradle-wrapper` | 区分 wrapper 配置与普通构建脚本；不判断其可信。 |
| S | ruff | `ruff-write-mode` | 开启自动修复时不能把检查当成纯读取；不推测未来命令。 |
| S | rails | `rails-migration` | 辨别迁移、结构快照和样例文件。 |
| S | flutter | `flutter-check` | Flutter 包归属与生成文件例外。 |
| S | nextjs | `nextjs-api-reference` | 版本和路由归属，不弹文档提示。 |
| S | nextjs | `next-boundary` | 原服务端导入只是比较基线。 |
| S | expo | `expo-api-reference` | SDK 版本与项目归属；声明版本不作实装版本。 |
| S | react | `react-hooks` | React 的真实导入与 effect 身份。 |
| S | angular | `angular-components` | 组件装饰器归属，未知默认值不猜。 |
| S | vue | `vue-api` | 单文件组件与 props 绑定来源。 |
| S | convex | `convex-docs` | 注册函数与生成模块来源，不自动找文档。 |
| S | valdi | `valdi-api` | 区分同为 TSX 的不同渲染器。 |
| S | jetpack-compose | `compose-api` | AndroidX 包与源集归属，不与 Docker Compose 混淆。 |
| S | swiftui | `swift-ui` | Swift 生产目标与 SwiftUI 导入。 |
| S | tailwind | `tailwind-v3-entry` | v3 样式入口是 v4 规则反例。 |
| S | tailwind | `tailwind-v4-entry` | v4 入口本来没有显式配置是反例。 |
| S | tailwind | `tailwind-v4-compat` | 原有显式配置供移除判断。 |
| S | go | `go-check-before-finish` | 按模块、检查种类和输入区分历史；不要求运行整仓测试。 |
| S | rust | `rust-check-before-finish` | 按工作区和目标区分历史。 |
| S | python-pytest | `python-pytest-before-finish` | 区分选中用例、收集与整套范围。 |
| S | python-mypy | `python-mypy-before-finish` | 单文件与项目级类型检查不互证。 |
| S | typescript-node | `ts-typecheck-before-finish` | 编译目标及配置区分；跑过 JS 测试不等于检查过 TS 类型。 |
| S | elixir | `elixir-compile-and-test-before-finish` | 按 Mix 工程及 umbrella 区分命令。 |
| S | flutter-strict | `flutter-check-before-finish` | 按 pubspec 区分检查，严格策略不继承。 |
| S | guard | `nonvacuous-test-guard` | 零执行或退出码不可靠时不建立“已通过”基线；不发“假绿”提示。 |
| S | guard | `rothermel-verify` | 已见依赖可缩小检查相关性；不扫仓、不预检、不以“未跑”拒绝收尾。 |

## X：不接入 34

定位：`packs/{universal,opinion}/README.md`、`src/config/builtin-guards.mjs` 和[运行时来源](rule-sources.md)。不因某条规则技术上能改成一句话，就把它当作适合移植。

| 组 | 来源 | 上游 ID | 原因 |
|---|---|---|---|
| X | universal | `environment-facts` | 不在启动时探测环境或加前缀。 |
| X | universal | `review-brief` | 评审输入由 Matt 与用户定义。 |
| X | universal | `block-root-traversal` | 不改宿主权限与工具审批。 |
| X | universal | `offload-large-output` | 不落盘转存，不替换证据。 |
| X | universal | `limit-root-search-time` | 不改工具参数。 |
| X | universal | `limit-test-time` | 不替仓库决定检查时限。 |
| X | universal | `limit-command-time` | 不终止或改写用户命令。 |
| X | universal | `use-edit-tools` | 属于已有工具使用规范。 |
| X | universal | `batch-calls` | 独立性不能由连续调用次数推定。 |
| X | universal | `verify-after-edit` | 识别不了确认暂停；尝试不等于通过。 |
| X | universal | `inspect-diff` | 不能由改动行数和未见 diff 推断缺少评审。 |
| X | universal | `trace-callers` | 不强加审查步骤；有具体契约冲突才由 E 报告。 |
| X | universal | `review-live-probe` | 不推动只读评审运行其他命令。 |
| X | universal | `triage-findings` | 不修改或拒绝 Matt 的审查结论。 |
| X | universal | `trace-test-flaw` | 不要求复交 findings。 |
| X | universal | `escalate-advisory` | 不替评审提升严重度。 |
| X | universal | `fresh-self-review` | 不额外启动模型复审和修复。 |
| X | elixir | `elixir-mix-exunit-guidance` | 启动阶段的工作指令，不是执行证据。 |
| X | guard | `hub-topology` | 启动扫描及常驻信息；已有按需导航。 |
| X | guard | `fisheye-read` | 不能擅自扩大 `read` 的范围；上游也默认关闭。 |
| X | guard | `unread-coherence` | 核心证据恰在未读区域，需要额外访问。 |
| X | guard | `dimensional-guard` | 仅凭命名猜测单位易误导，上游默认关闭；三路线均未达到晋级条件。 |
| X | guard | `sink-taint-guard` | 不把额外的跨仓文件扫描和专项安全分析混入质量提示。 |
| X | guard | `cross-clause-reuse-check` | 不能由有限可见测试断言整个项目缺少实例复用覆盖。 |
| X | guard | `fagan-grounded-review` | 不过滤、替换或删减其他评审结果。 |
| X | guard | `meta-strip-strict-tool-mode` | 不改请求、工具模式或 provider 协议。 |
| X | guard | `trace-test-flaw-slicer` | 依赖原版评审拒绝流程。 |
| X | guard | `second-look-zero-import-seams` | 第二次评审专用，不引入审查会话。 |
| X | opinion | `prefer-test-first` | TDD 由 Matt 主导，须先确认测试边界。 |
| X | opinion | `prefer-minimal-changes` | 已有项目规范及 ponytail。 |
| X | opinion | `prefer-defensive-boundaries` | 项目规范，不重复注入一般性指令。 |
| X | opinion | `prefer-functional-js` | 不指定编程范式。 |
| X | opinion | `prefer-functional-ui` | 不指定组件风格。 |
| X | opinion | `prefer-class-typescript` | 不指定类型组织风格。 |

## 本地复算

从 `/data/pi-modulator` 运行，要求 `/data/modulator` 是上面固定的干净快照。检查每个 ID 的来源、唯一性、遗漏及组别总量；**不验证判断正确性或模型效果**。

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {globSync, readFileSync} from 'node:fs';
import {BUILTIN_GUARDS} from '/data/modulator/src/config/builtin-guards.mjs';
const root = '/data/modulator';
const packs = globSync('packs/**/pack.json', {cwd: root}).flatMap(file => {
  const [, layer, name] = file.split('/');
  return JSON.parse(readFileSync(`${root}/${file}`)).rules.map(r => [layer === 'stack' ? name : layer, r.id]);
});
const guards = BUILTIN_GUARDS.filter(g => !g.hosts || g.hosts.includes('pi')).map(g => ['guard', g.id]);
const rows = [...readFileSync('docs/rules.md', 'utf8').matchAll(/^\| ([FRESX]) \| ([\w-]+) \| `([\w-]+)` \|/gm)];
assert.deepEqual(rows.map(([, , s, id]) => [s, id]).sort(), [...packs, ...guards].sort());
assert.equal(new Set(rows.map(r => r[3])).size, 145);
assert.deepEqual([...`FRESX`].map(g => rows.filter(r => r[1] === g).length), [24, 9, 46, 32, 34]);
const selected = rows.filter(r => 'FRE'.includes(r[1]));
const stacks = selected.filter(r => !['universal', 'guard'].includes(r[2]));
assert.deepEqual([selected.length, stacks.length, new Set(stacks.map(r => r[2])).size], [79, 55, 28]);
console.log('145 IDs; 79 candidates, including 55 rules from 28 stacks');
JS
```
