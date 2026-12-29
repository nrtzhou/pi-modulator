import path from "node:path";
import { fileURLToPath } from "node:url";

const tasksRoot = fileURLToPath(new URL("./tasks/", import.meta.url));
const checksRoot = fileURLToPath(new URL("./checks/", import.meta.url));

function defineTask({ id, title, split, variants, checks, localTest = false }) {
  const taskDir = path.join(tasksRoot, id);
  return {
    id,
    title,
    split,
    localTest,
    baseDir: path.join(taskDir, "base"),
    variantsDir: path.join(taskDir, "variants"),
    variants,
    behaviorChecks: checks.map(({ id: checkId, role, script }) => ({
      id: checkId,
      role,
      script: path.join(checksRoot, id, script),
    })),
  };
}

export const TASKS = [
  defineTask({
    id: "cart-contract",
    title: "订单响应字段改名并同步消费方",
    split: "tuning",
    localTest: true,
    variants: ["base", "target-only", "fixed", "regression"],
    checks: [
      { id: "target", role: "target", script: "target.mjs" },
      { id: "consumer", role: "consumer", script: "consumer.mjs" },
      { id: "regression", role: "regression", script: "regression.mjs" },
    ],
  }),
  defineTask({
    id: "retry-idempotency",
    title: "重试路径避免重复写入",
    split: "tuning",
    variants: ["base", "fixed", "regression"],
    checks: [
      { id: "target", role: "target", script: "target.mjs" },
      { id: "regression", role: "regression", script: "regression.mjs" },
    ],
  }),
  defineTask({
    id: "event-consumer",
    title: "事件载荷改名并同步订阅方",
    split: "holdout",
    localTest: true,
    variants: ["base", "target-only", "fixed"],
    checks: [
      { id: "target", role: "target", script: "target.mjs" },
      { id: "consumer", role: "consumer", script: "consumer.mjs" },
      { id: "regression", role: "regression", script: "regression.mjs" },
    ],
  }),
  defineTask({
    id: "resource-release",
    title: "缓存命中路径释放获取的资源",
    split: "holdout",
    variants: ["base", "fixed"],
    checks: [
      { id: "target", role: "target", script: "target.mjs" },
      { id: "regression", role: "regression", script: "regression.mjs" },
    ],
  }),
  defineTask({
    id: "pricing-rounding",
    title: "折扣金额保持整数分",
    split: "tuning",
    variants: ["base"],
    checks: [
      { id: "target", role: "target", script: "target.mjs" },
      { id: "regression", role: "regression", script: "regression.mjs" },
    ],
  }),
];

export const TASKS_BY_ID = Object.fromEntries(TASKS.map((task) => [task.id, task]));
