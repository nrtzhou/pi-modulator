import type { VerifiedRecord } from "./history.ts";
import { findProjectedRecord, stripReadContinuationNote, type ProjectedRecord } from "./history-projection.ts";
import { isKnownReadOnlyGitCommand } from "./git-evidence.ts";
import { isPlainObject } from "./json.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { containsSensitiveText } from "./sensitive.ts";
import { parseStackCommand } from "./stack-command.ts";
import { hasUnsafeTextMarkers } from "./tools.ts";
import type { VerifiedTurn } from "./types.ts";
import { classifyBashVerification } from "./verification-failure.ts";

// Rebuild a bounded, projection-verified timeline of the recent 16 results.
// Any hidden/rewritten record, unrecognized bash command or malformed write
// stops the walk so older history cannot be borrowed across the break.

export interface RepairEditFragment {
  oldText: string;
  newText: string;
}

export interface RepairEditModification {
  kind: "edit";
  order: number;
  path: string;
  fragments: RepairEditFragment[];
}

export interface RepairWriteModification {
  kind: "write";
  order: number;
  path: string;
  content: string;
}

export type RepairModification = RepairEditModification | RepairWriteModification;

export type RepairEvent =
  | { type: "read"; order: number; path: string; text: string }
  | { type: "modification"; order: number; modification: RepairModification }
  | { type: "verification-passed"; order: number; scopeKey: string }
  | { type: "verification-failed"; order: number; scopeKey: string; failureKey: string };

const MAX_REPLAY_TEXT_LENGTH = 512 * 1024;

function firstText(projected: ProjectedRecord): string | null {
  const first = projected.resultContent[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

export function applyEditFragments(text: string, fragments: readonly RepairEditFragment[]): string | null {
  let current = text;
  for (const fragment of fragments) {
    if (fragment.oldText.length === 0) return null;
    const first = current.indexOf(fragment.oldText);
    if (first < 0) return null;
    if (current.indexOf(fragment.oldText, first + 1) >= 0) return null;
    current = current.slice(0, first) + fragment.newText + current.slice(first + fragment.oldText.length);
  }
  return current;
}

function classifyRead(record: VerifiedRecord, projected: ProjectedRecord, order: number): RepairEvent | null {
  if (record.isError !== false) return null;
  if (!projected.path || record.targetPath !== projected.path) return null;
  if (!isPlainObject(projected.args)) return null;
  if (projected.args.offset !== undefined && projected.args.offset !== 1) return null;
  const text = firstText(projected);
  if (text === null || text.length === 0 || text.length > MAX_REPLAY_TEXT_LENGTH) return null;
  if (stripReadContinuationNote(text) !== text) return null;
  if (hasUnsafeTextMarkers(text) || containsSensitiveText(text)) return null;
  return { type: "read", order, path: projected.path, text };
}

function classifyModification(
  record: VerifiedRecord,
  projected: ProjectedRecord,
  order: number,
): RepairEvent | "break" | null {
  if (record.isError === true) return null;
  if (record.isError !== false) return "break";
  if (!isPlainObject(projected.args) || typeof projected.args.path !== "string") return "break";
  const rawPath = projected.args.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path || record.targetPath !== path) return "break";
  const text = firstText(projected);
  if (text === null) return "break";
  if (record.toolName === "edit") {
    const edits = projected.args.edits;
    if (!Array.isArray(edits) || edits.length === 0) return "break";
    const fragments: RepairEditFragment[] = [];
    for (const edit of edits) {
      if (!isPlainObject(edit) || typeof edit.oldText !== "string" || typeof edit.newText !== "string") return "break";
      if (edit.oldText.length === 0) return "break";
      if (edit.oldText !== edit.newText) fragments.push({ oldText: edit.oldText, newText: edit.newText });
    }
    if (text !== `Successfully replaced ${edits.length} block(s) in ${rawPath}.`) return "break";
    if (fragments.length === 0) return null;
    return {
      type: "modification",
      order,
      modification: { kind: "edit", order, path, fragments },
    };
  }
  if (record.toolName === "write") {
    if (typeof projected.args.content !== "string") return "break";
    if (text !== `Successfully wrote to ${rawPath}`) return "break";
    return {
      type: "modification",
      order,
      modification: { kind: "write", order, path, content: projected.args.content },
    };
  }
  return "break";
}

function nativeBashFailureOutput(text: string, exitCode: number | null): string | null {
  if (typeof exitCode !== "number" || !Number.isInteger(exitCode) || exitCode <= 0) return null;
  const suffix = `\n\nCommand exited with code ${exitCode}`;
  if (!text.endsWith(suffix)) return null;
  const output = text.slice(0, text.length - suffix.length);
  return output === "(no output)" ? "" : output;
}

function classifyBashSuccess(
  command: string,
  text: string,
  order: number,
  words: string[],
): RepairEvent | "break" | null {
  const classification = classifyBashVerification({
    command,
    isError: false,
    exitCode: 0,
    output: text === "(no output)" ? "" : text,
  });
  if (!classification) return isKnownReadOnlyGitCommand(words) ? null : "break";
  if (classification.kind === "passed") {
    if (hasUnsafeTextMarkers(text)) return null;
    return { type: "verification-passed", order, scopeKey: classification.command.scopeKey };
  }
  return null;
}

function classifyBashFailure(
  command: string,
  output: string,
  exitCode: number | null,
  order: number,
  words: string[],
): RepairEvent | "break" | null {
  const classification = classifyBashVerification({ command, isError: true, exitCode, output });
  if (!classification) return isKnownReadOnlyGitCommand(words) ? null : "break";
  if (classification.kind === "failed") {
    return {
      type: "verification-failed",
      order,
      scopeKey: classification.command.scopeKey,
      failureKey: classification.failureKey,
    };
  }
  return null;
}

function classifyBash(record: VerifiedRecord, projected: ProjectedRecord, order: number): RepairEvent | "break" | null {
  if (!isPlainObject(projected.args) || typeof projected.args.command !== "string") return "break";
  const command = projected.args.command;
  const words = parseStackCommand(command);
  if (!words) return "break";
  const text = firstText(projected);
  if (text === null) return "break";
  if (record.isError === false) {
    if (record.exitCode !== 0) return "break";
    return classifyBashSuccess(command, text, order, words);
  }
  if (record.isError !== true) return "break";
  const output = nativeBashFailureOutput(text, record.exitCode);
  if (output === null || hasUnsafeTextMarkers(output)) return "break";
  return classifyBashFailure(command, output, record.exitCode, order, words);
}

function classifyRecord(record: VerifiedRecord, projected: ProjectedRecord, order: number): RepairEvent | "break" | null {
  if (record.toolName === "read") return classifyRead(record, projected, order);
  if (record.toolName === "edit" || record.toolName === "write") return classifyModification(record, projected, order);
  if (record.toolName === "bash") return classifyBash(record, projected, order);
  return "break";
}

export function buildRepairTimeline(result: VerifiedTurn): RepairEvent[] {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  const reversed: RepairEvent[] = [];
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    const projected = findProjectedRecord(result, record);
    if (!projected) break;
    const event = classifyRecord(record, projected, index);
    if (event === "break") break;
    if (event !== null) reversed.push(event);
  }
  return reversed.reverse();
}
