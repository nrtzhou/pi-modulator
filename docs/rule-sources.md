# Pi 运行时规则来源：按声明和调用点分开核对

基线：`/data/modulator`，`518b802cce3b4c490378bffacd869ec81921f1fd`。下列路径相对该提交，`P/` 代指 `src/adapters/pi/`。只读源码，不是会话实测。

**两张表能枚举随附 v2 包规则和命名守卫，不能枚举 Pi 的全部干预。** 包 ID、守卫 ID、检测器、工作流分支和投递次数不是同一计量单位。入口是 `package.json:87-94` 的 `extensions/modulator.ts`；另挂的 4 个 skill 是工作流指令，其他宿主的专属钩子不算 Pi 规则。

## v2 声明和生效条件

- `packs/**/pack.json` 共 36 包、115 个互异规则 ID：universal 1 包 23 条，stack 29 包 86 条，opinion 6 包 6 条。后两类全是 `build`；opinion 按目录单列，实际用 stack 优先级，用户显式选择，默认均不加载（`packs/opinion/README.md:22-29`）。
- 29 个 stack 中 27 个可按项目识别，`git`（6 条）、`flutter-strict`（1 条）须显式选。Pi 隔离评审不自动探测。会话栈与项目 `stacks` 合并，指定列表取代探测，`none` 不清项目列表；`extra_stacks` 仅追加。见 `packs/README.md:21-27`、`extensions/modulator.ts:984-995`、`src/packs/loader.mjs:769-830`、`docs/cli-and-configuration.md:417`。
- Pi 默认 `active/chat`；仅 6 条声明含 `chat`，并非所有 universal 都生效。`verify-after-edit`、`inspect-diff` 明写 `enabled:false`。9 条有 `when.model`，均排除 `frontier`，其中 3 条另排除特征，且 **已含** 默认关的 `inspect-diff`。勿重复扣减。见 `extensions/modulator.ts:2012-2040`、`packs/universal/pack.json:48-229,304-374,430-466,488-650`、`packs/stack/elixir/pack.json:11-20`、`src/contracts/constants.mjs:26-62`、`src/core/engine.mjs:129-145`。
- `src/config/builtin-guards.mjs:29-153,166-181` 注册 30 个不同 ID，均覆盖 Pi，与上述 ID 无交集。按判定顺序互斥分组：默认关 2（`fisheye-read`、`dimensional-guard`），有 family setting 4（其中 tabu 也可由特征开启），排除特征 11、要求特征 7、无模型门槛 6。`disabled_rules` 优先；无模型时 `explain` 可返回 `null`。
- 这不表示 30 项都会发提醒。`P/pi-hooks.mjs:97-113,669-679,1795-1855,1857-2032` 的工具结果守卫限 active build，12 个编辑比较器已在表内；Charnov 附于 tabu，生成物提示与栈包去重。`rothermel-verify` 则独立于 `verify-after-edit`，可单独拒绝一次（同文件 `2212-2229,2388-2390`）。
- `hub-topology` 加入 `environment-facts` 的事实（`P/observations.mjs:723-731,3342-3344`、`packs/universal/pack.json:11-24`）；slicer 依赖 `trace-test-flaw` 拒绝（`P/pi-hooks.mjs:2359-2376,2502-2514`）。Fagan 过滤评审、second look 扩展上下文、Meta 修改请求，入口分别在 `P/adapter.mjs:1019-1025`、`P/spawn-review.mjs:669-674` → `src/harness/second-look.mjs:1087`、`extensions/modulator.ts:2128-2134`。不能只搜 `pi-hooks`，也不能把整个 harness 算进来。

## 不是另一套随附规则

- `src/detectors/index.mjs:31-42` 的 55 个检测器中，包的 `when/expect` 引用 51 个；`src/transforms/index.mjs:14-20` 的 5 个变换只引用 3 个（未用 `normalize_tool_input`、`widen_small_read`）。注册能力不自动触发。栈包 48 条共用 `stack_signal`，21 条共用 `stack_diagnostic`，不能按函数个数算（`P/pi-hooks.mjs:1687`、`src/adapters/stack-signals.mjs:217-236`、`src/detectors/stack-diagnostic.mjs:154-169`）。
- 编辑定位、重复匹配、缺失路径排序、文件尾检查是观测供已有规则消费（`P/observations.mjs:3346-3408`、`packs/universal/pack.json:74-164`）。`src/engine.mjs:7-43,145-157` 的旧版 helper 也不能因 v2 复用个别函数而整套计入。
- `files_edited` + `command_passed_for_head` 是一对检测器，复用在 5 条栈规则（Go、Rust、pytest、mypy、严格 Flutter）；另两条 TS、Elixir 用专用检测器。7 条都已计入 stack。`fileCheckRules` 只筛活动规则，同参共享跟踪。见 `src/detectors/file-checks.mjs:53-96`、`src/adapters/stack-session.mjs:41-63`、`extensions/modulator.ts:1289-1292`、`docs/project-checks.md:35-39`。
- 23 条含 `expect`，其中 10 条有 `if_ignored.refuse`；未满足时升级而非新 ID。多个拒绝可合并，多个提醒也能同轮合发 `steer`（`src/core/obligations.mjs:65-88,535-544`、`P/adapter.mjs:521-541`、`P/pi-hooks.mjs:1431-1447`、`extensions/modulator.ts:1274-1287`）。
- `src/config/family-policy.mjs:48-99,109-177` 有 6 项运行策略、8 项推理档位策略。按 **setting** 匹配，4 项已对应守卫（Hoare 的 ID 不同）；Meta uv 仅替换 `python-env` 文案，Ember 1.1 在启用 shell 且无修复跟进指令的隔离评审中另加非默认选项探查指令。见 `src/core/engine.mjs:473-483`、`P/spawn-review.mjs:447-462`、`extensions/modulator.ts:915-940,1025-1031`。

## 表外确有行为，按用途另看

- 工具与回合：直接及改写后的文件工具输入有独立审批，`chat` 也受检，不等于 `block-root-traversal`；`review` 另拦过宽测试。非 chat 的 active 会话因输出上限截断时可续最多 2 次。见 `P/adapter.mjs:217-246,824-835`、`P/pi-hooks.mjs:137,1567-1571,1603-1613,3022-3067`、`src/review-test-scope.mjs:203-208`。默认 chat 改源码后的提示只给用户（`extensions/modulator.ts:859-878`）。
- 隔离评审另有硬编码指令（先从需求推导预期、逐个检查变更文件、核对边界值，修复后缩小复查范围），并非只靠 review 包文案。见 `P/spawn-review.mjs:10,447-468` → `src/harness/review.mjs:4-38`。
- 契约和评审：提交矩阵/认证时校验，不强制提交；隔离评审可追问缺失详情，带阻塞项的 pass 改判，未处理意见可拒绝再停止，修复预留第三次评审。见 `extensions/modulator.ts:106-120,1584-1615`、`P/isolated-review.mjs:320-323`、`P/pi-hooks.mjs:2099-2112,2355-2358,2932-3015,3081-3099`。
- `second look`、`witness` 是选配的额外检查，不是同名上下文守卫；未另选评审模型时 witness 可替代自评。`PI_MODULATOR_AB_VERIFIER` 是另接入、默认关的实验检查，不要求 A/B stage 或自评开启。见 `extensions/modulator.ts:1051-1072,1096-1101`、`P/pi-hooks.mjs:821-829,2562-2567`、`P/spec-verifier.mjs:35-61`。
- 定制：受信 `.modulator/pack.json` 或 `rules.json` 可增加或整条覆盖；`model_profiles` 可按精确目标生成限次 `tell`，未配置为空；行为画像只改特征。见 `docs/team-rules.md:15-25`、`src/config/model-profiles.mjs:10-28`、`src/core/model-profiles.mjs:25-40,72-92`、`src/core/engine.mjs:399-403,997`、`src/contracts/model-id.mjs:380-423`。研究候选包、quiet 预设须另走 `P/study.mjs:13-19,78-90`，不把 `research/` 试验或 `src/eval/` 场景当出厂规则。
- 归档：`profiles/*.profile.json` 名含 v2，却属于互斥的 **v1 引擎**。两个 DeepSeek 目标各 18 条（11 build、7 review），ID 并集仍 18；`ambient` 可取部分 build 规则。模型不匹配时传空 profile，旧引擎另有硬编码的 `broad_traversal_guard` 和 `before_settle_contract`。见 `docs/v1-compatibility.md:3-23`、`extensions/modulator.ts:1437-1457,2001-2013,2575-2584`、`src/engine.mjs:87-100,376-394,876-895`。

## 本地复算（干净的固定提交，Node 22.19+）

```sh
cd /data/modulator && git rev-parse HEAD && git status --short
node --input-type=module <<'JS'
import {globSync,readFileSync} from 'node:fs';
import {BUILTIN_GUARDS as G} from './src/config/builtin-guards.mjs';
import {DEFAULT_FAMILY_POLICIES as F,DEFAULT_WORKLOAD_THINKING_POLICIES as W} from './src/config/family-policy.mjs';
import {BUILTIN_DETECTORS as D,BUILTIN_TRANSFORMS as T} from './src/detectors/index.mjs';
const read=f=>JSON.parse(readFileSync(f)), ids=a=>new Set(a.map(x=>x.id));
const count=(a,key)=>Object.entries(Object.groupBy(a,key)).map(([k,v])=>[k,v.length]);
const p=globSync('packs/**/pack.json'), r=p.flatMap(f=>read(f).rules), v=globSync('profiles/*.profile.json').map(read);
for(const k of ['universal','stack','opinion']) {const a=p.filter(f=>f.startsWith(`packs/${k}/`));console.log(k,a.length,a.flatMap(f=>read(f).rules).length)}
console.log(r.length,ids(r).size,count(r,x=>x.when.role),r.filter(x=>x.enabled===false).map(x=>x.id));
console.log(count(r.filter(x=>x.when.detector.startsWith('stack_')),x=>x.when.detector));
console.log(count(r,x=>x.when.model?.exclude_group),r.filter(x=>x.when.model?.exclude_traits).length);
console.log(r.filter(x=>x.expect).length,r.filter(x=>x.expect&&x.if_ignored?.refuse).length,r.filter(x=>x.when.detector==='files_edited').length);
console.log(G.length,ids(G).size,G.filter(g=>!g.hosts||g.hosts.includes('pi')).length,ids(G).intersection(ids(r)).size);
console.log(count(G,g=>!g.defaultEnabled?'off':g.setting?'family':g.excludeTraits?'exclude':g.traits?'include':'on'));
console.log(F.length,W.length,F.filter(f=>G.some(g=>g.setting===f.setting)).length);
console.log(D.length,new Set(r.flatMap(x=>[x.when.detector,x.expect?.detector]).filter(Boolean)).size,T.length,new Set(r.filter(x=>x.do.change).map(x=>x.do.change.transform??x.do.change)).size);
console.log(v.map(x=>count(x.rules,r=>r.role)),ids(v.flatMap(x=>x.rules)).size);
JS
```
