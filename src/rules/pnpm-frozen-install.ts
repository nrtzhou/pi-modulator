import { SOURCE_LABEL } from "../budget.ts";
import { bashDiagnosticEvidence } from "../diagnostic-evidence.ts";
import { parsePnpmInvocation } from "../pnpm-command.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: pnpm / pnpm-frozen-install (independent implementation).
export const F08_HINT =
  `${SOURCE_LABEL} pnpm 安装因锁文件与输入不符而失败（ERR_PNPM_OUTDATED_LOCKFILE）：这不是网络或获取失败，请按项目锁定版本核对清单与锁文件差异，保留可复现安装检查。`;

const OUTDATED_LOCKFILE_ERROR =
  /^[ \t]*(?:Error:[ \t]*)?ERR_PNPM_(?:FROZEN_LOCKFILE_WITH_)?OUTDATED_LOCKFILE\b/;
const NETWORK_ERROR = /^[ \t]*(?:Error:[ \t]*)?ERR_PNPM_[A-Z0-9_]*(?:FETCH|NETWORK)[A-Z0-9_]*\b/;
const CONTRADICTING_INSTALL_OPTIONS = new Set(["--no-frozen-lockfile", "--fix-lockfile"]);

function hasOutdatedLockfileDiagnostic(cleaned: string): boolean {
  let outdated = false;
  for (const line of cleaned.split("\n")) {
    if (NETWORK_ERROR.test(line)) return false;
    if (OUTDATED_LOCKFILE_ERROR.test(line)) outdated = true;
  }
  return outdated;
}

export function evaluatePnpmFrozenInstall(result: VerifiedTurn): Candidate | null {
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence) return null;
  const invocation = parsePnpmInvocation(evidence.words);
  if (!invocation || (invocation.action !== "install" && invocation.action !== "i")) return null;
  if (invocation.args.some((argument) => CONTRADICTING_INSTALL_OPTIONS.has(argument))) return null;
  if (!hasOutdatedLockfileDiagnostic(evidence.output)) return null;
  return {
    ruleId: "F08",
    upstreamId: "pnpm-frozen-install",
    priority: 50,
    factKey: `F08:pnpm-frozen-install:${JSON.stringify(evidence.words)}`,
    hint: F08_HINT,
  };
}
