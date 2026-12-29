import { isPlainObject } from "./json.ts";
import { parseMigrationCommand, type MigrationFamily } from "./migration-command.ts";
import { normalizeMigrationOutput } from "./migration-output.ts";
import type { Candidate, VerifiedTurn } from "./types.ts";

export interface MigrationDiagnosticSpec {
  ruleId: string;
  upstreamId: string;
  priority: number;
  family: MigrationFamily;
  subcommands: readonly string[];
  matches: (output: string) => boolean;
  hint: string;
}

// Shared evidence gate for the migration diagnostics: a direct single bash
// invocation of the expected family/subcommand with a host non-zero exit code
// and a complete matching diagnostic. The pipeline has already rejected
// timeout, cancellation, truncation, redaction and state conflicts.
export function evaluateMigrationDiagnostic(result: VerifiedTurn, spec: MigrationDiagnosticSpec): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (result.exitCode === undefined || result.exitCode === 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const invocation = parseMigrationCommand(result.input.command);
  if (!invocation || invocation.family !== spec.family) return null;
  if (!spec.subcommands.includes(invocation.subcommand)) return null;
  const output = normalizeMigrationOutput(result.bashOutput);
  if (!output || !spec.matches(output)) return null;
  return {
    ruleId: spec.ruleId,
    upstreamId: spec.upstreamId,
    priority: spec.priority,
    factKey: `${spec.ruleId}:${spec.upstreamId}:${JSON.stringify(invocation.tokens)}`,
    hint: spec.hint,
  };
}
