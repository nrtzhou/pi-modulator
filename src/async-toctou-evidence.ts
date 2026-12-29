import { findMatchingDelimiter, scanJsSource } from "./js-source-scan.ts";

// Independent evidence scanner for E46 (gray-async-toctou-guard). It compares
// before/after verified edit texts for newly introduced unlocked async waits
// between a state check/read and a write of the same state identity.

const MAX_SOURCE_CHARS = 256 * 1024;
const IGNORED_RECEIVERS = new Set([
  "Math",
  "JSON",
  "Object",
  "Array",
  "Number",
  "String",
  "Date",
  "Promise",
  "Reflect",
  "console",
  "headers",
  "searchParams",
  "params",
  "query",
  "URL",
  "URLSearchParams",
  "RegExp",
]);
const READ_METHOD = /^(?:get|find|fetch|load|read|has|peek|lookup|select)[A-Za-z0-9_$]*$/;
const WRITE_METHOD =
  /^(?:set|save|update|put|write|mark|store|overwrite|replace|record|persist|insert)[A-Za-z0-9_$]*$/;
const ATOMIC_METHOD =
  /(?:Atomically|Atomic|CompareAndSwap|Cas|IfUnused|IfUnclaimed|IfSufficient|IfAvailable|IfWithin|IfMatch|IfVersion|IfActive|Conditionally|TryClaim|TryReserve|TryAcquire|TryDebit|TryConsume|TryRedeem|WithVersion|ExpectedVersion|IncrementAtomically|DecrementAtomically)/i;
const WRAPPER_PATTERN =
  /(?<![\w$])(?:[A-Za-z_$][\w$]*\s*\.\s*)*(?:withKeyLock|withKeyMutex|withLock|withMutex|runExclusive|serializeByKey|executeLocked|withTransaction|inTransaction|inImmediateTransaction|runInTransaction|beginTransaction|transaction|\$transaction)\s*\(/g;
const METHOD_CALL_PATTERN =
  /(?<![\w$.])(await\s+)?((?:[A-Za-z_$][\w$]*\s*\.\s*)*[A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*(?:<[^;()]{0,80}>)?\s*\(/g;
const PREPARE_CALL_PATTERN =
  /(?<![\w$.])((?:[A-Za-z_$][\w$]*\s*\.\s*)*[A-Za-z_$][\w$]*)\s*\.\s*prepare\s*\(/g;
const CONDITION_PATTERN = /(?<![\w$])(?:if|while)\s*\(/g;
const PROPERTY_CHAIN = "([A-Za-z_$][\\w$]*(?:\\s*\\.\\s*[A-Za-z_$][\\w$]*)+)";
const PROPERTY_READ_PATTERN = new RegExp(`(?<![\\w$.])${PROPERTY_CHAIN}(?!\\s*\\()`, "g");
const PROPERTY_WRITE_PATTERN = new RegExp(
  `(?<![\\w$.])${PROPERTY_CHAIN}\\s*(?:(?:\\*\\*|<<|>>|>>>|&&|\\|\\||\\?\\?|[+\\-*/%&|^])?=(?![=>])|\\+\\+|--)`,
  "g",
);
const PREFIX_UPDATE_PATTERN = new RegExp(`(?:\\+\\+|--)\\s*${PROPERTY_CHAIN}`, "g");

interface AsyncFunctionRange {
  name: string | null;
  start: number;
  bodyStart: number;
  bodyEnd: number;
}

interface StateAccess {
  receiver: string;
  method: string;
  start: number;
  end: number;
  awaited: boolean;
  property: boolean;
}

interface WrapperSpan {
  start: number;
  end: number;
}

export interface AsyncToctouFinding {
  functionName: string | null;
  state: string;
}

function normalizeReceiver(value: string): string {
  return value.replace(/\s+/g, "");
}

function lastReceiverSegment(receiver: string): string {
  const parts = receiver.split(".");
  return parts[parts.length - 1] ?? "";
}

function ignoredMethodReceiver(receiver: string): boolean {
  return IGNORED_RECEIVERS.has(lastReceiverSegment(receiver));
}

function ignoredPropertyState(receiver: string): boolean {
  const parts = receiver.split(".");
  return parts.some((part) => IGNORED_RECEIVERS.has(part));
}

function findBodyOpen(code: string, start: number, limit = 400): number {
  const open = code.indexOf("{", start);
  if (open < 0 || open - start > limit) return -1;
  const between = code.slice(start, open);
  if (between.includes(";")) return -1;
  return open;
}

function extractAsyncFunctions(code: string): AsyncFunctionRange[] {
  const found: AsyncFunctionRange[] = [];
  const seen = new Set<number>();
  const add = (name: string | null, start: number, bodyStart: number) => {
    if (bodyStart < 0 || seen.has(bodyStart)) return;
    const bodyEnd = findMatchingDelimiter(code, bodyStart, "{", "}");
    if (bodyEnd < 0) return;
    seen.add(bodyStart);
    found.push({ name, start, bodyStart, bodyEnd });
  };
  for (const match of code.matchAll(/(?<![\w$])async\s+function\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
    const openParen = match.index + match[0].lastIndexOf("(");
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    if (closeParen < 0) continue;
    add(match[1], match.index, findBodyOpen(code, closeParen + 1));
  }
  for (const match of code.matchAll(
    /(?<![\w$])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*async\s*(?:\(([^)]*)\)|([A-Za-z_$][\w$]*))\s*=>\s*\{/g,
  )) {
    add(match[1], match.index, match.index + match[0].length - 1);
  }
  for (const match of code.matchAll(/(?<![\w$])async\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (match[1] === "function") continue;
    const openParen = match.index + match[0].lastIndexOf("(");
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    if (closeParen < 0) continue;
    add(match[1], match.index, findBodyOpen(code, closeParen + 1));
  }
  return found.sort((left, right) => left.start - right.start);
}

function extractMethodAccesses(code: string): { reads: StateAccess[]; writes: StateAccess[] } {
  const reads: StateAccess[] = [];
  const writes: StateAccess[] = [];
  for (const match of code.matchAll(METHOD_CALL_PATTERN)) {
    const receiver = normalizeReceiver(match[2]);
    const method = match[3];
    if (receiver.length === 0 || receiver.length > 80) continue;
    if (ignoredMethodReceiver(receiver)) continue;
    const awaited = Boolean(match[1]);
    const isRead = READ_METHOD.test(method);
    const isWrite = !isRead && WRITE_METHOD.test(method) && !ATOMIC_METHOD.test(method);
    if (!isRead && !isWrite) continue;
    const openParen = match.index + match[0].lastIndexOf("(");
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    const end = closeParen >= 0 ? closeParen + 1 : match.index + match[0].length;
    const access: StateAccess = {
      receiver,
      method,
      start: match.index,
      end,
      awaited,
      property: false,
    };
    if (isRead) reads.push(access);
    else writes.push(access);
  }
  return { reads, writes };
}

function awaitBefore(code: string, start: number): boolean {
  return /\bawait\s*$/.test(code.slice(Math.max(0, start - 24), start));
}

function extractSqlAccesses(code: string, text: string): { reads: StateAccess[]; writes: StateAccess[] } {
  const reads: StateAccess[] = [];
  const writes: StateAccess[] = [];
  for (const match of code.matchAll(PREPARE_CALL_PATTERN)) {
    const receiver = normalizeReceiver(match[1]);
    if (receiver.length === 0 || receiver.length > 80 || ignoredMethodReceiver(receiver)) continue;
    const openParen = match.index + match[0].lastIndexOf("(");
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    if (closeParen < 0) continue;
    const args = text.slice(openParen + 1, closeParen).trim();
    const quote = args[0];
    if (quote !== "'" && quote !== '"' && quote !== "`") continue;
    if (args.length < 2 || !args.endsWith(quote)) continue;
    const sql = args.slice(1, -1).trim();
    if (sql.length === 0 || sql.includes("${")) continue;
    const tail = code.slice(closeParen + 1, closeParen + 100);
    const methodMatch = /^\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/.exec(tail);
    if (!methodMatch) continue;
    const method = methodMatch[1];
    const methodOpen = closeParen + 1 + tail.indexOf("(");
    const methodClose = findMatchingDelimiter(code, methodOpen, "(", ")");
    const end = methodClose >= 0 ? methodClose + 1 : closeParen + 1 + methodMatch[0].length;
    const awaited = awaitBefore(code, match.index);
    if ((method === "get" || method === "all") && /^SELECT\b/i.test(sql)) {
      if (/\bFOR\s+(?:UPDATE|SHARE)\b/i.test(sql)) continue;
      reads.push({ receiver, method: "select", start: match.index, end, awaited, property: false });
      continue;
    }
    if (method !== "run" || !/^UPDATE\b/i.test(sql) || !/\bSET\b/i.test(sql)) continue;
    if (/\bWHERE\b[\s\S]*\bAND\b/i.test(sql)) continue;
    if (/\b(?:Atomically|IfVersion|IfMatch|IfActive|IfAvailable|IfSufficient)\b/i.test(sql)) continue;
    writes.push({ receiver, method: "update", start: match.index, end, awaited, property: false });
  }
  return { reads, writes };
}

function extractConditionPropertyReads(code: string): StateAccess[] {
  const reads: StateAccess[] = [];
  for (const match of code.matchAll(CONDITION_PATTERN)) {
    const openParen = match.index + match[0].lastIndexOf("(");
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    if (closeParen < 0) continue;
    const condition = code.slice(openParen + 1, closeParen);
    for (const chain of condition.matchAll(PROPERTY_READ_PATTERN)) {
      const state = normalizeReceiver(chain[1]);
      if (state.length === 0 || state.length > 80 || ignoredPropertyState(state)) continue;
      const start = openParen + 1 + chain.index;
      reads.push({
        receiver: state,
        method: state,
        start,
        end: start + chain[0].length,
        awaited: false,
        property: true,
      });
    }
  }
  return reads;
}

function extractPropertyWrites(code: string): StateAccess[] {
  const writes: StateAccess[] = [];
  for (const pattern of [PROPERTY_WRITE_PATTERN, PREFIX_UPDATE_PATTERN]) {
    for (const match of code.matchAll(pattern)) {
      const state = normalizeReceiver(match[1]);
      if (state.length === 0 || state.length > 80 || ignoredPropertyState(state)) continue;
      writes.push({
        receiver: state,
        method: state,
        start: match.index,
        end: match.index + match[0].length,
        awaited: false,
        property: true,
      });
    }
  }
  return writes;
}

function extractWrapperSpans(code: string): WrapperSpan[] {
  const spans: WrapperSpan[] = [];
  for (const match of code.matchAll(WRAPPER_PATTERN)) {
    const openParen = match.index + match[0].lastIndexOf("(");
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    if (closeParen > openParen) spans.push({ start: match.index, end: closeParen + 1 });
  }
  return spans;
}

function withinBody(access: StateAccess, fn: AsyncFunctionRange): boolean {
  return access.start >= fn.bodyStart && access.end <= fn.bodyEnd;
}

function protectedByWrapper(spans: WrapperSpan[], read: StateAccess, write: StateAccess): boolean {
  return spans.some(
    (span) =>
      read.start >= span.start &&
      read.end <= span.end &&
      write.start >= span.start &&
      write.end <= span.end,
  );
}

function hasInterleavingWait(code: string, read: StateAccess, write: StateAccess): boolean {
  const between = code.slice(read.end, write.start);
  if (/\bawait\b/.test(between)) return true;
  return read.awaited && write.awaited;
}

function matchingWrite(
  code: string,
  read: StateAccess,
  writes: StateAccess[],
  wrappers: WrapperSpan[],
): StateAccess | null {
  for (const write of writes) {
    if (write.start <= read.end || write.receiver !== read.receiver) continue;
    if (protectedByWrapper(wrappers, read, write)) continue;
    if (!hasInterleavingWait(code, read, write)) continue;
    return write;
  }
  return null;
}

export function countAsyncToctouWindows(text: string): AsyncToctouFinding[] {
  if (text.length > MAX_SOURCE_CHARS) return [];
  if (!text.includes("async") || !text.includes("await")) return [];
  const code = scanJsSource(text).code;
  const functions = extractAsyncFunctions(code);
  if (functions.length === 0) return [];
  const methods = extractMethodAccesses(code);
  const sql = extractSqlAccesses(code, text);
  const reads = [...methods.reads, ...sql.reads, ...extractConditionPropertyReads(code)].sort(
    (left, right) => left.start - right.start,
  );
  const writes = [...methods.writes, ...sql.writes, ...extractPropertyWrites(code)].sort(
    (left, right) => left.start - right.start,
  );
  const wrappers = extractWrapperSpans(code);
  const findings: AsyncToctouFinding[] = [];
  for (const fn of functions) {
    const fnReads = reads.filter((access) => withinBody(access, fn));
    const fnWrites = writes.filter((access) => withinBody(access, fn));
    const reported = new Set<string>();
    for (const read of fnReads) {
      if (reported.has(read.receiver)) continue;
      if (!matchingWrite(code, read, fnWrites, wrappers)) continue;
      reported.add(read.receiver);
      findings.push({ functionName: fn.name, state: read.receiver });
    }
  }
  return findings;
}
