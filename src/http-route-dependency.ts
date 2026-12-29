import {
  balancedSlice,
  blankJsComments,
  blankJsNonCode,
  lineNumberAt,
  parseDestructuredKeys,
  parseObjectLiteralKeys,
} from "./contract-source.ts";
import type { ClientHttpCall, HttpRouteDelta } from "./http-route-contract.ts";

// Consumer dependence detection for E37: a previously read client call must
// actually use the old response field, status or required request shape.

export interface HttpRouteDependency {
  kind: "field" | "status" | "request-query" | "request-body";
  field?: string;
  oldStatus?: number;
  newStatus?: number;
  line: number;
}

function windowAround(source: string, call: ClientHttpCall): { start: number; raw: string; code: string; syntax: string } {
  const lineStart = source.lastIndexOf("\n", call.callStart) + 1;
  const start = Math.max(0, lineStart);
  let end = call.callEnd;
  let newlines = 0;
  while (end < source.length && newlines < 12 && end - start < 1600) {
    if (source.charCodeAt(end) === 10) newlines += 1;
    end += 1;
  }
  const raw = source.slice(start, end);
  return { start, raw, code: blankJsNonCode(raw), syntax: blankJsComments(raw) };
}

function boundVariables(source: string, call: ClientHttpCall): { directKeys: string[]; candidates: string[] } {
  const lineStart = source.lastIndexOf("\n", call.callStart) + 1;
  const prefix = source.slice(Math.max(lineStart, call.callStart - 160), call.callStart);
  const candidates: string[] = [];
  const assign = /(?:^|[^A-Za-z0-9_$=!<>])\s*(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:await\s*)?$/.exec(prefix);
  if (assign) candidates.push(assign[1]);
  const destructure = /(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*(?:await\s*)?$/.exec(prefix);
  const directKeys: string[] = [];
  if (destructure) {
    const keys = parseDestructuredKeys(destructure[1]);
    for (const key of keys) {
      directKeys.push(key);
      candidates.push(key);
    }
  }
  return { directKeys, candidates };
}

function candidateJsonVariables(windowCode: string, responseVars: readonly string[]): string[] {
  const extras: string[] = [];
  for (const variable of responseVars) {
    const pattern = new RegExp(
      `(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*(?::[^=]+)?=\\s*(?:await\\s+)?${variable}\\s*\\.\\s*json\\s*\\(\\s*\\)`,
      "g",
    );
    for (const match of windowCode.matchAll(pattern)) extras.push(match[1]);
  }
  const thenCallback = /\.then\s*\(\s*(?:async\s+)?(?:\(\s*([A-Za-z_$][\w$]*)[^)]*\)|([A-Za-z_$][\w$]*))\s*=>/g;
  for (const match of windowCode.matchAll(thenCallback)) {
    const name = match[1] ?? match[2];
    if (name) extras.push(name);
  }
  return extras;
}

function findFieldDependency(
  windowCode: string,
  windowSyntax: string,
  windowStart: number,
  source: string,
  call: ClientHttpCall,
  responseVars: readonly string[],
  directKeys: readonly string[],
  removedKeys: readonly string[],
): HttpRouteDependency | null {
  for (const key of removedKeys) {
    if (directKeys.includes(key)) return { kind: "field", field: key, line: call.line };
  }
  const jsonVars = candidateJsonVariables(windowCode, responseVars);
  const candidates = [...new Set([...responseVars, ...jsonVars])];
  for (const key of removedKeys) {
    const destructure = new RegExp(
      `\\{([^{}]*)\\}\\s*=\\s*(?:await\\s+)?([A-Za-z_$][\\w$]*)\\s*\\.\\s*json\\s*\\(\\s*\\)`,
      "g",
    );
    for (const match of windowSyntax.matchAll(destructure)) {
      if (!responseVars.includes(match[2])) continue;
      if (!parseDestructuredKeys(match[1]).includes(key)) continue;
      return { kind: "field", field: key, line: lineNumberAt(source, windowStart + match.index) };
    }
    for (const variable of candidates) {
      const dot = new RegExp(`\\b${variable}\\s*(?:\\?\\.|\\.)\\s*${key}\\b`).exec(windowCode);
      if (dot) return { kind: "field", field: key, line: lineNumberAt(source, windowStart + dot.index) };
      const bracket = new RegExp(`\\b${variable}\\s*\\[\\s*['"]${key}['"]\\s*\\]`).exec(windowSyntax);
      if (bracket) return { kind: "field", field: key, line: lineNumberAt(source, windowStart + bracket.index) };
    }
    const destructureFromVar = new RegExp(
      `\\{([^{}]*)\\}\\s*=\\s*(?:await\\s+)?([A-Za-z_$][\\w$]*)\\b`,
      "g",
    );
    for (const match of windowSyntax.matchAll(destructureFromVar)) {
      if (!candidates.includes(match[2])) continue;
      if (!parseDestructuredKeys(match[1]).includes(key)) continue;
      return { kind: "field", field: key, line: lineNumberAt(source, windowStart + match.index) };
    }
    const inline = new RegExp(`\\.json\\s*\\(\\s*\\)\\s*\\)?\\s*(?:\\?\\.|\\.)\\s*${key}\\b`).exec(windowCode);
    if (inline) return { kind: "field", field: key, line: lineNumberAt(source, windowStart + inline.index) };
  }
  return null;
}

function findStatusDependency(
  windowCode: string,
  windowStart: number,
  source: string,
  responseVars: readonly string[],
  oldStatus: number,
): HttpRouteDependency | null {
  for (const variable of responseVars) {
    const pattern = new RegExp(
      `\\b${variable}\\s*(?:\\?\\.|\\.)\\s*status\\s*(?:===|!==|==|!=)\\s*${oldStatus}\\b`,
    ).exec(windowCode);
    if (pattern) return { kind: "status", oldStatus, line: lineNumberAt(source, windowStart + pattern.index) };
  }
  return null;
}

function directBodyKeys(rawArg: string | undefined): { known: boolean; keys: Set<string> } {
  if (rawArg === undefined) return { known: true, keys: new Set() };
  const syntax = blankJsComments(rawArg);
  const start = syntax.search(/\S/);
  if (start < 0) return { known: false, keys: new Set() };
  const stringify = /^JSON\.stringify\s*\(\s*/.exec(syntax.slice(start));
  const valueStart = stringify ? start + stringify[0].length : start;
  if (syntax[valueStart] !== "{") return { known: false, keys: new Set() };
  const balanced = balancedSlice(rawArg, valueStart, "{", "}");
  if (!balanced) return { known: false, keys: new Set() };
  const summary = parseObjectLiteralKeys(rawArg.slice(valueStart, balanced.endIndex));
  if (summary && !summary.unknown) return { known: true, keys: summary.keys };
  return { known: false, keys: new Set() };
}

function bodyKeysFromFetchOptions(rawOptions: string): { known: boolean; keys: Set<string> } {
  const syntax = blankJsComments(rawOptions);
  const bodyMatch = /\bbody\s*:\s*/.exec(syntax);
  if (!bodyMatch) return { known: true, keys: new Set() };
  return directBodyKeys(rawOptions.slice(bodyMatch.index + bodyMatch[0].length));
}

function missingBodyKey(delta: HttpRouteDelta, keys: Set<string>): string | null {
  return delta.addedBodyKeys.find((key) => !keys.has(key)) ?? null;
}

function findRequestDependency(call: ClientHttpCall, delta: HttpRouteDelta): HttpRouteDependency | null {
  const optionsCode = blankJsNonCode(call.args.slice(1).join(","));
  for (const key of delta.addedQueryKeys) {
    if (call.queryRaw.includes("${")) continue;
    const inQuery = new RegExp(`(?:^|[?&])${key}=`).test(call.queryRaw);
    if (inQuery || new RegExp(`\\b${key}\\b`).test(optionsCode)) continue;
    return { kind: "request-query", field: key, line: call.line };
  }
  if (delta.addedBodyKeys.length === 0 || call.method === "GET") return null;
  if (call.via === "fetch") {
    if (call.args.length < 2) {
      const missing = delta.addedBodyKeys[0];
      return { kind: "request-body", field: missing, line: call.line };
    }
    const body = bodyKeysFromFetchOptions(call.args[1]);
    if (!body.known) return null;
    const missing = missingBodyKey(delta, body.keys);
    return missing ? { kind: "request-body", field: missing, line: call.line } : null;
  }
  if (call.via === "verb") {
    const rawBody = call.args.length >= 2 ? call.args[1] : undefined;
    const body = directBodyKeys(rawBody);
    if (!body.known) return null;
    const missing = missingBodyKey(delta, body.keys);
    return missing ? { kind: "request-body", field: missing, line: call.line } : null;
  }
  if (call.args.length < 3) return null;
  const body = bodyKeysFromFetchOptions(call.args[2]);
  if (!body.known) return null;
  const missing = missingBodyKey(delta, body.keys);
  return missing ? { kind: "request-body", field: missing, line: call.line } : null;
}

export function findHttpRouteDependency(
  source: string,
  call: ClientHttpCall,
  delta: HttpRouteDelta,
): HttpRouteDependency | null {
  const window = windowAround(source, call);
  const bound = boundVariables(source, call);
  const field = findFieldDependency(
    window.code,
    window.syntax,
    window.start,
    source,
    call,
    bound.candidates,
    bound.directKeys,
    delta.removedResponseKeys,
  );
  if (field) return field;
  if (delta.oldStatus !== null && delta.newStatus !== null) {
    const status = findStatusDependency(window.code, window.start, source, bound.candidates, delta.oldStatus);
    if (status) return { ...status, newStatus: delta.newStatus };
  }
  return findRequestDependency(call, delta);
}

