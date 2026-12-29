import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject, type JsonObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { containsSensitiveText } from "../sensitive.ts";
import { STACK_EDIT_PRIORITY } from "../stack-edit-evidence.ts";
import { collectSeenFiles, findSeenFile } from "../esm-import-evidence.ts";
import { directoryOf, latestCompleteRead, pathInDirectory } from "../generated-code.ts";
import { verifiedToolingEdit } from "../tooling-config-evidence.ts";

// Upstream ID: pnpm / pnpm-manager-change (independent implementation).
export const E33_RULE_ID = "E33";
export const E33_UPSTREAM_ID = "pnpm-manager-change";
export const E33_PRIORITY = STACK_EDIT_PRIORITY;

const PACKAGE_JSON_PATH = /(?:^|\/)package\.json$/;
const PNPM_PACKAGE_MANAGER = /^pnpm@\d+(?:\.\d+){0,2}(?:[-+][A-Za-z0-9.+-]+)?$/;
const OTHER_PACKAGE_MANAGER = /^(?:npm|yarn|bun)@\d+(?:\.\d+){0,2}(?:[-+][A-Za-z0-9.+-]+)?$/;
const PNPM_LOCK_CONFLICTS = ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "bun.lock", "bun.lockb"];
const MAX_MANAGER_LENGTH = 48;

function parseManifest(text: string): JsonObject | null {
  try {
    const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

type DevEnginesSelection = "pnpm" | "other" | "absent";

function devEnginesSelection(manifest: JsonObject): DevEnginesSelection {
  if (!isPlainObject(manifest.devEngines)) return "absent";
  const engines = manifest.devEngines.packageManager;
  if (engines === undefined) return "absent";
  const choices = Array.isArray(engines) ? engines : [engines];
  if (choices.length === 0) return "other";
  return choices.every((entry) => isPlainObject(entry) && entry.name === "pnpm") ? "pnpm" : "other";
}

function qualifiesAsPriorPnpm(manifest: JsonObject): boolean {
  const selection = devEnginesSelection(manifest);
  if (selection === "other") return false;
  const manager = manifest.packageManager;
  if (manager !== undefined) {
    return typeof manager === "string" && PNPM_PACKAGE_MANAGER.test(manager);
  }
  return selection === "pnpm";
}

function switchedManager(manifest: JsonObject): string | null {
  const manager = manifest.packageManager;
  if (typeof manager !== "string" || manager.length > MAX_MANAGER_LENGTH) return null;
  if (!OTHER_PACKAGE_MANAGER.test(manager) || containsSensitiveText(manager)) return null;
  return manager;
}

function isPnpmLock(text: string): boolean {
  const normalized = (text.startsWith("\uFEFF") ? text.slice(1) : text).replace(/\r\n?/g, "\n");
  return /^lockfileVersion:[ \t]*['"]?\d+(?:\.\d+)?['"]?[ \t]*$/m.test(normalized);
}

export function evaluatePnpmManagerChange(result: VerifiedTurn): Candidate | null {
  const edit = verifiedToolingEdit(result);
  if (!edit || !PACKAGE_JSON_PATH.test(edit.path)) return null;

  const before = parseManifest(edit.before);
  const after = parseManifest(edit.after);
  if (!before || !after) return null;
  if (!qualifiesAsPriorPnpm(before)) return null;
  const manager = switchedManager(after);
  if (!manager) return null;

  const directory = directoryOf(edit.path);
  const lock = latestCompleteRead(result, pathInDirectory("pnpm-lock.yaml", directory));
  if (!lock || !isPnpmLock(lock.text)) return null;
  const seenFiles = collectSeenFiles(result);
  if (PNPM_LOCK_CONFLICTS.some((name) => findSeenFile(seenFiles, pathInDirectory(name, directory)))) return null;

  const hint = `${SOURCE_LABEL} 本次编辑把 ${edit.path} 的 packageManager 由 pnpm 改为 ${manager}，同目录仍见 pnpm-lock.yaml；请核对迁移意图与锁/CI 一致性，不判断是否应迁移。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E33_RULE_ID,
    upstreamId: E33_UPSTREAM_ID,
    priority: E33_PRIORITY,
    factKey: `${E33_RULE_ID}:${E33_UPSTREAM_ID}:${JSON.stringify([
      edit.path,
      manager,
      edit.change.firstChangedLine,
      edit.change.added.length,
      edit.change.removed.length,
    ])}`,
    hint,
  };
}
