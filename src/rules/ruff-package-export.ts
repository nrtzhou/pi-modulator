import { SOURCE_LABEL } from "../budget.ts";
import { bashDiagnosticEvidence } from "../diagnostic-evidence.ts";
import { findPythonToolArgs } from "../direct-command.ts";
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

function hasPackageExportDiagnostic(cleaned: string): boolean {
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
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence || result.exitCode !== 1) return null;
  const args = findPythonToolArgs(evidence.words, "ruff");
  if (!args || args[0] !== "check") return null;
  if (args.some(isNonCheckingArgument)) return null;
  if (!hasPackageExportDiagnostic(evidence.output)) return null;
  return {
    ruleId: "F05",
    upstreamId: "ruff-package-export",
    priority: 50,
    factKey: `F05:ruff-package-export:${JSON.stringify(evidence.words)}`,
    hint: F05_HINT,
  };
}
