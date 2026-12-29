import type { Candidate, VerifiedTurn } from "../types.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { collectValidReadHistory } from "../history-projection.ts";
import { normalizeCwd, normalizeSafeRelativePath } from "../path-safety.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { firstTextBlock } from "../host-result.ts";

// Upstream ID: universal / missing-path (independent implementation).
const ENOENT_PATTERN = /^ENOENT: no such file or directory, (?:access|open|stat) '([^'\r\n]+)'\n?$/;

interface PathParts {
  dir: string;
  ext: string;
  stem: string;
}

function splitPath(path: string): PathParts {
  const slash = path.lastIndexOf("/");
  const dir = slash < 0 ? "" : path.slice(0, slash);
  const base = path.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return { dir, ext: "", stem: base };
  return { dir, ext: base.slice(dot), stem: base.slice(0, dot) };
}

function isOneEditApart(left: string, right: string): boolean {
  if (left === right) return false;
  if (Math.abs(left.length - right.length) > 1) return false;
  if (left.length === right.length) {
    let differences = 0;
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) differences += 1;
      if (differences > 1) return false;
    }
    return differences === 1;
  }
  const shorter = left.length < right.length ? left : right;
  const longer = left.length > right.length ? left : right;
  let shortIndex = 0;
  let longIndex = 0;
  let skipped = false;
  while (shortIndex < shorter.length && longIndex < longer.length) {
    if (shorter[shortIndex] === longer[longIndex]) {
      shortIndex += 1;
      longIndex += 1;
      continue;
    }
    if (skipped) return false;
    skipped = true;
    longIndex += 1;
  }
  return true;
}

function parseReadEnoent(result: VerifiedTurn, cwd: string): string | null {
  if (result.toolName !== "read" || result.isError !== true) return null;
  if (!isPlainObject(result.input) || typeof result.input.path !== "string") return null;
  const missing = normalizeSafeRelativePath(result.input.path);
  if (!missing) return null;
  const text = firstTextBlock(result.contentBlocks);
  if (text === null) return null;
  const match = ENOENT_PATTERN.exec(text);
  if (!match) return null;
  const base = cwd === "/" ? "" : cwd;
  if (match[1] !== `${base}/${missing}`) return null;
  return missing;
}

export function evaluateMissingPath(result: VerifiedTurn): Candidate | null {
  const cwd = normalizeCwd(result.cwd);
  if (!cwd) return null;
  const missing = parseReadEnoent(result, cwd);
  if (!missing) return null;
  const target = splitPath(missing);
  if (!target.stem) return null;
  const matches = new Set<string>();
  for (const read of collectValidReadHistory(result)) {
    const candidate = splitPath(read.path);
    if (candidate.dir !== target.dir || candidate.ext !== target.ext || !candidate.stem) continue;
    if (!isOneEditApart(target.stem, candidate.stem)) continue;
    matches.add(read.path);
  }
  if (matches.size !== 1) return null;
  const candidatePath = [...matches][0];
  const hint = `${SOURCE_LABEL} 此前成功读取的相近路径：${candidatePath}（未重新检查，不确认仍存在）。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "F01",
    upstreamId: "missing-path",
    priority: 60,
    factKey: `F01:missing-path:${JSON.stringify([missing, candidatePath])}`,
    hint,
  };
}
