import {
  balancedSlice,
  blankJsComments,
  blankJsNonCode,
  lineNumberAt,
  parseDestructuredKeys,
  parseObjectLiteralKeys,
  splitTopLevel,
} from "./contract-source.ts";
import { isSafeIdentifier, isSafeRouteText } from "./contract-guard-evidence.ts";

// Pure HTTP route/consumer contract parsing for E37. Route definitions and
// client calls are matched by method plus normalized URI template; consumers
// must show an actual old-contract dependence near the matching call.

export interface RouteContract {
  method: string;
  displayPath: string;
  template: string;
  responseKeys: Set<string>;
  responseUnknown: boolean;
  statuses: Set<number>;
  queryKeys: Set<string>;
  bodyKeys: Set<string>;
}

export interface HttpRouteDelta {
  method: string;
  displayPath: string;
  template: string;
  removedResponseKeys: string[];
  oldStatus: number | null;
  newStatus: number | null;
  addedQueryKeys: string[];
  addedBodyKeys: string[];
}

export interface ClientHttpCall {
  method: string;
  template: string;
  queryRaw: string;
  line: number;
  callStart: number;
  callEnd: number;
  args: string[];
  via: "fetch" | "verb" | "httpRequest";
}

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const ROUTE_CALL = /\b(?:router|app|server|fastify|hono)\s*\.\s*(get|post|put|patch|delete)\s*\(/gi;
const RESPONSE_CALL = /\.\s*(?:json|send)\s*\(/g;
const CLIENT_VERB_CALL = /\b(?:apiClient|client|httpClient|http|axios|ky|got)\s*\.\s*(get|post|put|patch|delete)\s*\(/gi;
const FETCH_CALL = /\bfetch\s*\(/g;
const HTTP_REQUEST_CALL = /\bhttpRequest\s*\(/g;

function unquoteSimpleLiteral(raw: string): string | null {
  const text = raw.trim();
  if (text.length < 2) return null;
  const quote = text[0];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;
  if (text[text.length - 1] !== quote) return null;
  const body = text.slice(1, -1);
  if (quote === "`" && body.includes("${")) return null;
  if (quote !== "`" && (body.includes("\n") || body.includes("\r"))) return null;
  return body.replace(/\\(['"`\\])/g, "$1");
}

function normalizeRoutePath(raw: string): string | null {
  if (!raw.startsWith("/") || raw.includes("?") || raw.includes("#")) return null;
  const segments: string[] = [];
  for (const segment of raw.split("/").filter(Boolean)) {
    if (/^:[A-Za-z_$][\w$]*$/.test(segment)) segments.push("*");
    else if (/^\{[A-Za-z_$][\w$]*\}$/.test(segment)) segments.push("*");
    else if (/^\[[A-Za-z_$][\w$]*\]$/.test(segment)) segments.push("*");
    else if (segment === "*") segments.push("*");
    else if (/^[A-Za-z0-9._~-]+$/.test(segment)) segments.push(segment);
    else return null;
  }
  return segments.length > 0 ? `/${segments.join("/")}` : null;
}

function parseClientUrl(rawArg: string): { template: string; queryRaw: string } | null {
  const text = rawArg.trim();
  if (text.length < 2) return null;
  const quote = text[0];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;
  if (text[text.length - 1] !== quote) return null;
  let body = text.slice(1, -1);
  if (quote !== "`" && (body.includes("\n") || body.includes("\r") || body.includes("${"))) return null;
  body = body.replace(/^https?:\/\/[^/]+/i, "");
  const base = /^\$\{[^{}]*\}(?=\/)/.exec(body);
  if (base) body = body.slice(base[0].length);
  if (!body.startsWith("/")) return null;
  const hashIndex = body.indexOf("#");
  if (hashIndex >= 0) body = body.slice(0, hashIndex);
  const queryIndex = body.indexOf("?");
  const rawPath = queryIndex >= 0 ? body.slice(0, queryIndex) : body;
  const queryRaw = queryIndex >= 0 ? body.slice(queryIndex + 1) : "";
  const segments: string[] = [];
  for (const segment of rawPath.split("/").filter(Boolean)) {
    if (segment.includes("${")) {
      if (/^\$\{[^{}]+\}$/.test(segment)) segments.push("*");
      else return null;
      continue;
    }
    if (segment.includes("}") || !/^[A-Za-z0-9._~-]+$/.test(segment)) return null;
    segments.push(segment);
  }
  return segments.length > 0 ? { template: `/${segments.join("/")}`, queryRaw } : null;
}

export function routeTemplateMatches(routeTemplate: string, clientTemplate: string): boolean {
  const route = routeTemplate.split("/").filter(Boolean);
  const client = clientTemplate.split("/").filter(Boolean);
  if (route.length !== client.length) return false;
  for (let index = 0; index < route.length; index += 1) {
    if (route[index] === "*") continue;
    if (client[index] === "*" || route[index] !== client[index]) return false;
  }
  return true;
}

function addDestructuredRequestKeys(handler: string, target: { queryKeys: Set<string>; bodyKeys: Set<string> }): void {
  const pattern = /(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*(?:req|request)\s*(?:\?\.|\.)\s*(query|body)\b/g;
  for (const match of handler.matchAll(pattern)) {
    const keys = parseDestructuredKeys(match[1]);
    const set = match[2] === "query" ? target.queryKeys : target.bodyKeys;
    for (const key of keys) if (isSafeIdentifier(key)) set.add(key);
  }
}

function extractRequestKeys(handler: string): { queryKeys: Set<string>; bodyKeys: Set<string> } {
  const code = blankJsNonCode(handler);
  const syntax = blankJsComments(handler);
  const result = { queryKeys: new Set<string>(), bodyKeys: new Set<string>() };
  const direct = /\b(?:req|request)\s*(?:\?\.|\.)\s*(query|body)\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/g;
  for (const match of code.matchAll(direct)) {
    if (!isSafeIdentifier(match[2])) continue;
    (match[1] === "query" ? result.queryKeys : result.bodyKeys).add(match[2]);
  }
  const bracket = /\b(?:req|request)\s*(?:\?\.|\.)\s*(query|body)\s*\[\s*['"]([A-Za-z_$][\w$]*)['"]\s*\]/g;
  for (const match of syntax.matchAll(bracket)) {
    if (code[match.index] === " " || !isSafeIdentifier(match[2])) continue;
    (match[1] === "query" ? result.queryKeys : result.bodyKeys).add(match[2]);
  }
  addDestructuredRequestKeys(code, result);
  return result;
}

function effectiveStatusCode(handler: string, callStart: number): number {
  const prefix = handler.slice(Math.max(0, callStart - 120), callStart);
  const match = /\.\s*(?:status|code)\s*\(\s*([1-5]\d\d)\s*\)\s*$/.exec(prefix.trimEnd());
  return match ? Number(match[1]) : 200;
}

function extractResponseShape(handler: string): {
  responseKeys: Set<string>;
  responseUnknown: boolean;
  statuses: Set<number>;
} {
  const responseKeys = new Set<string>();
  let responseUnknown = false;
  const statuses = new Set<number>();
  let responseCount = 0;
  const code = blankJsNonCode(handler);
  for (const match of code.matchAll(RESPONSE_CALL)) {
    const openIndex = match.index + match[0].length - 1;
    const balanced = balancedSlice(handler, openIndex, "(", ")");
    if (!balanced) continue;
    responseCount += 1;
    statuses.add(effectiveStatusCode(code, match.index));
    const args = splitTopLevel(balanced.inner, ",");
    if (args.length === 0 || !args[0].startsWith("{")) {
      responseUnknown = true;
      continue;
    }
    const summary = parseObjectLiteralKeys(args[0]);
    if (!summary || summary.unknown) {
      responseUnknown = true;
      continue;
    }
    for (const key of summary.keys) if (isSafeIdentifier(key)) responseKeys.add(key);
  }
  if (responseCount === 0) responseUnknown = true;
  return { responseKeys, responseUnknown, statuses };
}

export function extractRouteContracts(source: string): Map<string, RouteContract> {
  const code = blankJsNonCode(source);
  const routes = new Map<string, RouteContract>();
  const duplicates = new Set<string>();
  for (const match of code.matchAll(ROUTE_CALL)) {
    const method = match[1].toUpperCase();
    if (!HTTP_METHODS.has(method)) continue;
    const openIndex = match.index + match[0].length - 1;
    const balanced = balancedSlice(source, openIndex, "(", ")");
    if (!balanced) continue;
    const args = splitTopLevel(balanced.inner, ",");
    if (args.length < 2) continue;
    const displayPath = unquoteSimpleLiteral(args[0]);
    if (!displayPath || !isSafeRouteText(displayPath)) continue;
    const template = normalizeRoutePath(displayPath);
    if (!template) continue;
    const key = `${method} ${template}`;
    if (routes.has(key)) {
      duplicates.add(key);
      continue;
    }
    const handler = args.slice(1).join(",");
    const shape = extractResponseShape(handler);
    const request = extractRequestKeys(handler);
    routes.set(key, {
      method,
      displayPath,
      template,
      responseKeys: shape.responseKeys,
      responseUnknown: shape.responseUnknown,
      statuses: shape.statuses,
      queryKeys: request.queryKeys,
      bodyKeys: request.bodyKeys,
    });
  }
  for (const key of duplicates) routes.delete(key);
  return routes;
}

function sortedDifference(left: Set<string>, right: Set<string>): string[] {
  return [...left].filter((value) => !right.has(value)).sort();
}

function sortedNumberDifference(left: Set<number>, right: Set<number>): number[] {
  return [...left].filter((value) => !right.has(value)).sort((a, b) => a - b);
}

export function detectHttpRouteDeltas(beforeSource: string, afterSource: string): HttpRouteDelta[] {
  const beforeRoutes = extractRouteContracts(beforeSource);
  const afterRoutes = extractRouteContracts(afterSource);
  const deltas: HttpRouteDelta[] = [];
  for (const [key, beforeRoute] of beforeRoutes) {
    const afterRoute = afterRoutes.get(key);
    if (!afterRoute) continue;
    const removedResponseKeys =
      !beforeRoute.responseUnknown && !afterRoute.responseUnknown
        ? sortedDifference(beforeRoute.responseKeys, afterRoute.responseKeys)
        : [];
    const oldStatuses = sortedNumberDifference(beforeRoute.statuses, afterRoute.statuses);
    const newStatuses = sortedNumberDifference(afterRoute.statuses, beforeRoute.statuses);
    const oldStatus = oldStatuses.length > 0 && newStatuses.length > 0 ? oldStatuses[0] : null;
    const newStatus = oldStatus !== null ? newStatuses[0] : null;
    const addedQueryKeys = sortedDifference(afterRoute.queryKeys, beforeRoute.queryKeys);
    const addedBodyKeys = sortedDifference(afterRoute.bodyKeys, beforeRoute.bodyKeys);
    if (
      removedResponseKeys.length === 0 &&
      oldStatus === null &&
      addedQueryKeys.length === 0 &&
      addedBodyKeys.length === 0
    ) {
      continue;
    }
    deltas.push({
      method: beforeRoute.method,
      displayPath: beforeRoute.displayPath,
      template: beforeRoute.template,
      removedResponseKeys,
      oldStatus,
      newStatus,
      addedQueryKeys,
      addedBodyKeys,
    });
  }
  return deltas.sort((a, b) => a.method.localeCompare(b.method) || a.template.localeCompare(b.template));
}

function fetchMethod(args: readonly string[]): string | null {
  if (args.length < 2) return "GET";
  const options = blankJsComments(args[1]).trim();
  if (!options.startsWith("{") || options.includes("...")) return null;
  const methodMatch = /\bmethod\s*:\s*(['"])([A-Za-z]+)\1/.exec(options);
  if (methodMatch) {
    const method = methodMatch[2].toUpperCase();
    return HTTP_METHODS.has(method) ? method : null;
  }
  if (/\bmethod\s*:/.test(options)) return null;
  return "GET";
}

function buildClientCall(
  source: string,
  callStart: number,
  balanced: { inner: string; endIndex: number },
  method: string | null,
  args: string[],
  urlArgIndex: number,
  via: ClientHttpCall["via"],
): ClientHttpCall | null {
  if (!method || !HTTP_METHODS.has(method)) return null;
  const urlArg = args[urlArgIndex];
  if (typeof urlArg !== "string") return null;
  const url = parseClientUrl(urlArg);
  if (!url) return null;
  return {
    method,
    template: url.template,
    queryRaw: url.queryRaw,
    line: lineNumberAt(source, callStart),
    callStart,
    callEnd: balanced.endIndex,
    args,
    via,
  };
}

export function extractClientCalls(source: string): ClientHttpCall[] {
  const code = blankJsNonCode(source);
  const calls: ClientHttpCall[] = [];
  for (const match of code.matchAll(FETCH_CALL)) {
    const openIndex = match.index + match[0].length - 1;
    const balanced = balancedSlice(source, openIndex, "(", ")");
    if (!balanced) continue;
    const args = splitTopLevel(balanced.inner, ",");
    if (args.length === 0) continue;
    const call = buildClientCall(source, match.index, balanced, fetchMethod(args), args, 0, "fetch");
    if (call) calls.push(call);
  }
  for (const match of code.matchAll(CLIENT_VERB_CALL)) {
    const openIndex = match.index + match[0].length - 1;
    const balanced = balancedSlice(source, openIndex, "(", ")");
    if (!balanced) continue;
    const args = splitTopLevel(balanced.inner, ",");
    if (args.length === 0) continue;
    const call = buildClientCall(source, match.index, balanced, match[1].toUpperCase(), args, 0, "verb");
    if (call) calls.push(call);
  }
  for (const match of code.matchAll(HTTP_REQUEST_CALL)) {
    const openIndex = match.index + match[0].length - 1;
    const balanced = balancedSlice(source, openIndex, "(", ")");
    if (!balanced) continue;
    const args = splitTopLevel(balanced.inner, ",");
    if (args.length < 2) continue;
    const method = unquoteSimpleLiteral(args[0])?.toUpperCase() ?? null;
    const call = buildClientCall(source, match.index, balanced, method, args, 1, "httpRequest");
    if (call) calls.push(call);
  }
  return calls.sort((a, b) => a.callStart - b.callStart);
}

