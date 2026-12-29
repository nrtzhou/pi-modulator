import type { VerifiedTurn } from "./types.ts";
import { gitSuccessEvidence } from "./git-evidence.ts";

export type GitStatusMode = "short" | "porcelain-v1" | "porcelain-v2";

export interface GitStatusEntry {
  xy: string;
  path: string | null;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  unmerged: boolean;
}

export interface GitStatusSummary {
  mode: GitStatusMode;
  entries: GitStatusEntry[];
  unmergedPaths: string[];
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
  hasChanges: boolean;
}

export interface GitStatusEvidence extends GitStatusSummary {
  words: string[];
  output: string;
}

const UNMERGED_XY = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const SHORT_XY = /^(?:[ MTARC][MTDm?]|[MTADRC] | [ARC])$/;
const V2_HEADER = /^# (?:branch\.(?:oid|head|upstream|ab)|stash) /;
const V2_RECORD = /^([12u]) (\S{2}) (?:N\.\.\.|S[.C][.M][.U]) (.+)$/;
const V2_CONFLICT_REST = /^(?:[0-7]{6} ){4}(?:(?:[a-f0-9]{40}|[a-f0-9]{64}) ){3}(.+)$/;
const V2_CHANGE_REST = /^(?:[0-7]{6} ){3}(?:(?:[a-f0-9]{40}|[a-f0-9]{64}) ){2}(.+)$/;

export function parseGitStatusCommand(words: string[]): GitStatusMode | null {
  if (words.length < 3 || words[0] !== "git" || words[1] !== "status") return null;
  let mode: GitStatusMode | null = null;
  const setMode = (next: GitStatusMode): false | null => {
    if (mode !== null && mode !== next) return false;
    mode = next;
    return null;
  };
  for (const arg of words.slice(2)) {
    let rejected = false;
    if (arg === "-s" || arg === "--short") rejected = setMode("short") === false;
    else if (arg === "-sb" || arg === "-bs") {
      rejected = setMode("short") === false;
    } else if (arg === "--porcelain" || arg === "--porcelain=v1") {
      rejected = setMode("porcelain-v1") === false;
    } else if (arg === "--porcelain=v2") {
      rejected = setMode("porcelain-v2") === false;
    } else if (arg === "-b" || arg === "--branch") {
      continue;
    } else return null;
    if (rejected) return null;
  }
  return mode;
}

function summarize(mode: GitStatusMode, entries: GitStatusEntry[]): GitStatusSummary {
  return {
    mode,
    entries,
    unmergedPaths: entries.filter((entry) => entry.unmerged && entry.path !== null).map((entry) => entry.path as string),
    stagedCount: entries.filter((entry) => entry.staged).length,
    unstagedCount: entries.filter((entry) => entry.unstaged).length,
    untrackedCount: entries.filter((entry) => entry.untracked).length,
    hasChanges: entries.length > 0,
  };
}

function parseShortStatus(mode: "short" | "porcelain-v1", text: string): GitStatusSummary | null {
  const entries: GitStatusEntry[] = [];
  for (const line of text.split("\n")) {
    if (line.length === 0 || line.startsWith("## ") || line.startsWith("!! ")) continue;
    if (line.startsWith("?? ")) {
      const path = line.slice(3);
      if (path.length === 0) return null;
      entries.push({ xy: "??", path, staged: false, unstaged: false, untracked: true, unmerged: false });
      continue;
    }
    if (line.length < 4 || line[2] !== " ") return null;
    const xy = line.slice(0, 2);
    const path = line.slice(3);
    if (UNMERGED_XY.has(xy)) {
      entries.push({ xy, path, staged: false, unstaged: false, untracked: false, unmerged: true });
      continue;
    }
    if (!SHORT_XY.test(xy)) return null;
    entries.push({
      xy,
      path,
      staged: xy[0] !== " ",
      unstaged: xy[1] !== " ",
      untracked: false,
      unmerged: false,
    });
  }
  return summarize(mode, entries);
}

function parsePorcelainV2(text: string): GitStatusSummary | null {
  const entries: GitStatusEntry[] = [];
  for (const line of text.split("\n")) {
    if (line.length === 0) continue;
    if (line.startsWith("# ")) {
      if (!V2_HEADER.test(line)) return null;
      continue;
    }
    if (line.startsWith("! ")) continue;
    if (line.startsWith("? ")) {
      const path = line.slice(2);
      if (path.length === 0) return null;
      entries.push({ xy: "??", path, staged: false, unstaged: false, untracked: true, unmerged: false });
      continue;
    }
    const record = V2_RECORD.exec(line);
    if (!record) return null;
    const [, type, status, rest] = record;
    const xy = status.replaceAll(".", " ");
    if (type === "u") {
      if (!UNMERGED_XY.has(xy)) return null;
      const conflict = V2_CONFLICT_REST.exec(rest);
      if (!conflict) return null;
      entries.push({ xy, path: conflict[1], staged: false, unstaged: false, untracked: false, unmerged: true });
      continue;
    }
    if (UNMERGED_XY.has(xy)) return null;
    const change = V2_CHANGE_REST.exec(rest);
    if (!change || !SHORT_XY.test(xy)) return null;
    entries.push({
      xy,
      path: change[1],
      staged: xy[0] !== " ",
      unstaged: xy[1] !== " ",
      untracked: false,
      unmerged: false,
    });
  }
  return summarize("porcelain-v2", entries);
}

export function parseGitStatusOutput(mode: GitStatusMode, output: string): GitStatusSummary | null {
  return mode === "porcelain-v2" ? parsePorcelainV2(output) : parseShortStatus(mode, output);
}

export function extractGitStatus(result: VerifiedTurn): GitStatusEvidence | null {
  const evidence = gitSuccessEvidence(result, "status");
  if (!evidence) return null;
  const mode = parseGitStatusCommand(evidence.words);
  if (!mode) return null;
  const summary = parseGitStatusOutput(mode, evidence.output);
  if (!summary) return null;
  return { ...summary, words: evidence.words, output: evidence.output };
}
