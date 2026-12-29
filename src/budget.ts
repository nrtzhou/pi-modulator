import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { isPlainObject } from "./json.ts";

export const SOURCE_LABEL = "[pi-modulator · 观察，非工具原文]";
export const MAX_HINTS_PER_USER_REQUEST = 3;

function isUserRequestEntry(entry: SessionEntry): boolean {
  return entry?.type === "message" && entry.message?.role === "user";
}

function isModulatorContextEdit(entry: SessionEntry): boolean {
  if (entry?.type !== "context_edit") return false;
  const replacement = entry.replacement;
  if (!isPlainObject(replacement) || !Array.isArray(replacement.content)) return false;
  return replacement.content.some(
    (block) => isPlainObject(block) && block.type === "text" && typeof block.text === "string" && block.text.startsWith(SOURCE_LABEL),
  );
}

export function countDeliveredHintsSinceUserRequest(branch: unknown): { known: boolean; count: number } {
  if (!Array.isArray(branch) || branch.length === 0) return { known: false, count: 0 };
  const entries = branch as SessionEntry[];
  let boundary = -1;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (isUserRequestEntry(entries[index])) {
      boundary = index;
      break;
    }
  }
  if (boundary < 0) return { known: false, count: 0 };
  for (let index = boundary + 1; index < entries.length; index += 1) {
    const type = entries[index]?.type;
    if (type === "compaction" || type === "branch_summary") return { known: false, count: 0 };
  }
  let count = 0;
  for (let index = boundary + 1; index < entries.length; index += 1) {
    if (isModulatorContextEdit(entries[index])) count += 1;
  }
  return { known: true, count };
}
