import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SOURCE_LABEL } from "./harness.mjs";
import { runT03 } from "./t03-harness.mjs";
import { resetProjectRepo } from "./t11-helpers.mjs";

export const QUESTION = "WAIT_CONFIRMATION?";
export const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

export function e13Hint(path) {
  return `${SOURCE_LABEL} 本次修改在 ${path} 为 standalone:false 的 Angular 组件新增组件级 imports；非独立组件的 imports 不属于组件元数据，请核对所属 NgModule。`;
}

export function e14Hint(path) {
  return `${SOURCE_LABEL} 本次修改在 ${path} 直接修改了 defineProps 绑定或其数组；props 为只读输入，请核对是否应改用局部副本或向父组件发出事件。`;
}

export function e15Hint(path) {
  return `${SOURCE_LABEL} 本次修改在 ${path} 为公开 Convex 处理器新增参数，完整注册对象未见 args 校验；请核对是否缺少参数校验器。`;
}

export function e16Hint(path) {
  return `${SOURCE_LABEL} 本次修改在 ${path} 的 Valdi 类组件文件新增 React Hook；请核对该渲染器是否支持 React Hook 或应改用 Valdi 生命周期。`;
}

export function e17Hint(path) {
  return `${SOURCE_LABEL} 本次修改在 ${path} 移除唯一显式 @config 指令但保留 Tailwind v4 导入；仅描述本文件变化，不推断构建产物，请核对配置是否需要加载。`;
}

export function writeFiles(project, files) {
  for (const [path, content] of Object.entries(files)) {
    const target = join(project.projectDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

export function readCall(path) {
  return { kind: "toolCalls", calls: [{ name: "read", args: { path } }] };
}

export function editCall(path, oldText, newText) {
  return { kind: "toolCalls", calls: [{ name: "edit", args: { path, edits: [{ oldText, newText }] } }] };
}

export function writeCall(path, content) {
  return { kind: "toolCalls", calls: [{ name: "write", args: { path, content } }] };
}

export function runFrameworkPair(project, prepare, options) {
  resetProjectRepo(project);
  prepare();
  const baseline = runT03(project, { ...options, product: false });
  resetProjectRepo(project);
  prepare();
  const loaded = runT03(project, { ...options, product: true });
  return { baseline, loaded };
}
