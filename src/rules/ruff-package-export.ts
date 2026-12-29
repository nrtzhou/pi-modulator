import { SOURCE_LABEL } from "../budget.ts";
import { findPythonToolArgs, parseDirectCommand } from "../direct-command.ts";
import { normalizeDiagnosticText } from "../diagnostic-text.ts";
import { isPlainObject } from "../json.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: ruff / ruff-package-export (independent implementation).
export const F05_HINT =
  `${SOURCE_LABEL} ruff 检查退出 1，同条 F401 指向包初始化模块 __init__.py：该未使用导入可能承担公开导出；请核对调用方及 __all__ 或显式重导出约定，不要直接删除或自动修复。`;

const INIT_LOCATION = /^(?:[A-Za-z]:)?(?:[^\r\n:]*[/\\])?__init__\.py:\d+:\d+$/;
const CONCISE_INIT_F401 =
  /^(?:[A-Za-z]:)?(?:[^\r\n:]*[/\\])?__init__\.py:\d+:\d+:[ \t]*F401(?:\s*\[\*\])?[^\r\n]*\bimported but unused\b/;
const FULL_F401 =
  /^[ \t]*(?:F401(?:\s*\[\*\])?|error\[F401\]:)(?=\s)[^\r\n]*\bimported but unused\b/;
const ARROW_LOCATION = /^[ \t]*-->[ \t]+(.+?)[ \t]*$/;
const NON_CHECK_FLAGS = new Set([
  "--fix",
  "--fix-only",
  "--add-noqa",
  "--diff",
  "--statistics",
  "--watch",
  "-w",
  "--exit-zero",
]);

function isNonCheckingArgument(argument: string): boolean {
  if (NON_CHECK_FLAGS.has(argument)) return true;
  return argument.startsWith("--fix=") || argument.startsWith("--exit-zero=");
}

function hasPackageExportDiagnostic(output: string): boolean {
  const cleaned = normalizeDiagnosticText(output);
  if (cleaned === null) return false;
  const lines = cleaned.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (CONCISE_INIT_F401.test(line)) return true;
    if (!FULL_F401.test(line)) continue;
    const arrow = ARROW_LOCATION.exec(lines[index + 1] ?? "");
    if (arrow && INIT_LOCATION.test(arrow[1])) return true;
  }
  return false;
}

export function evaluateRuffPackageExport(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true || result.exitCode !== 1) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const tokens = parseDirectCommand(result.input.command);
  if (!tokens) return null;
  const args = findPythonToolArgs(tokens, "ruff");
  if (!args || args[0] !== "check") return null;
  if (args.some(isNonCheckingArgument)) return null;
  if (!hasPackageExportDiagnostic(result.bashOutput)) return null;
  return {
    ruleId: "F05",
    upstreamId: "ruff-package-export",
    priority: 50,
    factKey: `F05:ruff-package-export:${JSON.stringify(tokens)}`,
    hint: F05_HINT,
  };
}
