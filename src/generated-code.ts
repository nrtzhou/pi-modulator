import type { VerifiedTurn } from "./types.ts";
import type { VerifiedRecord } from "./history.ts";
import { collectValidReadHistory, stripReadContinuationNote } from "./history-projection.ts";

// Shared, pure evidence helpers for generated-file rules (E21, E22, E27).
// All input comes from the verified turn and its visible branch history; no
// filesystem, process or network access is performed here.

export interface CompleteRead {
  record: VerifiedRecord;
  path: string;
  text: string;
}

export function collectCompleteReads(result: VerifiedTurn): CompleteRead[] {
  return collectValidReadHistory(result)
    .filter((read) => read.offset === 1 && stripReadContinuationNote(read.text) === read.text)
    .map((read) => ({ record: read.record, path: read.path, text: read.text }));
}

export function latestCompleteRead(result: VerifiedTurn, path: string): CompleteRead | null {
  const reads = collectCompleteReads(result).filter((read) => read.path === path);
  return reads.length > 0 ? reads[reads.length - 1] : null;
}

export function ancestorDirectories(path: string): string[] {
  const parts = path.split("/");
  const directories: string[] = [];
  for (let length = parts.length - 1; length >= 0; length -= 1) {
    directories.push(parts.slice(0, length).join("/"));
  }
  return directories;
}

export function directoryOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export function pathInDirectory(path: string, directory: string): string {
  return directory.length === 0 ? path : `${directory}/${path}`;
}

export function firstLineOf(text: string): string {
  const withoutBom = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const normalized = withoutBom.replace(/\r\n?/g, "\n");
  const newline = normalized.indexOf("\n");
  return (newline < 0 ? normalized : normalized.slice(0, newline)).trim();
}

const FLUTTER_GENERATED_SUFFIX = /\.(?:g|gen|freezed|mocks|pb(?:enum|json|server)?)\.dart$/;
const FLUTTER_LIBRARY_PATH = /(?:^|\/)lib\/.+/;
const FLUTTER_NON_PRODUCTION = /(?:^|\/)(?:example|examples|test|tests|integration_test|build)\//;
const FLUTTER_GENERATED_HEADER =
  /^\/\/[ \t]*GENERATED CODE(?:[ \t]*[-.][ \t]*DO NOT (?:MODIFY BY HAND|MODIFY|EDIT)\.?)?$/i;

export function isFlutterGeneratedPath(path: string): boolean {
  if (FLUTTER_NON_PRODUCTION.test(path)) return false;
  return FLUTTER_LIBRARY_PATH.test(path) && FLUTTER_GENERATED_SUFFIX.test(path);
}

export function hasFlutterGeneratedHeader(firstLine: string): boolean {
  return FLUTTER_GENERATED_HEADER.test(firstLine.trim());
}

export function findVisibleAncestorFile(result: VerifiedTurn, targetPath: string, fileName: string): CompleteRead | null {
  const byPath = new Map<string, CompleteRead>();
  for (const read of collectCompleteReads(result)) byPath.set(read.path, read);
  for (const directory of ancestorDirectories(targetPath)) {
    const candidate = byPath.get(pathInDirectory(fileName, directory));
    if (candidate) return candidate;
  }
  return null;
}

const GO_GENERATED_HEADER = /^\/\/ Code generated .* DO NOT EDIT\.$/;

export function hasGoGeneratedHeader(text: string): boolean {
  const normalized = (text.startsWith("\uFEFF") ? text.slice(1) : text).replace(/\r\n?/g, "\n");
  let inBlockComment = false;
  for (const line of normalized.split("\n")) {
    if (inBlockComment) {
      const end = line.indexOf("*/");
      if (end < 0) continue;
      inBlockComment = false;
      if (line.slice(end + 2).trim().length > 0) return false;
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    if (line.startsWith("//")) {
      if (GO_GENERATED_HEADER.test(line)) return true;
      continue;
    }
    if (line.startsWith("/*")) {
      const end = line.indexOf("*/", 2);
      if (end < 0) inBlockComment = true;
      else if (line.slice(end + 2).trim().length > 0) return false;
      continue;
    }
    return false;
  }
  return false;
}

const GO_MODULE_DECLARATION = /^module[ \t]+(?:"[^"\r\n]+"|[A-Za-z0-9._~/-]+)[ \t]*(?:\/\/.*)?$/;

export function hasGoModuleDeclaration(text: string): boolean {
  const normalized = (text.startsWith("\uFEFF") ? text.slice(1) : text).replace(/\r\n?/g, "\n");
  for (const line of normalized.split("\n")) {
    if (GO_MODULE_DECLARATION.test(line.trim())) return true;
  }
  return false;
}

const GO_WORD_CHAR = /[A-Za-z0-9_]/;

function consumeQuotedGo(source: string, start: number): number | null {
  const quote = source[start];
  let cursor = start + 1;
  while (cursor < source.length) {
    const current = source[cursor];
    if (current === "\n") return null;
    if (current === "\\") {
      cursor += 2;
      continue;
    }
    if (current === quote) return cursor + 1;
    cursor += 1;
  }
  return null;
}

function consumeBlockCommentGo(source: string, start: number): number | null {
  let cursor = start + 2;
  while (cursor < source.length) {
    if (source[cursor] === "*" && source[cursor + 1] === "/") return cursor + 2;
    cursor += 1;
  }
  return null;
}

function normalizeGoSource(text: string): string | null {
  const source = (text.startsWith("\uFEFF") ? text.slice(1) : text).replace(/\r\n?/g, "\n");
  let output = "";
  let gap = false;
  const emit = (chunk: string) => {
    if (gap && output.length > 0 && chunk.length > 0) {
      const previous = output[output.length - 1];
      if (GO_WORD_CHAR.test(previous) && GO_WORD_CHAR.test(chunk[0])) output += " ";
    }
    gap = false;
    output += chunk;
  };
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === "/" && source[index + 1] === "/") {
      const newline = source.indexOf("\n", index + 2);
      index = newline < 0 ? source.length : newline;
      gap = true;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = consumeBlockCommentGo(source, index);
      if (end === null) return null;
      index = end;
      gap = true;
      continue;
    }
    if (char === '"' || char === "'") {
      const end = consumeQuotedGo(source, index);
      if (end === null) return null;
      emit(source.slice(index, end));
      index = end;
      continue;
    }
    if (char === "`") {
      const end = source.indexOf("`", index + 1);
      if (end < 0) return null;
      emit(source.slice(index, end + 1));
      index = end + 1;
      continue;
    }
    if (/\s/.test(char)) {
      gap = true;
      index += 1;
      continue;
    }
    emit(char);
    index += 1;
  }
  return output.trim();
}

export function goEffectiveBody(text: string): string | null {
  const normalized = normalizeGoSource(text);
  if (normalized === null) return null;
  const match = /^package[ \t]+[A-Za-z_][A-Za-z0-9_]*(?=$|[ \t;])/.exec(normalized);
  if (!match) return null;
  return normalized.slice(match[0].length).trim();
}
