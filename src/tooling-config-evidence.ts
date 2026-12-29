import type { VerifiedTurn } from "./types.ts";
import { isScopedStackPath, verifyStackEdit, type StackEdit } from "./stack-edit-evidence.ts";

// Shared edit verification and path scope for tooling/infrastructure stack
// rules E32-E36. Evidence comes only from a verified edit plus a complete
// prior read already visible in the branch; no filesystem access is used.
// All five share STACK_EDIT_PRIORITY (55): below line-localized E02 (60) and
// generated-file E21/E22 (65), above generic provenance E27 (45); ties among
// them resolve by stable ruleId in the pipeline.

export const MAX_TOOLING_CONFIG_CHARS = 128 * 1024;

const NON_PROJECT_SEGMENTS = new Set([
  "doc",
  "docs",
  "sample",
  "samples",
  "build",
  ".gradle",
  ".terraform",
  ".terragrunt-cache",
  ".venv",
  "venv",
  "site-packages",
  "__pycache__",
  ".ruff_cache",
]);

export function isToolingProjectPath(path: string): boolean {
  if (!isScopedStackPath(path)) return false;
  return !path.split("/").some((segment) => NON_PROJECT_SEGMENTS.has(segment));
}

export function verifiedToolingEdit(result: VerifiedTurn): StackEdit | null {
  const edit = verifyStackEdit(result);
  if (!edit || !isToolingProjectPath(edit.path)) return null;
  if (edit.before.length > MAX_TOOLING_CONFIG_CHARS || edit.after.length > MAX_TOOLING_CONFIG_CHARS) {
    return null;
  }
  return edit;
}
