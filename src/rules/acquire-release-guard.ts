import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { containsSensitiveText } from "../sensitive.ts";
import { isHintWithinLimit } from "../limits.ts";
import { reconstructEditedText } from "../mobile-edit-evidence.ts";
import { isScopedStackPath } from "../stack-edit-evidence.ts";
import {
  collectJsCalls,
  extractJsFunctions,
  lineNumberAt,
  maskedJsCode,
  ownFunctionCode,
  parseTryConstructs,
  type JsFunctionRange,
  type TryConstruct,
} from "../js-control-flow.ts";

// Upstream ID: guard / acquire-release-guard (independent implementation).
// E43 and E44 share E44_PRIORITY; pipeline ties resolve by stable ruleId (E43 < E44).
export const E44_RULE_ID = "E44";
export const E44_UPSTREAM_ID = "acquire-release-guard";
export const E44_PRIORITY = 55;

const JS_TS_PATH = /\.(?:[cm]?[jt]sx?)$/i;
const ACQUIRE_VERBS = [
  "markInflight",
  "allocate",
  "checkout",
  "acquire",
  "reserve",
  "borrow",
  "enter",
  "begin",
  "start",
  "lock",
  "open",
  "take",
];
const RELEASE_VERBS = [
  "clearInflight",
  "returnClient",
  "rollback",
  "release",
  "unlock",
  "commit",
  "abort",
  "close",
  "drop",
  "checkin",
  "leave",
  "free",
  "return",
];
const PAIRED_RELEASE_VERBS: Record<string, readonly string[]> = {
  acquire: ["release"],
  lock: ["unlock"],
  begin: ["commit", "rollback", "abort"],
  start: ["commit", "rollback", "abort"],
  open: ["close"],
  take: ["drop", "release"],
  reserve: ["free", "release"],
  checkout: ["checkin"],
  borrow: ["return", "returnClient", "release"],
  enter: ["leave"],
  allocate: ["free", "release"],
  markInflight: ["clearInflight"],
};

interface ResourceCall {
  index: number;
  line: number;
  kind: "method" | "standalone";
  receiver: string | null;
  verb: string;
  suffix: string;
  target: string;
  binding: string | null;
  argIdentifier: string | null;
  end: number;
}

interface ExitStatement {
  kind: "return" | "throw";
  keywordIndex: number;
  endIndex: number;
  line: number;
  signature: string;
}

interface BypassExit {
  signature: string;
  line: number;
  acq: ResourceCall;
  release: ResourceCall;
}

function skipSpaces(code: string, index: number): number {
  let cursor = index;
  while (cursor < code.length && /\s/.test(code[cursor])) cursor += 1;
  return cursor;
}

function parseVerb(name: string): { role: "acquire" | "release"; verb: string; suffix: string } | null {
  for (const verb of ACQUIRE_VERBS) {
    if (name === verb || (name.startsWith(verb) && /^[A-Z_$]/.test(name.slice(verb.length)))) {
      return { role: "acquire", verb, suffix: name.slice(verb.length) };
    }
  }
  for (const verb of RELEASE_VERBS) {
    if (name === verb || (name.startsWith(verb) && /^[A-Z_$]/.test(name.slice(verb.length)))) {
      return { role: "release", verb, suffix: name.slice(verb.length) };
    }
  }
  return null;
}

function normalizeSuffix(suffix: string): string {
  const lower = suffix.toLowerCase();
  if (lower === "tx" || lower === "txn" || lower === "transaction") return "transaction";
  return lower;
}

function isCompatibleVerbs(acquireVerb: string, releaseVerb: string): boolean {
  const allowed = PAIRED_RELEASE_VERBS[acquireVerb];
  return allowed !== undefined && allowed.includes(releaseVerb);
}

function suffixesCompatible(acquire: ResourceCall, release: ResourceCall): boolean {
  if (acquire.suffix === "" || release.suffix === "") return true;
  return normalizeSuffix(acquire.suffix) === normalizeSuffix(release.suffix);
}

function assignmentBinding(code: string, callStart: number): string | null {
  const start = Math.max(0, callStart - 120);
  const prefix = code.slice(start, callStart);
  const match =
    /(?:^|[;{}()\n,])\s*(?:(?:const|let|var)\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=;\n]{1,120})?=\s*(?:await\s+)?\s*$/.exec(
      prefix,
    );
  return match ? match[1] : null;
}

function collectResourceCalls(
  masked: string,
  raw: string,
  fn: JsFunctionRange,
): { acquisitions: ResourceCall[]; releases: ResourceCall[] } {
  const acquisitions: ResourceCall[] = [];
  const releases: ResourceCall[] = [];
  for (const call of collectJsCalls(masked, raw)) {
    if (call.start < fn.bodyStart || call.end > fn.bodyEnd) continue;
    const isMethod = call.parts.length > 1;
    const name = isMethod ? call.parts[call.parts.length - 1] : call.chain;
    const parsed = parseVerb(name);
    if (!parsed) continue;
    const receiver = isMethod ? call.parts.slice(0, -1).join(".") : null;
    const argument = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*$/.exec(call.argsMasked);
    const record: ResourceCall = {
      index: call.start,
      line: call.line,
      kind: isMethod ? "method" : "standalone",
      receiver,
      verb: parsed.verb,
      suffix: parsed.suffix,
      target: isMethod ? `${receiver}.${name}` : name,
      binding: parsed.role === "acquire" ? assignmentBinding(masked, call.start) : null,
      argIdentifier: argument ? argument[1] : null,
      end: call.end,
    };
    if (parsed.role === "acquire") acquisitions.push(record);
    else releases.push(record);
  }
  acquisitions.sort((left, right) => left.index - right.index);
  releases.sort((left, right) => left.index - right.index);
  return { acquisitions, releases };
}

function isPairedRelease(acquire: ResourceCall, release: ResourceCall): boolean {
  if (release.index <= acquire.index) return false;
  if (!isCompatibleVerbs(acquire.verb, release.verb)) return false;
  if (!suffixesCompatible(acquire, release)) return false;
  if (acquire.kind === "method" && release.kind === "method") {
    return acquire.receiver !== null && acquire.receiver === release.receiver;
  }
  if (acquire.kind === "standalone" && release.kind === "standalone") return true;
  if (acquire.binding) {
    if (release.kind === "method" && release.receiver === acquire.binding) return true;
    if (release.kind === "standalone" && release.argIdentifier === acquire.binding) return true;
  }
  if (
    acquire.kind === "method" &&
    release.kind === "standalone" &&
    release.argIdentifier !== null &&
    release.argIdentifier === acquire.receiver
  ) {
    return true;
  }
  return false;
}

function collectExitStatements(masked: string, raw: string, fn: JsFunctionRange): ExitStatement[] {
  const exits: ExitStatement[] = [];
  const pattern = /\b(return|throw)\b/g;
  pattern.lastIndex = fn.bodyStart;
  for (let match = pattern.exec(masked); match && match.index < fn.bodyEnd; match = pattern.exec(masked)) {
    const keywordIndex = match.index;
    const previous = keywordIndex > 0 ? masked[keywordIndex - 1] : "";
    if (previous && /[\w$.]/.test(previous)) continue;
    const afterKeyword = skipSpaces(masked, keywordIndex + match[1].length);
    if (masked[afterKeyword] === ":") continue;
    let endIndex = keywordIndex + match[1].length;
    let paren = 0;
    let bracket = 0;
    let brace = 0;
    while (endIndex < fn.bodyEnd) {
      const char = masked[endIndex];
      if (char === "(") paren += 1;
      else if (char === ")") paren = Math.max(0, paren - 1);
      else if (char === "[") bracket += 1;
      else if (char === "]") bracket = Math.max(0, bracket - 1);
      else if (char === "{") brace += 1;
      else if (char === "}") {
        if (brace === 0) break;
        brace -= 1;
      }
      if (paren === 0 && bracket === 0 && brace === 0) {
        if (char === ";") {
          endIndex += 1;
          break;
        }
        if (char === "\n") break;
      }
      endIndex += 1;
    }
    exits.push({
      kind: match[1] === "return" ? "return" : "throw",
      keywordIndex,
      endIndex,
      line: lineNumberAt(masked, keywordIndex),
      signature: raw.slice(keywordIndex, endIndex).replace(/\s+/g, " ").trim(),
    });
  }
  return exits;
}

function hasPairedReleaseInRange(
  releases: readonly ResourceCall[],
  acquire: ResourceCall,
  start: number,
  end: number,
): boolean {
  return releases.some(
    (release) => release.index >= start && release.index < end && isPairedRelease(acquire, release),
  );
}

function isExitProtected(
  exit: ExitStatement,
  acquire: ResourceCall,
  releases: readonly ResourceCall[],
  tries: readonly TryConstruct[],
): boolean {
  if (
    releases.some(
      (release) =>
        isPairedRelease(acquire, release) &&
        release.index >= exit.keywordIndex &&
        release.index < exit.endIndex,
    )
  ) {
    return true;
  }
  for (const construct of tries) {
    const finallyRelease =
      construct.finallyStart !== null &&
      construct.finallyEnd !== null &&
      hasPairedReleaseInRange(releases, acquire, construct.finallyStart, construct.finallyEnd);
    const inTry = exit.keywordIndex >= construct.tryStart && exit.keywordIndex < construct.tryEnd;
    const inCatch =
      construct.catchStart !== null &&
      construct.catchEnd !== null &&
      exit.keywordIndex >= construct.catchStart &&
      exit.keywordIndex < construct.catchEnd;
    if (finallyRelease && (inTry || inCatch)) return true;
    if (
      exit.kind === "throw" &&
      inTry &&
      construct.catchStart !== null &&
      construct.catchEnd !== null &&
      hasPairedReleaseInRange(releases, acquire, construct.catchStart, construct.catchEnd)
    ) {
      return true;
    }
  }
  return false;
}

function containsIdentifier(text: string, identifier: string): boolean {
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w$.])${escaped}(?![\\w$])`).test(text);
}

function returnTransfersOwnership(exit: ExitStatement, raw: string, acquire: ResourceCall): boolean {
  if (exit.kind !== "return") return false;
  const expression = raw
    .slice(exit.keywordIndex + "return".length, exit.endIndex)
    .replace(/;\s*$/, "")
    .trim();
  if (!expression) return false;
  const handles: string[] = [];
  if (acquire.binding) handles.push(acquire.binding);
  if (acquire.receiver && !acquire.receiver.includes(".")) handles.push(acquire.receiver);
  if (acquire.receiver && /^this(?:\.[A-Za-z_$][A-Za-z0-9_$]*)+$/.test(acquire.receiver)) {
    handles.push(acquire.receiver);
  }
  for (const handle of handles) {
    if (expression === handle) return true;
    if (/^[{[][\s\S]*[}\]]$/.test(expression) && containsIdentifier(expression, handle)) return true;
  }
  return false;
}

function bypassExitsForFunction(
  masked: string,
  raw: string,
  functions: readonly JsFunctionRange[],
  fn: JsFunctionRange,
): BypassExit[] {
  const ownMasked = ownFunctionCode(masked, functions, fn);
  const ownRaw = ownFunctionCode(raw, functions, fn);
  const { acquisitions, releases } = collectResourceCalls(ownMasked, ownRaw, fn);
  if (acquisitions.length === 0 || releases.length === 0) return [];
  const paired: Array<{ acquire: ResourceCall; firstRelease: ResourceCall }> = [];
  for (const acquire of acquisitions) {
    const matching = releases.filter((release) => isPairedRelease(acquire, release));
    if (matching.length === 0) continue;
    paired.push({ acquire, firstRelease: matching[0] });
  }
  if (paired.length === 0) return [];
  const exits = collectExitStatements(ownMasked, ownRaw, fn);
  const tries = parseTryConstructs(ownMasked, fn.bodyStart, fn.bodyEnd);
  const bypasses: BypassExit[] = [];
  for (const exit of exits) {
    for (const { acquire, firstRelease } of paired) {
      if (exit.keywordIndex <= acquire.index || exit.keywordIndex >= firstRelease.index) continue;
      if (returnTransfersOwnership(exit, ownRaw, acquire)) continue;
      if (isExitProtected(exit, acquire, releases, tries)) continue;
      bypasses.push({ signature: exit.signature, line: exit.line, acq: acquire, release: firstRelease });
      break;
    }
  }
  return bypasses;
}

function collectBypasses(
  masked: string,
  raw: string,
): Map<string, { name: string; bypasses: BypassExit[] }> {
  const functions = extractJsFunctions(masked);
  const result = new Map<string, { name: string; bypasses: BypassExit[] }>();
  const ordinals = new Map<string, number>();
  for (const fn of functions) {
    const ordinal = ordinals.get(fn.name) ?? 0;
    ordinals.set(fn.name, ordinal + 1);
    const key = `${fn.name}#${ordinal}`;
    result.set(key, { name: fn.name, bypasses: bypassExitsForFunction(masked, raw, functions, fn) });
  }
  return result;
}

function signatureCounts(bypasses: readonly BypassExit[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const bypass of bypasses) {
    counts.set(bypass.signature, (counts.get(bypass.signature) ?? 0) + 1);
  }
  return counts;
}

function safeIdentifier(value: string): string | null {
  if (value.length === 0 || value.length > 64) return null;
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/.test(value)) return null;
  if (containsSensitiveText(value)) return null;
  return value;
}

function buildHint(path: string, functionName: string, acquireTarget: string, releaseTarget: string): string | null {
  const safeAcquire = safeIdentifier(acquireTarget);
  const safeRelease = safeIdentifier(releaseTarget);
  if (!safeAcquire || !safeRelease) return null;
  const safeFunction = safeIdentifier(functionName);
  const tail = `对 ${safeAcquire} 的配对释放；请核对所有退出路径都释放该资源。`;
  if (safeFunction) {
    const withFunction = `${SOURCE_LABEL} 本次编辑在 ${path} 的 ${safeFunction} 函数新增退出路径，可能绕过 ${safeRelease} ${tail}`;
    if (isHintWithinLimit(withFunction)) return withFunction;
  }
  const plain = `${SOURCE_LABEL} 本次编辑在 ${path} 新增退出路径，可能绕过 ${safeRelease} ${tail}`;
  return isHintWithinLimit(plain) ? plain : null;
}

export function evaluateAcquireReleaseGuard(result: VerifiedTurn): Candidate | null {
  const evidence = reconstructEditedText(result);
  if (!evidence) return null;
  if (!JS_TS_PATH.test(evidence.path) || !isScopedStackPath(evidence.path)) return null;
  const before = collectBypasses(maskedJsCode(evidence.before), evidence.before);
  const after = collectBypasses(maskedJsCode(evidence.after), evidence.after);

  let selected: {
    functionKey: string;
    functionName: string;
    bypass: BypassExit;
    total: number;
  } | null = null;
  for (const [functionKey, afterEntry] of after) {
    if (afterEntry.bypasses.length === 0) continue;
    const beforeCounts = signatureCounts(before.get(functionKey)?.bypasses ?? []);
    const afterCounts = signatureCounts(afterEntry.bypasses);
    for (const [signature, count] of afterCounts) {
      const previousCount = beforeCounts.get(signature) ?? 0;
      if (count <= previousCount) continue;
      const matching = afterEntry.bypasses.filter((bypass) => bypass.signature === signature);
      const bypass = matching[Math.min(previousCount, matching.length - 1)];
      const total = afterEntry.bypasses.length;
      if (
        !selected ||
        bypass.line < selected.bypass.line ||
        (bypass.line === selected.bypass.line && functionKey < selected.functionKey)
      ) {
        selected = { functionKey, functionName: afterEntry.name, bypass, total };
      }
    }
  }
  if (!selected) return null;
  const hint = buildHint(
    evidence.path,
    selected.functionName,
    selected.bypass.acq.target,
    selected.bypass.release.target,
  );
  if (!hint) return null;
  return {
    ruleId: E44_RULE_ID,
    upstreamId: E44_UPSTREAM_ID,
    priority: E44_PRIORITY,
    factKey: `${E44_RULE_ID}:${E44_UPSTREAM_ID}:${JSON.stringify([
      evidence.path,
      selected.functionKey,
      selected.bypass.acq.target,
      selected.bypass.release.target,
      selected.total,
    ])}`,
    hint,
  };
}
