import type { VerifiedRecord } from "./history.ts";
import type { VerifiedTurn } from "./types.ts";
import { findProjectedRecord } from "./history-projection.ts";
import { isPlainObject } from "./json.ts";
import { parseStackCommand } from "./stack-command.ts";
import { isKnownReadOnlyGitCommand } from "./git-evidence.ts";
import { parseGitStatusCommand, parseGitStatusOutput, type GitStatusSummary } from "./git-status.ts";
import { hasUnsafeTextMarkers } from "./tools.ts";
import { containsSensitiveText } from "./sensitive.ts";
import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { firstTextBlock } from "./host-result.ts";

export interface GitStatusBaseline {
  record: VerifiedRecord;
  summary: GitStatusSummary;
}

function projectedStatusText(projected: { resultContent: Array<{ type: string; text?: string }> }): string | null {
  const first = firstTextBlock(projected.resultContent);
  if (first === null) return null;
  const text = normalizeDiagnosticText(first);
  if (text === null) return null;
  if (text !== "(no output)" && (hasUnsafeTextMarkers(text) || containsSensitiveText(text))) return null;
  return text === "(no output)" ? "" : text;
}

// Walk the verified recent history backwards from the current turn. The first
// visible status snapshot decides the pre-stage state; unknown operations,
// failed commands or unverifiable projections invalidate older snapshots.
export function findLatestVisibleGitStatusBaseline(result: VerifiedTurn): GitStatusBaseline | null {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    const projected = findProjectedRecord(result, record);
    if (!projected) return null;
    if (record.toolName === "bash") {
      if (record.isError !== false || record.exitCode !== 0) return null;
      if (!isPlainObject(projected.args) || typeof projected.args.command !== "string") return null;
      const words = parseStackCommand(projected.args.command);
      if (!words) return null;
      const statusMode = words[0] === "git" && words[1] === "status" ? parseGitStatusCommand(words) : null;
      if (statusMode) {
        const text = projectedStatusText(projected);
        if (text === null) return null;
        const summary = parseGitStatusOutput(statusMode, text);
        if (!summary || !summary.hasChanges) return null;
        return { record, summary };
      }
      if (isKnownReadOnlyGitCommand(words)) continue;
      return null;
    }
    if (record.toolName === "edit" || record.toolName === "write") {
      if (record.isError === false && !projected.path) return null;
      continue;
    }
    if (record.toolName === "read") continue;
    return null;
  }
  return null;
}
