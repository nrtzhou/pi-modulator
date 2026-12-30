# pi-modulator

`pi-modulator` 是一个 Pi 原生扩展，在不接管工作流的前提下，为模型的下一次自然请求补充简短、标明来源的事实提示。

它只在当前会话已有工具调用提供充分证据时工作：例如模型此前读过某个文件、随后写入了不存在的路径，或测试失败日志里出现可定位的错误类别。扩展不会发起新请求、不会扫描仓库、不会调用 LSP、不会注册工具；运行时只注册会话级 `/modulator` 开关和底部状态标志，也不会改变测试、提交、评审或提问的流程。

首版实现 79 项规则：

| 分组 | 数量 | 作用 |
|---|---:|---|
| F · 常规失败 | 24 | 解释具体失败、识别路径误写、定位长测试日志中的错误 |
| R · 扩展恢复 | 9 | 利用已验证的历史区分回归、重复修复、搜索落空和超时 |
| E · 成功后的异常 | 46 | 发现成功写入或 Git 操作背后可定位的异常、契约差异及遗漏 |

## 环境要求

- Pi **1.12.0** 及以上（当前验收基线为 1.12.0；更高版本以实测为准）。
- Node.js 满足 Pi 自身要求（Pi 要求 Node.js 22.19 或更新；本仓库验收环境为 v26.15.0）。
- 扩展只在受信任项目中处理工具事件。
- 不需要额外的运行时依赖；Pi 宿主提供 `@earendil-works/pi-coding-agent`。

## 安装

不需要先克隆仓库，直接让 Pi 从 GitHub 安装即可。

### 从 GitHub 安装（推荐）

```sh
pi install git:github.com/nrtzhou/pi-modulator
```

Pi 会自动克隆仓库，并按仓库根目录 `package.json` 中的 `pi.extensions` 加载扩展；需要本机有 `git` 且能访问 GitHub。可以固定 ref：

```sh
pi install git:github.com/nrtzhou/pi-modulator@<tag|branch|commit>
```

### 从本地克隆安装（可选）

仅在需要本地开发、离线使用或修改源码时使用：

```sh
git clone https://github.com/nrtzhou/pi-modulator.git
pi install /path/to/pi-modulator
```

把 `/path/to/pi-modulator` 替换为克隆后的实际绝对路径。使用 GitHub 源安装时不需要执行这一节。

### 临时试用（不写入设置）

```sh
pi -e /path/to/pi-modulator
```

`-e` 只在本次 Pi 启动时加载扩展，不修改 `~/.pi/agent/settings.json`。

### 安装到当前项目

```sh
pi install --local /path/to/pi-modulator
```

`--local`（别名 `-l`）把声明写入项目的 `.pi/settings.json`；项目包需要先授予项目信任才会加载。

### 确认安装

```sh
pi list
```

`pi list` 会显示当前配置的包。`pi config` 可以交互式启用、禁用某个包资源。

## 更新

```sh
# 更新所有已安装包
pi update --extensions

# 只更新 pi-modulator（source 使用 pi list 中显示的完整来源）
pi update git:github.com/nrtzhou/pi-modulator

# 同时更新 Pi 本身和所有包
pi update --all
```

注意：

- 单独运行 `pi update` 只更新 Pi 本身，不会更新已安装包。
- git 源如果固定在某个 tag 或 commit，`pi update --extensions` 不会移动该 ref；需要更新到新 ref 时重新指定来源或重新安装。
- 本地路径安装直接加载该目录，更新本地目录（例如 `git pull`）后重启 Pi 或执行 `/reload` 即可。
- 更新后重启 Pi（或在会话中 `/reload`）以加载新版本。

## 卸载

```sh
# 使用 pi list 中显示的完整来源
pi remove git:github.com/nrtzhou/pi-modulator
# 别名
pi uninstall git:github.com/nrtzhou/pi-modulator
```

本地路径或项目级安装时，传入对应的安装来源；项目级安装额外加 `--local`（或 `-l`）。卸载后可用 `pi list` 确认设置项已移除。若使用本地路径安装且不再需要，可自行删除本地克隆目录；git 源由 Pi 管理，不需要手动保留克隆目录。

如果只是暂时停用而不卸载，可使用 `pi config` 关闭该扩展资源。

## 会话开关

扩展默认启用。界面底部会显示 `modulator on` 或 `modulator off`，可用命令切换当前会话：

- `/modulator on`：启用提示。
- `/modulator off`：停止观察工具结果和投递提示。
- `/modulator status`：显示当前状态（`modulator: on` 或 `modulator: off`）。

切换开关会清空已观察历史和本轮暂存证据，避免把关闭期间的改动当成已观察。关闭只影响提示投递，不改写工具结果。`/reload` 会保留开关状态；新会话恢复默认启用。

## 兼容性与限制

- 已在 Pi 1.12.0、Node v26.15.0、Linux 环境完成隔离验收；详细结果见 [docs/compatibility.md](docs/compatibility.md)。
- `billion-context 0.1.219` 会向 `bash` 注入默认 `timeout: 60`，使实际执行参数与模型请求不一致，完整插件组合下 bash 规则会按改参规则静默。
- `pi-lens 4.9.0` 比 `pi-modulator` 先加载且在同一 `turn_end` 提出 `pilens:finding` 时，本回合提示会被抑制；`pi-lens` 前置拦截编辑失败时不会产生 `tool_result`，因此 R01 不会触发。
- 离线使用 `pi-lens` 时需设置 `PI_LENS_DISABLE_LSP_INSTALL=1` 与 `PI_LENS_DISABLE_TOOL_INSTALL=1`，避免其自动安装工具链时访问网络。
- 当前完成的是工程验收（79 项规则 × 3 类行为，共 1938 个断言），尚无真实模型效果评测证据；规则验收不等于已证明真实交付质量提升。见 [docs/acceptance.md](docs/acceptance.md) 与 [docs/evaluation.md](docs/evaluation.md)。

## 文档

- [docs/plan.md](docs/plan.md)：设计目标、边界与接入方案
- [docs/rules.md](docs/rules.md)：79 项规则及上游取舍
- [docs/acceptance.md](docs/acceptance.md)：逐项规则验收与证据索引
- [docs/compatibility.md](docs/compatibility.md)：Pi、Matt 与现有扩展兼容性验收
- [docs/evaluation.md](docs/evaluation.md)：离线评测与默认启用决策
- [docs/evidence.md](docs/evidence.md)：研究与实测记录
- [docs/rule-sources.md](docs/rule-sources.md)：规则来源与审计基线

## 开发

```sh
npm install
npm run typecheck
npm test
npm run check
```

评测工具：

```sh
node --test eval/test/
node eval/cli.mjs verify
```

完整测试包含环境依赖用例；缺少 `mypy` 或离线 `pnpm` 环境时，对应 F04/F07 用例会按设计跳过。规则工程验收与兼容性验收的完整复现命令见 [docs/acceptance.md](docs/acceptance.md) 与 [docs/compatibility.md](docs/compatibility.md)。
