import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { parseDirectNextCommand } from "../web-mobile-command.ts";
import { isNextClientHookErrorOutput } from "../web-mobile-output.ts";

// Upstream ID: nextjs / next-client-hook (independent implementation).
export const F18_HINT =
  `${SOURCE_LABEL} Next.js 开发或构建报服务端组件引用了客户端 Hook；请沿导入链核对，把交互部分收进最小客户端边界并保留服务端数据访问，不要因此把整页切为客户端组件。`;

export function evaluateNextClientHook(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true || typeof result.exitCode !== "number" || result.exitCode === 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const parsed = parseDirectNextCommand(result.input.command);
  if (!parsed) return null;
  if (!isNextClientHookErrorOutput(result.bashOutput)) return null;
  return {
    ruleId: "F18",
    upstreamId: "next-client-hook",
    priority: 50,
    factKey: `F18:next-client-hook:${JSON.stringify(parsed.tokens)}`,
    hint: F18_HINT,
  };
}
