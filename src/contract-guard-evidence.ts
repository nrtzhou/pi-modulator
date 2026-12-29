import type { VerifiedTurn } from "./types.ts";
import { containsSensitiveText } from "./sensitive.ts";
import { isPlainObject } from "./json.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { latestCompleteRead, ancestorDirectories, collectCompleteReads, pathInDirectory, type CompleteRead } from "./generated-code.ts";
import { isScopedStackPath, verifyStackEdit } from "./stack-edit-evidence.ts";

// Shared project-scope and verified-change helpers for the cross-file contract
// guards (E37-E39). Producers need a complete visible before/after state;
// consumers come only from previously read, still-visible branch entries.

const MAX_CONTRACT_SOURCE_CHARS = 512 * 1024;
const JS_SOURCE_PATH = /\.[cm]?[jt]sx?$/i;
const SQL_SOURCE_PATH = /\.sql$/i;

export interface ContractFileChange {
  path: string;
  rawPath: string;
  before: string;
  after: string;
}

export function isJsContractPath(path: string): boolean {
  return JS_SOURCE_PATH.test(path);
}

export function isSqlContractPath(path: string): boolean {
  return SQL_SOURCE_PATH.test(path);
}

function firstTextBlock(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

export function verifyContractFileChange(result: VerifiedTurn): ContractFileChange | null {
  if (result.isError !== false) return null;
  if (result.toolName !== "edit" && result.toolName !== "write") return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path || !isScopedStackPath(path)) return null;
  if (result.toolName === "edit") {
    const edit = verifyStackEdit(result);
    if (!edit) return null;
    return { path: edit.path, rawPath: edit.rawPath, before: edit.before, after: edit.after };
  }
  if (typeof result.input.content !== "string") return null;
  if (result.input.content.length > MAX_CONTRACT_SOURCE_CHARS) return null;
  const first = firstTextBlock(result);
  if (first !== `Successfully wrote to ${rawPath}`) return null;
  const prior = latestCompleteRead(result, path);
  if (!prior || prior.text.length > MAX_CONTRACT_SOURCE_CHARS) return null;
  if (prior.text === result.input.content) return null;
  return { path, rawPath, before: prior.text, after: result.input.content };
}

function nearestVisibleManifest(reads: readonly CompleteRead[], path: string): string | null {
  for (const directory of ancestorDirectories(path)) {
    const candidate = pathInDirectory("package.json", directory);
    if (reads.some((read) => read.path === candidate)) return candidate;
  }
  return null;
}

export function collectContractConsumers(result: VerifiedTurn, producerPath: string): CompleteRead[] {
  const reads = collectCompleteReads(result);
  const producerManifest = nearestVisibleManifest(reads, producerPath);
  const consumers: CompleteRead[] = [];
  for (const read of reads) {
    if (read.path === producerPath) continue;
    if (!isScopedStackPath(read.path)) continue;
    if (nearestVisibleManifest(reads, read.path) !== producerManifest) continue;
    consumers.push(read);
  }
  return consumers;
}

export function isSafeIdentifier(value: string, maxLength = 48): boolean {
  if (value.length === 0 || value.length > maxLength) return false;
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value)) return false;
  return !containsSensitiveText(value);
}

export function isSafeSqlIdentifier(value: string, maxLength = 48): boolean {
  if (value.length === 0 || value.length > maxLength) return false;
  if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(value)) return false;
  return !containsSensitiveText(value);
}

export function isSafeTopicName(value: string): boolean {
  if (value.length === 0 || value.length > 64) return false;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/.test(value)) return false;
  return !containsSensitiveText(value);
}

export function isSafeRouteText(value: string): boolean {
  if (value.length === 0 || value.length > 80) return false;
  if (!/^\/[A-Za-z0-9._~:/{}[\]*-]*$/.test(value)) return false;
  return !containsSensitiveText(value);
}

export function isSafeHintPath(path: string): boolean {
  return path.length > 0 && path.length <= 120 && normalizeSafeRelativePath(path) === path;
}
