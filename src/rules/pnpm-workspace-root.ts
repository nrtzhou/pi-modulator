import { SOURCE_LABEL } from "../budget.ts";
import { parseDirectCommand } from "../direct-command.ts";
import { normalizeDiagnosticText } from "../diagnostic-text.ts";
import { isPlainObject } from "../json.ts";
import { parsePnpmInvocation } from "../pnpm-command.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: pnpm / pnpm-workspace-root (independent implementation).
export const F07_HINT =
  `${SOURCE_LABEL} pnpm 拒绝在工作区根添加依赖（ERR_PNPM_ADDING_TO_ROOT）：请定位实际使用该依赖的工作区成员包并按需区分运行时与开发依赖；不建议强制在根添加。`;

const ADDING_TO_ROOT_ERROR = /^[ \t]*(?:Error:[ \t]*)?ERR_PNPM_ADDING_TO_ROOT\b/;
const CONTRADICTING_ADD_OPTIONS = new Set([
  "-w",
  "--workspace-root",
  "-g",
  "--global",
]);

function hasAddingToRootDiagnostic(output: string): boolean {
  const cleaned = normalizeDiagnosticText(output);
  if (cleaned === null) return false;
  return cleaned.split("\n").some((line) => ADDING_TO_ROOT_ERROR.test(line));
}

function hasContradictingAddOption(args: string[]): boolean {
  return args.some(
    (argument) =>
      CONTRADICTING_ADD_OPTIONS.has(argument) || argument.startsWith("--workspace-root="),
  );
}

export function evaluatePnpmWorkspaceRoot(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || result.exitCode <= 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const tokens = parseDirectCommand(result.input.command);
  if (!tokens) return null;
  const invocation = parsePnpmInvocation(tokens);
  if (!invocation || invocation.action !== "add") return null;
  if (hasContradictingAddOption(invocation.args)) return null;
  if (!hasAddingToRootDiagnostic(result.bashOutput)) return null;
  return {
    ruleId: "F07",
    upstreamId: "pnpm-workspace-root",
    priority: 50,
    factKey: `F07:pnpm-workspace-root:${JSON.stringify(tokens)}`,
    hint: F07_HINT,
  };
}
