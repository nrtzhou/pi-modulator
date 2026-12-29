import { SOURCE_LABEL } from "../budget.ts";
import { bashDiagnosticEvidence } from "../diagnostic-evidence.ts";
import { findPythonToolArgs } from "../direct-command.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: python-mypy / mypy-untyped-import (independent implementation).
export const F04_HINT =
  `${SOURCE_LABEL} mypy 报告 import-untyped：模块缺少类型信息、存根或 py.typed 标记（非模块不存在）；请核对解释器与依赖类型支持，再决定添加存根或限定忽略。`;

const IMPORT_UNTYPED_MESSAGE =
  /\b(?:Library stubs not installed for|missing library stubs or py\.typed marker|found module but no type hints or library stubs|no type hints or library stubs)\b/;
const MISSING_MODULE_MESSAGE = /\b(?:Cannot find implementation or library stub for module named|No module named|module is not installed)\b/i;

function hasUntypedImportDiagnostic(cleaned: string): boolean {
  for (const line of cleaned.split("\n")) {
    if (!line.includes("[import-untyped]")) continue;
    if (line.includes("[import-not-found]")) continue;
    if (!/\berror:/.test(line)) continue;
    if (MISSING_MODULE_MESSAGE.test(line)) continue;
    if (IMPORT_UNTYPED_MESSAGE.test(line)) return true;
  }
  return false;
}

export function evaluateMypyUntypedImport(result: VerifiedTurn): Candidate | null {
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence) return null;
  const args = findPythonToolArgs(evidence.words, "mypy");
  if (!args) return null;
  if (!hasUntypedImportDiagnostic(evidence.output)) return null;
  return {
    ruleId: "F04",
    upstreamId: "mypy-untyped-import",
    priority: 50,
    factKey: `F04:mypy-untyped-import:${JSON.stringify(evidence.words)}`,
    hint: F04_HINT,
  };
}
