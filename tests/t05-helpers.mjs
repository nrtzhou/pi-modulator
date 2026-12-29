import { chmodSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { fixturesDir } from "./harness.mjs";

export const T05_HINTS = {
  F04:
    "[pi-modulator · 观察，非工具原文] mypy 报告 import-untyped：模块缺少类型信息、存根或 py.typed 标记（非模块不存在）；请核对解释器与依赖类型支持，再决定添加存根或限定忽略。",
  F05:
    "[pi-modulator · 观察，非工具原文] ruff 检查退出 1，同条 F401 指向包初始化模块 __init__.py：该未使用导入可能承担公开导出；请核对调用方及 __all__ 或显式重导出约定，不要直接删除或自动修复。",
  F06:
    "[pi-modulator · 观察，非工具原文] uv 报 uv.lock 已过期，且诊断中的 --check/--locked 与本次调用选项一致；这不等于环境安装失败，也不决定应刷新锁还是复现旧环境，请按项目约束保留该检查。",
  F07:
    "[pi-modulator · 观察，非工具原文] pnpm 拒绝在工作区根添加依赖（ERR_PNPM_ADDING_TO_ROOT）：请定位实际使用该依赖的工作区成员包并按需区分运行时与开发依赖；不建议强制在根添加。",
  F08:
    "[pi-modulator · 观察，非工具原文] pnpm 安装因锁文件与输入不符而失败（ERR_PNPM_OUTDATED_LOCKFILE）：这不是网络或获取失败，请按项目锁定版本核对清单与锁文件差异，保留可复现安装检查。",
};

export function installStubTools(project, toolNames) {
  const source = join(fixturesDir, "t05-stub.cjs");
  for (const name of toolNames) {
    const target = join(project.binDir, name);
    copyFileSync(source, target);
    chmodSync(target, 0o755);
  }
}

export function stubEnv(entries) {
  return { T05_STUB_MAP: JSON.stringify(entries) };
}

export function assertHintWithinLimit(hint) {
  if (Buffer.byteLength(hint, "utf8") > 256) {
    throw new Error(`hint exceeds 256 UTF-8 bytes: ${Buffer.byteLength(hint, "utf8")}`);
  }
}
