import { sameCanonical, isPlainObject } from "./json.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { containsSensitiveText } from "./sensitive.ts";
import { hasUnsafeTextMarkers, parseTextBlocks } from "./tools.ts";
import type { ContentBlock, VerifiedTurn } from "./types.ts";
import type { VerifiedRecord } from "./history.ts";

const READ_CONTINUATION_NOTE = /\n\n\[\d+ more lines in file\. Use offset=\d+ to continue\.\]\n?$/;
const MAX_READ_OFFSET = 1_000_000;

export interface ProjectedRecord {
  args: Record<string, unknown>;
  resultContent: ContentBlock[];
  path: string | null;
}

export interface ValidReadRecord {
  record: VerifiedRecord;
  path: string;
  offset: number;
  text: string;
  symbols: Array<{ name: string; line: number }>;
}

export function findProjectedRecord(result: VerifiedTurn, record: VerifiedRecord): ProjectedRecord | null {
  const entry = result.contextEntries.find(
    (item) => isPlainObject(item) && isPlainObject(item.sourceEntry) && item.sourceEntry.id === record.entryId,
  );
  if (!entry || !Array.isArray(entry.messages) || entry.messages.length !== 1) return null;
  const projected = entry.messages[0];
  if (!isPlainObject(projected) || projected.role !== "toolResult") return null;
  if (projected.toolCallId !== record.toolCallId || projected.toolName !== record.toolName) return null;
  if (projected.isError !== record.isError) return null;
  const resultContent = parseTextBlocks(projected.content);
  if (!resultContent || resultContent.length === 0) return null;
  const sourceMessage = entry.sourceEntry.message;
  if (isPlainObject(sourceMessage) && Array.isArray(sourceMessage.content)) {
    const sourceContent = parseTextBlocks(sourceMessage.content);
    if (!sourceContent || sourceContent.length === 0 || !sameCanonical(sourceContent[0], resultContent[0])) return null;
  }

  const resultMessages = result.contextMessages.filter(
    (message) => isPlainObject(message) && message.role === "toolResult" && message.toolCallId === record.toolCallId,
  );
  if (resultMessages.length !== 1) return null;
  const message = resultMessages[0];
  if (message.toolName !== record.toolName || message.isError !== record.isError) return null;
  if (!sameCanonical(message.content, resultContent)) return null;

  const calls: Record<string, unknown>[] = [];
  for (const item of result.contextMessages) {
    if (!isPlainObject(item) || item.role !== "assistant" || !Array.isArray(item.content)) continue;
    for (const block of item.content) {
      if (isPlainObject(block) && block.type === "toolCall" && block.id === record.toolCallId) calls.push(block);
    }
  }
  if (calls.length !== 1) return null;
  const call = calls[0];
  if (call.name !== record.toolName || !isPlainObject(call.arguments)) return null;
  const path = normalizeSafeRelativePath(call.arguments.path);
  if (record.targetPath && path !== record.targetPath) return null;
  return { args: call.arguments, resultContent, path };
}

function readOffset(args: Record<string, unknown>): number | null {
  if (args.offset === undefined) return 1;
  if (typeof args.offset !== "number" || !Number.isInteger(args.offset) || args.offset < 1 || args.offset > MAX_READ_OFFSET) {
    return null;
  }
  return args.offset;
}

export function stripReadContinuationNote(text: string): string {
  return text.replace(READ_CONTINUATION_NOTE, "");
}

function extractSymbols(path: string, text: string, offset: number): Array<{ name: string; line: number }> {
  const symbols: Array<{ name: string; line: number }> = [];
  const lines = stripReadContinuationNote(text).split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const patterns: RegExp[] = [
      /^\s*(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/,
      /^\s*pub(?:\([^)]*\))?\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
      /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
      /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\b/,
    ];
    let name: string | null = null;
    for (const pattern of patterns) {
      const match = pattern.exec(line);
      if (match) {
        name = match[1];
        break;
      }
    }
    if (!name) continue;
    if (name.length > 64 || containsSensitiveText(name)) continue;
    symbols.push({ name, line: offset + index });
  }
  return symbols;
}

export function collectValidReadHistory(result: VerifiedTurn): ValidReadRecord[] {
  const records = Array.isArray(result.priorHistory) ? result.priorHistory : [];
  const projected = records.map((record) => findProjectedRecord(result, record));
  const writes = records.map((record, index) => {
    if (record.isError === false && (record.toolName === "edit" || record.toolName === "write")) {
      const call = projected[index];
      if (!call || !record.targetPath || call.path !== record.targetPath) return { unknown: true, path: null };
      return { unknown: false, path: record.targetPath };
    }
    return null;
  });

  const reads: ValidReadRecord[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record.toolName !== "read" || record.isError !== false) continue;
    if (!record.targetPath) continue;
    const call = projected[index];
    if (!call || call.path !== record.targetPath) continue;
    const first = call.resultContent[0];
    if (!first || first.type !== "text" || typeof first.text !== "string") continue;
    if (first.text.length === 0 || first.text.length > 512 * 1024) continue;
    if (hasUnsafeTextMarkers(first.text) || containsSensitiveText(first.text)) continue;
    const offset = readOffset(call.args);
    if (offset === null) continue;
    let invalidated = false;
    for (let later = index + 1; later < records.length; later += 1) {
      const write = writes[later];
      if (!write) continue;
      if (write.unknown || write.path === record.targetPath) {
        invalidated = true;
        break;
      }
    }
    if (invalidated) continue;
    reads.push({
      record,
      path: record.targetPath,
      offset,
      text: first.text,
      symbols: extractSymbols(record.targetPath, first.text, offset),
    });
  }
  return reads;
}
