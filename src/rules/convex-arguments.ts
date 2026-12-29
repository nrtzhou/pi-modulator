import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  collectEditTransition,
  declaredDependency,
  findOwningPackage,
  packageRelativePath,
  parseModuleImports,
  parseObjectProperties,
} from "../framework-edit-evidence.ts";

// Upstream ID: convex / convex-arguments (independent implementation).
export const E15_RULE_ID = "E15";
export const E15_UPSTREAM_ID = "convex-arguments";
export const E15_PRIORITY = 55;

const PUBLIC_REGISTRATION = /\bexport\s+const\s+\w+\s*=\s*(query|mutation|action)\s*\(\s*\{/g;
const HANDLER_METHOD = /^(?:async\s+)?(handler)\s*(\([\s\S]*)$/;

function generatedServerSpecifier(path: string): string {
  const depth = path.split("/").length - 2;
  return `${depth > 0 ? "../".repeat(depth) : "./"}_generated/server`;
}

function hasSecondHandlerArgument(handler: string): boolean {
  const params = handler
    .replace(/^(?:async\b\s*)?(?:function\b\s*(?:[\w$]+\s*)?)?/, "")
    .replace(/^\(\s*\{[\w$,:\s]*\}/, "(context");
  return /^\(\s*[\w$]+\s*(?::\s*[\w$.]+\s*)?,\s*(?:[A-Za-z_$]|\{)/.test(params);
}

function countPublicUnvalidatedHandlers(text: string, path: string): number {
  if (!path.startsWith("convex/") || path.includes("/_generated/")) return 0;
  const server = generatedServerSpecifier(path);
  const { code, has } = parseModuleImports(text);
  let count = 0;
  for (const match of code.matchAll(PUBLIC_REGISTRATION)) {
    const kind = match[1];
    if (!has(server, kind) && !has(`${server}.js`, kind)) continue;
    const fields = parseObjectProperties(code, match.index + match[0].length, HANDLER_METHOD);
    if (!fields || fields.has("args")) continue;
    const handler = fields.get("handler");
    if (handler === undefined || !hasSecondHandlerArgument(handler)) continue;
    count += 1;
  }
  return count;
}

export function evaluateConvexArguments(result: VerifiedTurn): Candidate | null {
  const transition = collectEditTransition(result);
  if (!transition) return null;
  if (!/\.[jt]s$/.test(transition.path)) return null;
  const pkg = findOwningPackage(result, transition.path);
  if (!pkg || declaredDependency(pkg.data, "convex") === null) return null;
  const relativePath = packageRelativePath(pkg, transition.path);
  if (!relativePath) return null;
  const beforeCount = countPublicUnvalidatedHandlers(transition.before, relativePath);
  const afterCount = countPublicUnvalidatedHandlers(transition.after, relativePath);
  if (afterCount === 0 || afterCount <= beforeCount) return null;
  const hint = `${SOURCE_LABEL} 本次修改在 ${transition.path} 为公开 Convex 处理器新增参数，完整注册对象未见 args 校验；请核对是否缺少参数校验器。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E15_RULE_ID,
    upstreamId: E15_UPSTREAM_ID,
    priority: E15_PRIORITY,
    factKey: `${E15_RULE_ID}:${E15_UPSTREAM_ID}:${JSON.stringify([transition.path, afterCount])}`,
    hint,
  };
}
