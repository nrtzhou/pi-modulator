#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { TASKS_BY_ID } from "./fixtures/tasks.mjs";
import { verifyOfflineSample } from "./lib/offline-verify.mjs";
import { scoreWorkspace } from "./lib/scoring.mjs";
import { createIsolatedWorkspaces } from "./lib/workspace.mjs";

const USAGE = `pi-modulator 离线交付质量评测工具（不调用真实模型、付费服务、个人会话或生产遥测）

命令：
  verify [--work-root <dir>]
      运行自建离线样例与合成已知答案校验；输出 JSON，任何断言失败时退出码非 0。

  score --task <taskId> --workspace <dir>
      用任务的行为检查脚本独立评分已有工作区；输出 JSON。

  workspaces --task <taskId> --out <dir> --labels <labelA,labelB> [--variants labelA=base,labelB=fixed]
      从同一仓库起点生成彼此隔离的工作区和对照工作区；输出 JSON 描述。

  help
      显示本说明。

离线样例是合成已知答案，用于校验工具与统计口径，不是真实模型成绩。
`;

function fail(message) {
  process.stderr.write(`${message}\n`);
  return 2;
}

function parseVariantMap(raw) {
  if (!raw) return {};
  const variants = {};
  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf("=");
    if (separator <= 0 || separator === trimmed.length - 1) {
      throw new Error(`Invalid --variants entry "${trimmed}"; expected label=variant`);
    }
    const label = trimmed.slice(0, separator);
    const variant = trimmed.slice(separator + 1);
    if (Object.hasOwn(variants, label)) {
      throw new Error(`Duplicate --variants label "${label}"`);
    }
    variants[label] = variant;
  }
  return variants;
}

function run(argv) {
  const [command = "help", ...rest] = argv;
  if (command === "help" || command === "--help" || command === "-h") {
    process.stdout.write(USAGE);
    return 0;
  }

  try {
    if (command === "verify") {
      const { values } = parseArgs({
        args: rest,
        options: { "work-root": { type: "string" } },
        allowPositionals: false,
      });
      const result = verifyOfflineSample({ workRoot: values["work-root"] });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return result.ok ? 0 : 1;
    }

    if (command === "score") {
      const { values } = parseArgs({
        args: rest,
        options: {
          task: { type: "string" },
          workspace: { type: "string" },
        },
        allowPositionals: false,
      });
      if (!values.task || !values.workspace) {
        return fail("score requires --task <taskId> and --workspace <dir>");
      }
      const task = TASKS_BY_ID[values.task];
      if (!task) return fail(`Unknown task: ${values.task}`);
      const score = scoreWorkspace({
        workspaceDir: path.resolve(values.workspace),
        checks: task.behaviorChecks,
      });
      process.stdout.write(`${JSON.stringify(score, null, 2)}\n`);
      return score.status === "valid" ? 0 : 1;
    }

    if (command === "workspaces") {
      const { values } = parseArgs({
        args: rest,
        options: {
          task: { type: "string" },
          out: { type: "string" },
          labels: { type: "string" },
          variants: { type: "string" },
        },
        allowPositionals: false,
      });
      if (!values.task || !values.out || !values.labels) {
        return fail("workspaces requires --task <taskId>, --out <dir> and --labels <a,b>");
      }
      const task = TASKS_BY_ID[values.task];
      if (!task) return fail(`Unknown task: ${values.task}`);
      const labels = values.labels
        .split(",")
        .map((label) => label.trim())
        .filter(Boolean);
      const variants = parseVariantMap(values.variants);
      const workspaces = createIsolatedWorkspaces({
        task,
        rootDir: path.resolve(values.out),
        labels,
        variants,
      });
      process.stdout.write(`${JSON.stringify(workspaces, null, 2)}\n`);
      return 0;
    }

    return fail(`Unknown command: ${command}\n\n${USAGE}`);
  } catch (error) {
    return fail(error.message);
  }
}

process.exitCode = run(process.argv.slice(2));
