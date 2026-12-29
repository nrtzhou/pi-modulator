import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SOURCE_LABEL } from "./harness.mjs";
import { runT03 } from "./t03-harness.mjs";
import { resetProjectRepo } from "./t11-helpers.mjs";

export const QUESTION = "WAIT_CONFIRMATION?";
export const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

export function writeFiles(project, files) {
  for (const [path, content] of Object.entries(files)) {
    const target = join(project.projectDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

export function readCall(path, args = {}) {
  return { kind: "toolCalls", calls: [{ name: "read", args: { path, ...args } }] };
}

export function editCall(path, oldText, newText) {
  return { kind: "toolCalls", calls: [{ name: "edit", args: { path, edits: [{ oldText, newText }] } }] };
}

export function writeCall(path, content) {
  return { kind: "toolCalls", calls: [{ name: "write", args: { path, content } }] };
}

export function textCall(text) {
  return { kind: "text", text };
}

export function stepResponses(steps) {
  return [...steps, textCall(QUESTION), textCall(SENTINEL)];
}

export function runContractPair(project, prepare, options = {}) {
  resetProjectRepo(project);
  prepare();
  const baseline = runT03(project, { ...options, product: false });
  resetProjectRepo(project);
  prepare();
  const loaded = runT03(project, { ...options, product: true });
  return { baseline, loaded };
}

export function e40FunctionHint(path, fn, oldValue, newValue, site) {
  return `${SOURCE_LABEL} 本次编辑改变 ${path} 导出函数 ${fn} 的失败判别值（旧 ${oldValue}，新 ${newValue}）；此前读取的 ${site} 仍按旧判别值处理（未重新检查）。`;
}

export function e40FunctionFallbackHint(path, fn, site) {
  return `${SOURCE_LABEL} 本次编辑改变 ${path} 导出函数 ${fn} 的失败判别值；此前读取的 ${site} 仍按旧判别值处理（未重新检查）。`;
}

export function e40NullableThrowHint(path, fn, site) {
  return `${SOURCE_LABEL} 本次编辑使 ${path} 导出函数 ${fn} 改为抛出异常；此前读取的 ${site} 仍在 try/catch 外按旧空值分支处理（未重新检查）。`;
}

export function e40ClassHint(path, cls, oldValue, newValue, site) {
  return `${SOURCE_LABEL} 本次编辑改变 ${path} 导出异常类 ${cls} 的判别值（旧 ${oldValue}，新 ${newValue}）；此前读取的 ${site} 仍按旧判别值处理（未重新检查）。`;
}

export function e40ClassFallbackHint(path, cls, site) {
  return `${SOURCE_LABEL} 本次编辑改变 ${path} 导出异常类 ${cls} 的判别值；此前读取的 ${site} 仍按旧判别值处理（未重新检查）。`;
}

export function e41Hint(path, fn, key, site) {
  return `${SOURCE_LABEL} 本次编辑移除 ${path} 导出函数 ${fn} 返回对象的顶层键 ${key}；此前读取的 ${site} 仍取该键（未重新检查）。`;
}

export function e41FallbackHint(path, fn, site) {
  return `${SOURCE_LABEL} 本次编辑移除 ${path} 导出函数 ${fn} 返回对象的顶层键；此前读取的 ${site} 仍取该键（未重新检查）。`;
}

export function e42Hint(path, fn, types, site) {
  return `${SOURCE_LABEL} 本次编辑使 ${path} 导出函数 ${fn} 返回值新增非普通 JSON 值（${types}）；此前读取的 ${site} 仍直接 JSON 序列化该结果（未重新检查）。`;
}

export function e42FallbackHint(path, fn, site) {
  return `${SOURCE_LABEL} 本次编辑使 ${path} 导出函数 ${fn} 返回值新增非普通 JSON 值；此前读取的 ${site} 仍直接 JSON 序列化该结果（未重新检查）。`;
}
