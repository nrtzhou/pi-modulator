import type { VerifiedTurn } from "./types.ts";
import { normalizeNewlines } from "./diagnostic-text.ts";
import { isPlainObject } from "./json.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { collectValidReadHistory, stripReadContinuationNote } from "./history-projection.ts";
import { matchesEditHunks, verifyEditChange } from "./edit-patch.ts";
import { firstTextBlock, isSuccessfulEditText, isSuccessfulWriteText } from "./host-result.ts";
import { collectSeenFiles, dirnamePosix, joinPosix, nearestSeenFile, parseJsonConfig, type SeenFile } from "./esm-import-evidence.ts";

// Shared evidence for stack-specific edit observations. Everything here is
// derived from verified reads on the current branch and the verified edit
// input; no detector reads the filesystem.

export const MAX_FRAMEWORK_SOURCE_BYTES = 256 * 1024;

export interface EditTransition {
  path: string;
  before: string;
  after: string;
}

export interface OwningPackage {
  file: SeenFile;
  data: Record<string, unknown>;
}

function latestCompleteRead(result: VerifiedTurn, path: string): string | null {
  const reads = collectValidReadHistory(result).filter(
    (read) => read.path === path && read.offset === 1 && stripReadContinuationNote(read.text) === read.text,
  );
  if (reads.length === 0) return null;
  return reads[reads.length - 1].text;
}

export function collectEditTransition(result: VerifiedTurn): EditTransition | null {
  if (result.isError !== false) return null;
  if (result.toolName !== "edit" && result.toolName !== "write") return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const rawPath = result.input.path;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return null;
  const first = firstTextBlock(result.contentBlocks);
  if (!first) return null;
  const prior = latestCompleteRead(result, path);
  if (prior === null || prior.length === 0 || prior.length > MAX_FRAMEWORK_SOURCE_BYTES) return null;
  const before = normalizeNewlines(prior);

  if (result.toolName === "edit") {
    if (!Array.isArray(result.input.edits) || result.input.edits.length === 0) return null;
    if (!isSuccessfulEditText(first, result.input.edits.length, rawPath)) return null;
    const change = verifyEditChange(result.input, result.details);
    if (!change) return null;
    let after = before;
    for (const edit of result.input.edits) {
      if (!isPlainObject(edit) || typeof edit.oldText !== "string" || typeof edit.newText !== "string") return null;
      const oldText = normalizeNewlines(edit.oldText);
      const newText = normalizeNewlines(edit.newText);
      const index = after.indexOf(oldText);
      if (index < 0) return null;
      if (after.indexOf(oldText, index + 1) !== -1) return null;
      after = after.slice(0, index) + newText + after.slice(index + oldText.length);
      if (after.length > MAX_FRAMEWORK_SOURCE_BYTES) return null;
    }
    if (!matchesEditHunks(before, after, change.hunks)) return null;
    return { path, before, after };
  }

  if (typeof result.input.content !== "string") return null;
  if (!isSuccessfulWriteText(first, rawPath)) return null;
  const after = normalizeNewlines(result.input.content);
  if (after.length > MAX_FRAMEWORK_SOURCE_BYTES) return null;
  return { path, before, after };
}

export function findOwningPackage(result: VerifiedTurn, targetPath: string): OwningPackage | null {
  const files = collectSeenFiles(result);
  const file = nearestSeenFile(files, targetPath, "package.json");
  if (!file || !file.complete) return null;
  if (file.text.length === 0 || file.text.length > 64 * 1024) return null;
  const data = parseJsonConfig(file.text);
  if (!isPlainObject(data)) return null;
  return { file, data };
}

export function packageRelativePath(pkg: OwningPackage, targetPath: string): string | null {
  const dir = dirnamePosix(pkg.file.path);
  if (dir.length === 0) return targetPath;
  return targetPath.startsWith(`${dir}/`) ? targetPath.slice(dir.length + 1) : null;
}

export function declaredDependency(data: Record<string, unknown>, name: string): string | null {
  const deps = isPlainObject(data.dependencies) ? data.dependencies : {};
  const devDeps = isPlainObject(data.devDependencies) ? data.devDependencies : {};
  const value = Object.hasOwn(deps, name) ? deps[name] : Object.hasOwn(devDeps, name) ? devDeps[name] : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function declaredMajor(data: Record<string, unknown>, name: string): number | null {
  const values: unknown[] = [];
  for (const key of ["dependencies", "devDependencies"] as const) {
    const table = data[key];
    if (isPlainObject(table) && Object.hasOwn(table, name)) values.push(table[name]);
  }
  if (values.length !== 1 || typeof values[0] !== "string") return null;
  const match = /^[~^]?([34])(?:\.(?:0|[1-9]\d{0,4})){0,2}$/.exec(values[0]);
  return match ? Number(match[1]) : null;
}

export function hasPackageDependency(result: VerifiedTurn, targetPath: string, name: string): boolean {
  const pkg = findOwningPackage(result, targetPath);
  if (!pkg) return false;
  return declaredDependency(pkg.data, name) !== null;
}

const VALDI_MARKERS = ["BUILD.bazel", "BUILD", "MODULE.bazel", "WORKSPACE.bazel", "WORKSPACE", "package.json"] as const;

function valdiBuildText(text: string): boolean {
  if (text.length > 128 * 1024) return false;
  const code = text.replace(/#[^\r\n]*/g, "");
  return (
    /^[ \t]*valdi_module\s*\(/m.test(code) ||
    /^[ \t]*(?:bazel_dep|module|workspace)\s*\(\s*name\s*=\s*["']valdi["']/m.test(code) ||
    /^[ \t]*load\s*\(\s*["']@valdi\//m.test(code)
  );
}

export function hasValdiProject(result: VerifiedTurn, targetPath: string): boolean {
  const files = new Map(collectSeenFiles(result).map((file) => [file.path, file]));
  let dir = dirnamePosix(targetPath);
  for (;;) {
    const present = VALDI_MARKERS.map((name) => ({ name, file: files.get(joinPosix(dir, name)) })).filter(
      (item): item is { name: (typeof VALDI_MARKERS)[number]; file: SeenFile } => item.file !== undefined,
    );
    if (present.length > 0) {
      for (const item of present) {
        if (!item.file.complete) continue;
        if (item.name === "package.json") {
          if (item.file.text.length === 0 || item.file.text.length > 64 * 1024) continue;
          const data = parseJsonConfig(item.file.text);
          if (isPlainObject(data) && declaredDependency(data, "valdi_core") !== null) return true;
        } else if (valdiBuildText(item.file.text)) {
          return true;
        }
      }
      return false;
    }
    if (dir.length === 0) return false;
    dir = dirnamePosix(dir);
  }
}

export interface ParsedImports {
  code: string;
  has(moduleName: string, binding: string): boolean;
}

const IMPORT_TOKEN =
  /^[ \t]*import\s+(?:[\w$]+\s*,\s*)?\{([^{};]{1,2048})\}\s*from\s*["']([^"'\s]+)["']|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|(?![\s\S]))|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*(?:`|(?![\s\S]))/gm;

export function parseModuleImports(text: string): ParsedImports {
  const modules = new Map<string, Set<string>>();
  const code = text.replace(IMPORT_TOKEN, (whole, bindings, moduleName) => {
    if (typeof bindings === "string" && typeof moduleName === "string") {
      if (!modules.has(moduleName)) modules.set(moduleName, new Set());
      for (const raw of bindings.split(",")) {
        const local = raw.trim();
        if (/^[\w$]+$/.test(local)) modules.get(moduleName)!.add(local);
      }
    }
    return " ";
  });
  return {
    code,
    has(moduleName: string, binding: string): boolean {
      return modules.get(moduleName)?.has(binding) === true;
    },
  };
}

export function parseObjectProperties(code: string, start: number, method?: RegExp): Map<string, string> | null {
  const fields = new Map<string, string>();
  let depth = 0;
  let begin = start;
  const limit = Math.min(code.length, start + 8192);
  for (let index = start; index < limit; index += 1) {
    const char = code[index];
    if (depth === 0 && (char === "," || char === "}")) {
      const part = code.slice(begin, index).trim();
      if (part.length > 0) {
        const match = /^(\w+)\s*(?::\s*([\s\S]*))?$/.exec(part) ?? (method ? method.exec(part) : null);
        if (!match || fields.has(match[1])) return null;
        fields.set(match[1], match[2] ?? "");
      }
      if (char === "}") return fields;
      begin = index + 1;
    } else if ("{[(".includes(char)) {
      depth += 1;
    } else if ("}])".includes(char)) {
      depth -= 1;
      if (depth < 0) return null;
    }
  }
  return null;
}
