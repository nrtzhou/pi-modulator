import type { Candidate, VerifiedTurn } from "../types.ts";
import { isPlainObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { collectValidReadHistory } from "../history-projection.ts";
import { parseDirectSearchCommand } from "../search-command.ts";
import { SOURCE_LABEL } from "../budget.ts";

// Upstream ID: guard / zero-hit-search-fallback (independent implementation).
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

function compactIdentifier(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isStrongSymbolMatch(query: string, symbol: string): boolean {
  const queryCompact = compactIdentifier(query);
  const symbolCompact = compactIdentifier(symbol);
  if (queryCompact.length < 3 || symbolCompact.length < 3) return false;
  if (queryCompact === symbolCompact) return true;
  return isOneEditApart(queryCompact, symbolCompact);
}

export function evaluateZeroHitSearchFallback(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash" || result.isError !== true || result.exitCode !== 1) return null;
  if (result.bashOutput !== "") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const parsed = parseDirectSearchCommand(result.input.command);
  if (!parsed) return null;

  const matches = new Map<string, { path: string; line: number; name: string }>();
  for (const read of collectValidReadHistory(result)) {
    for (const symbol of read.symbols) {
      if (!isStrongSymbolMatch(parsed.pattern, symbol.name)) continue;
      const key = JSON.stringify([read.path, symbol.line, symbol.name]);
      if (!matches.has(key)) matches.set(key, { path: read.path, line: symbol.line, name: symbol.name });
    }
  }
  if (matches.size !== 1) return null;
  const match = [...matches.values()][0];
  const hint = `${SOURCE_LABEL} 搜索零命中；此前读取的 ${match.path}:${match.line} 出现相近符号 ${match.name}（未重新检查）。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: "R05",
    upstreamId: "zero-hit-search-fallback",
    priority: 60,
    factKey: `R05:zero-hit-search-fallback:${JSON.stringify([parsed.pattern, match.path, match.line, match.name])}`,
    hint,
  };
}
