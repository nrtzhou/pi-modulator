// Shared edit verification for stack rules. Rules only analyze a successful
// `edit` whose actual parameters, host patch and a complete prior visible read
// agree on a unique replay; no rule reads files itself.

import type { VerifiedTurn } from "./types.ts";
import { isPlainObject } from "./json.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { verifyEditPatch, type VerifiedEditChange } from "./edit-patch.ts";
import { collectSeenFiles, dirnamePosix, findSeenFile, joinPosix, parseJsonConfig, type SeenFile } from "./esm-import-evidence.ts";

// Shared T15 stack-edit priority: below line-localized E02 (60) and above
// generic F/R candidates. Ties among E08-E12 resolve by stable ruleId.
export const STACK_EDIT_PRIORITY = 55;

const MAX_STACK_EDIT_CHARS = 512 * 1024;
const MAX_STACK_EDITS = 16;
const SKIPPED_SEGMENTS = new Set([
  ".git",
  "node_modules",
  "vendor",
  "deps",
  "_build",
  "dist",
  ".next",
  ".expo",
  "test",
  "tests",
  "__tests__",
  "fixtures",
  "__fixtures__",
  "examples",
]);
const TEST_OR_DECLARATION_FILE = /(?:_test|\.spec|\.test|\.d)\.[^.]+$/i;

export interface StackEdit {
  path: string;
  rawPath: string;
  edits: Array<{ oldText: string; newText: string }>;
  change: VerifiedEditChange;
  before: string;
  after: string;
}

export interface SeenOwner {
  file: SeenFile;
  name: string;
  dir: string;
  relative: string;
}

export interface PackageManifest {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
}

export function isScopedStackPath(path: string): boolean {
  const segments = path.split("/");
  if (segments.length > 32) return false;
  if (segments.some((segment) => SKIPPED_SEGMENTS.has(segment))) return false;
  return !TEST_OR_DECLARATION_FILE.test(path);
}

export function nearestSeenOwner(
  files: readonly SeenFile[],
  filePath: string,
  names: readonly string[],
): SeenOwner | null {
  let dir = dirnamePosix(filePath);
  for (;;) {
    for (const name of names) {
      const file = findSeenFile(files, joinPosix(dir, name));
      if (file) {
        const relative = dir.length === 0 ? filePath : filePath.slice(dir.length + 1);
        return { file, name, dir, relative };
      }
    }
    if (dir.length === 0) return null;
    dir = dirnamePosix(dir);
  }
}

function dependencyMap(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (!isPlainObject(value)) return result;
  for (const [name, version] of Object.entries(value)) {
    if (typeof version === "string" && version.trim().length > 0) result[name] = version.trim();
  }
  return result;
}

export function readPackageManifest(file: SeenFile): PackageManifest | null {
  if (!file.complete) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.text.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  return {
    dependencies: dependencyMap(parsed.dependencies),
    devDependencies: dependencyMap(parsed.devDependencies),
  };
}

export function hasPackageDependency(manifest: PackageManifest, name: string): boolean {
  return Object.hasOwn(manifest.dependencies, name) || Object.hasOwn(manifest.devDependencies, name);
}

export function readTsConfig(file: SeenFile): boolean {
  if (!file.complete) return false;
  return isPlainObject(parseJsonConfig(file.text));
}

function firstText(result: VerifiedTurn): string | null {
  const first = result.contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

function splitEditLines(text: string): string[] {
  return text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

function matchesVerifiedPatch(before: string, after: string, change: VerifiedEditChange): boolean {
  const beforeLines = splitEditLines(before);
  const afterLines = splitEditLines(after);
  let firstDifference = 0;
  while (
    firstDifference < beforeLines.length &&
    firstDifference < afterLines.length &&
    beforeLines[firstDifference] === afterLines[firstDifference]
  ) {
    firstDifference += 1;
  }
  if (firstDifference === beforeLines.length && firstDifference === afterLines.length) return false;
  if (change.firstChangedLine !== firstDifference + 1) return false;
  for (const hunk of change.hunks) {
    for (const line of hunk.oldLines) {
      if (beforeLines[line.line - 1] !== line.text) return false;
    }
    for (const line of hunk.newLines) {
      if (afterLines[line.line - 1] !== line.text) return false;
    }
  }
  return true;
}

export function verifyStackEdit(result: VerifiedTurn): StackEdit | null {
  if (result.isError !== false || result.toolName !== "edit") return null;
  if (!isPlainObject(result.input)) return null;
  const rawPath = result.input.path;
  const rawEdits = result.input.edits;
  if (typeof rawPath !== "string" || !Array.isArray(rawEdits)) return null;
  if (rawEdits.length === 0 || rawEdits.length > MAX_STACK_EDITS) return null;
  const path = normalizeSafeRelativePath(rawPath);
  if (!path) return null;
  const first = firstText(result);
  if (first !== `Successfully replaced ${rawEdits.length} block(s) in ${rawPath}.`) return null;

  const edits: Array<{ oldText: string; newText: string }> = [];
  for (const edit of rawEdits) {
    if (!isPlainObject(edit) || typeof edit.oldText !== "string" || typeof edit.newText !== "string") return null;
    if (edit.oldText.length === 0 || edit.oldText === edit.newText) return null;
    edits.push({ oldText: edit.oldText, newText: edit.newText });
  }
  const change = verifyEditPatch(result.input, result.details);
  if (!change) return null;
  const prior = collectSeenFiles(result).find((file) => file.path === path);
  if (!prior || !prior.complete) return null;
  if (prior.text.length > MAX_STACK_EDIT_CHARS) return null;

  let after = prior.text;
  for (const edit of edits) {
    const at = after.indexOf(edit.oldText);
    if (at < 0) return null;
    if (after.indexOf(edit.oldText, at + 1) !== -1) return null;
    after = after.slice(0, at) + edit.newText + after.slice(at + edit.oldText.length);
    if (after.length > MAX_STACK_EDIT_CHARS) return null;
  }
  if (after === prior.text) return null;
  if (!matchesVerifiedPatch(prior.text, after, change)) return null;
  return { path, rawPath, edits, change, before: prior.text, after };
}
