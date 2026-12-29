import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { STACK_EDIT_PRIORITY } from "../stack-edit-evidence.ts";
import { collectSeenFiles, findSeenFile } from "../esm-import-evidence.ts";
import { directoryOf, latestCompleteRead, pathInDirectory } from "../generated-code.ts";
import { verifiedToolingEdit } from "../tooling-config-evidence.ts";

// Upstream ID: uv / uv-lock-edit (independent implementation).
export const E32_RULE_ID = "E32";
export const E32_UPSTREAM_ID = "uv-lock-edit";
export const E32_PRIORITY = STACK_EDIT_PRIORITY;

const UV_LOCK_PATH = /(?:^|\/)uv\.lock$/;
const UV_LOCK_CONFLICTS = ["poetry.lock", "pdm.lock", "Pipfile.lock"];

function normalizeConfigText(text: string): string {
  const withoutBom = text.startsWith("\uFEFF") ? text.slice(1) : text;
  return withoutBom.replace(/\r\n?/g, "\n");
}

function cleanToml(text: string): string {
  const source = normalizeConfigText(text);
  let output = "";
  let index = 0;
  while (index < source.length) {
    const triple = source.slice(index, index + 3);
    if (triple === '"""' || triple === "'''") {
      output += "   ";
      index += 3;
      while (index < source.length) {
        if (triple === '"""' && source[index] === "\\") {
          output += "  ";
          index += 2;
          continue;
        }
        if (source.slice(index, index + 3) === triple) {
          output += "   ";
          index += 3;
          break;
        }
        output += source[index] === "\n" ? "\n" : " ";
        index += 1;
      }
      continue;
    }
    const char = source[index];
    if (char === '"' || char === "'") {
      output += char;
      index += 1;
      while (index < source.length) {
        const current = source[index];
        if (char === '"' && current === "\\") {
          output += current;
          index += 1;
          if (index < source.length) {
            output += source[index];
            index += 1;
          }
          continue;
        }
        output += current;
        index += 1;
        if (current === char || current === "\n") break;
      }
      continue;
    }
    if (char === "#") {
      while (index < source.length && source[index] !== "\n") {
        output += " ";
        index += 1;
      }
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

function isActiveUvManifest(text: string): boolean {
  let section = "";
  let uvSection = false;
  let projectSection = false;
  for (const rawLine of cleanToml(text).split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    if (line.startsWith("[")) {
      if (
        /^\[tool\.uv(?:\.[A-Za-z0-9_-]+)*\]$/.test(line) ||
        /^\[\[tool\.uv(?:\.[A-Za-z0-9_-]+)+\]\]$/.test(line)
      ) {
        uvSection = true;
      }
      if (line === "[project]") projectSection = true;
      if (/^\[\[.+\]\]$/.test(line)) section = line.slice(2, -2).trim();
      else if (/^\[.+\]$/.test(line)) section = line.slice(1, -1).trim();
      else return false;
      continue;
    }
    const setting = /^(?:([A-Za-z0-9_.-]+)\.)?managed\s*=\s*(.*)$/.exec(line);
    if (!setting) continue;
    const key = [section, setting[1]].filter(Boolean).join(".");
    if (key === "tool.uv" && setting[2].trim() !== "true") return false;
  }
  return uvSection || projectSection;
}

function isVersionedUvLock(text: string): boolean {
  const normalized = normalizeConfigText(text);
  return /^version[ \t]*=[ \t]*\d+[ \t]*$/m.test(normalized) && /^\[\[package\]\][ \t]*$/m.test(normalized);
}

function lockRecordKey(text: string): string {
  return normalizeConfigText(text)
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .filter((line) => line.trim().length > 0 && !line.trimStart().startsWith("#"))
    .join("\n");
}

export function evaluateUvLockEdit(result: VerifiedTurn): Candidate | null {
  const edit = verifiedToolingEdit(result);
  if (!edit || !UV_LOCK_PATH.test(edit.path)) return null;

  const directory = directoryOf(edit.path);
  const seenFiles = collectSeenFiles(result);
  if (UV_LOCK_CONFLICTS.some((name) => findSeenFile(seenFiles, pathInDirectory(name, directory)))) return null;

  const manifest = latestCompleteRead(result, pathInDirectory("pyproject.toml", directory));
  if (!manifest || !isActiveUvManifest(manifest.text)) return null;
  if (!isVersionedUvLock(edit.before) || !isVersionedUvLock(edit.after)) return null;
  if (lockRecordKey(edit.before) === lockRecordKey(edit.after)) return null;

  const hint = `${SOURCE_LABEL} 本次直接编辑了 ${edit.path} 的锁记录（同目录已见 uv 清单与版本化锁文件）；请核对输入依赖与锁变更范围，这不授权刷新锁。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E32_RULE_ID,
    upstreamId: E32_UPSTREAM_ID,
    priority: E32_PRIORITY,
    factKey: `${E32_RULE_ID}:${E32_UPSTREAM_ID}:${JSON.stringify([
      edit.path,
      edit.change.firstChangedLine,
      edit.change.added.length,
      edit.change.removed.length,
    ])}`,
    hint,
  };
}
