import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  contextEditEntries,
  finalAssistantText,
  normalizedOriginalEvents,
  normalizedProviderRequests,
  SOURCE_LABEL,
} from "./harness.mjs";

export function f21Hint(service) {
  return `${SOURCE_LABEL} Compose 目标服务「${service}」当前未运行，exec 未进入原容器；新建的或一次性的容器不是原容器，不据此启动或重建服务。`;
}

export const F22_HINT =
  `${SOURCE_LABEL} Terraform apply 报告保存的计划已过期，本次未应用；这与普通应用失败不同，不授权重新生成或应用计划。`;

export const F23_HINT =
  `${SOURCE_LABEL} Terraform 该操作未能获取状态锁，本次未执行；这不说明锁已失效或可删除，请核对工作区、后端与锁持有者。`;

export const F24_NON_FAST_FORWARD_HINT =
  `${SOURCE_LABEL} 本次 git push 有引用因非快进被拒（远端历史与本地不同）；请先核对目标与引用，这不授权强制推送。`;

export const F24_FETCH_FIRST_HINT =
  `${SOURCE_LABEL} 本次 git push 有引用因需先获取被拒（远端有本地未见的提交）；请先核对目标与引用，这不授权强制推送。`;

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function writeCommandStub(project, commandName, cases, options = {}) {
  const lines = ["#!/bin/sh"];
  if (options.sleepEnv) {
    lines.push(`if [ -n "$${options.sleepEnv}" ]; then sleep "$${options.sleepEnv}"; fi`);
  }
  lines.push('case "$*" in');
  for (const item of cases) {
    lines.push(`  ${shellQuote(item.match)}) printf '%s' ${shellQuote(item.output)}; exit ${item.exit ?? 0};;`);
  }
  lines.push(
    `  *) printf '%s' ${shellQuote(options.defaultOutput ?? "")}; exit ${options.defaultExit ?? 0};;`,
  );
  lines.push("esac");
  writeFileSync(join(project.binDir, commandName), `${lines.join("\n")}\n`);
  chmodSync(join(project.binDir, commandName), 0o755);
}

export function assertWorkflowParity(baseline, loaded) {
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(contextEditEntries(baseline).length, 0);
  assert.equal(loaded.providerRequests.length, baseline.providerRequests.length);
  assert.equal(finalAssistantText(loaded), finalAssistantText(baseline));
  assert.deepEqual(normalizedProviderRequests(loaded, true), normalizedProviderRequests(baseline, false));
  assert.deepEqual(normalizedOriginalEvents(loaded), normalizedOriginalEvents(baseline));
}

export function assertSilentRun(baseline, loaded) {
  assertWorkflowParity(baseline, loaded);
  assert.equal(contextEditEntries(loaded).length, 0);
}

export function assertHintDeliveries(baseline, loaded, expectedHints) {
  assertWorkflowParity(baseline, loaded);
  const edits = contextEditEntries(loaded);
  assert.equal(edits.length, expectedHints.length);
  for (let index = 0; index < expectedHints.length; index += 1) {
    const edit = edits[index];
    assert.equal(edit.type, "context_edit");
    assert.equal(edit.replacement.content.at(-1).type, "text");
    assert.equal(edit.replacement.content.at(-1).text, expectedHints[index]);
    assert.ok(Buffer.byteLength(expectedHints[index], "utf8") <= 256);
  }
  return edits;
}
