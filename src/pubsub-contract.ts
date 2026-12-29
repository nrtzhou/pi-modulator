import {
  balancedSlice,
  blankJsComments,
  blankJsNonCode,
  lineNumberAt,
  parseDestructuredKeys,
  parseObjectLiteralKeys,
  splitTopLevel,
} from "./contract-source.ts";
import { isSafeIdentifier, isSafeTopicName } from "./contract-guard-evidence.ts";

// Pure event publish/subscribe contract parsing for E38. Topics must resolve to
// a safe literal or a visible constant; payload changes only count when the
// previously read subscriber handler still reads the removed field.

export interface PublishGroup {
  topic: string;
  payloadKeys: Set<string>;
  payloadUnknown: boolean;
}

export interface PublishExtraction {
  groups: Map<string, PublishGroup>;
  dynamic: boolean;
}

export type PubSubDelta =
  | { kind: "topic-dropped"; topic: string; replacementTopics: string[] }
  | { kind: "payload-changed"; topic: string; removedKeys: string[] };

export interface SubscriberSite {
  topic: string;
  line: number;
  subscribeStart: number;
  subscribeOpen: number;
  handlerArg: string;
}

export interface SubscriberFinding {
  site: SubscriberSite;
  kind: "topic" | "payload";
  field?: string;
  line: number;
}

const PUBLISH_CALL =
  /\b([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\.\s*(emit|emitAsync|publish|publishAsync|dispatch|dispatchAsync|enqueue|notify)\s*\(/g;
const SUBSCRIBE_CALL =
  /\b([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\.\s*(on|once|addListener|subscribe|register|handle)\s*\(/g;
const LITERAL_TOPIC = /^(['"`])([^'"`$\r\n]+)\1$/;
const IDENTIFIER_EXPR = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractTopicConstants(source: string): Map<string, string> {
  const constants = new Map<string, string>();
  const syntax = blankJsComments(source);
  const scalar = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(['"`])([^'"`$\r\n]+)\2/g;
  for (const match of syntax.matchAll(scalar)) {
    if (isSafeTopicName(match[3])) constants.set(match[1], match[3]);
  }
  const objectStart = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:Object\.freeze\s*\(\s*)?\{/g;
  for (const match of syntax.matchAll(objectStart)) {
    const openIndex = match.index + match[0].length - 1;
    const balanced = balancedSlice(source, openIndex, "{", "}");
    if (!balanced) continue;
    for (const part of splitTopLevel(balanced.inner, ",")) {
      const entry = /^([A-Za-z_$][\w$]*)\s*:\s*(['"`])([^'"`$\r\n]+)\2$/.exec(part);
      if (!entry || !isSafeTopicName(entry[3])) continue;
      constants.set(`${match[1]}.${entry[1]}`, entry[3]);
      if (/^[A-Z][A-Z0-9_]{2,}$/.test(entry[1])) constants.set(entry[1], entry[3]);
    }
  }
  return constants;
}

function resolveTopicExpression(expr: string, constants: ReadonlyMap<string, string>): string | null {
  const text = expr.trim();
  const literal = LITERAL_TOPIC.exec(text);
  if (literal) return isSafeTopicName(literal[2]) ? literal[2] : null;
  if (!IDENTIFIER_EXPR.test(text)) return null;
  const resolved = constants.get(text);
  if (resolved) return resolved;
  const tail = text.includes(".") ? text.slice(text.lastIndexOf(".") + 1) : null;
  if (tail && constants.has(tail)) return constants.get(tail) ?? null;
  return null;
}

function resolvePayloadArg(source: string, callStart: number, rawArg: string): Set<string> | null {
  const arg = blankJsComments(rawArg).trim();
  if (arg.startsWith("{")) {
    const summary = parseObjectLiteralKeys(arg);
    return summary && !summary.unknown ? summary.keys : null;
  }
  if (!IDENTIFIER_EXPR.test(arg)) return null;
  const prefix = blankJsComments(source.slice(Math.max(0, callStart - 2000), callStart));
  const declaration = new RegExp(`\\b(?:const|let|var)\\s+${escapeRegExp(arg)}\\s*=\\s*`, "g");
  let last: RegExpExecArray | null = null;
  for (const match of prefix.matchAll(declaration)) last = match;
  if (!last) return null;
  const valueStart = last.index + last[0].length;
  if (prefix[valueStart] !== "{") return null;
  const balanced = balancedSlice(prefix, valueStart, "{", "}");
  if (!balanced) return null;
  const summary = parseObjectLiteralKeys(prefix.slice(valueStart, balanced.endIndex));
  return summary && !summary.unknown ? summary.keys : null;
}

export function extractPublishSites(source: string, constants: ReadonlyMap<string, string>): PublishExtraction {
  const code = blankJsNonCode(source);
  const groups = new Map<string, PublishGroup>();
  let dynamic = false;
  for (const match of code.matchAll(PUBLISH_CALL)) {
    const openIndex = match.index + match[0].length - 1;
    const balanced = balancedSlice(source, openIndex, "(", ")");
    if (!balanced) continue;
    const args = splitTopLevel(balanced.inner, ",");
    if (args.length === 0) continue;
    const topic = resolveTopicExpression(args[0], constants);
    if (!topic) {
      dynamic = true;
      continue;
    }
    const keys = args.length < 2 ? new Set<string>() : resolvePayloadArg(source, match.index, args[1]);
    let group = groups.get(topic);
    if (!group) {
      group = { topic, payloadKeys: new Set<string>(), payloadUnknown: false };
      groups.set(topic, group);
    }
    if (keys === null) {
      group.payloadUnknown = true;
      continue;
    }
    for (const key of keys) if (isSafeIdentifier(key)) group.payloadKeys.add(key);
  }
  return { groups, dynamic };
}

function sortedDifference(left: Set<string>, right: Set<string>): string[] {
  return [...left].filter((value) => !right.has(value)).sort();
}

export function detectPubSubDeltas(
  beforeSource: string,
  afterSource: string,
  beforeConstants: ReadonlyMap<string, string>,
  afterConstants: ReadonlyMap<string, string>,
): PubSubDelta[] {
  const before = extractPublishSites(beforeSource, beforeConstants);
  const after = extractPublishSites(afterSource, afterConstants);
  if (before.dynamic || after.dynamic) return [];
  const deltas: PubSubDelta[] = [];
  const replacementTopics = [...after.groups.keys()].filter((topic) => !before.groups.has(topic)).sort();
  for (const [topic, beforeGroup] of before.groups) {
    const afterGroup = after.groups.get(topic);
    if (!afterGroup) {
      deltas.push({ kind: "topic-dropped", topic, replacementTopics });
      continue;
    }
    if (beforeGroup.payloadUnknown || afterGroup.payloadUnknown) continue;
    const removedKeys = sortedDifference(beforeGroup.payloadKeys, afterGroup.payloadKeys);
    if (removedKeys.length > 0) deltas.push({ kind: "payload-changed", topic, removedKeys });
  }
  return deltas.sort((a, b) => a.kind.localeCompare(b.kind) || a.topic.localeCompare(b.topic));
}

export function extractSubscriberSites(source: string, constants: ReadonlyMap<string, string>): SubscriberSite[] {
  const code = blankJsNonCode(source);
  const sites: SubscriberSite[] = [];
  for (const match of code.matchAll(SUBSCRIBE_CALL)) {
    const openIndex = match.index + match[0].length - 1;
    const balanced = balancedSlice(source, openIndex, "(", ")");
    if (!balanced) continue;
    const args = splitTopLevel(balanced.inner, ",");
    if (args.length < 2) continue;
    const topic = resolveTopicExpression(args[0], constants);
    if (!topic) continue;
    sites.push({
      topic,
      line: lineNumberAt(source, match.index),
      subscribeStart: match.index,
      subscribeOpen: openIndex,
      handlerArg: args[1],
    });
  }
  return sites;
}

interface ParsedHandler {
  params: string;
  body: string;
  bodyStart: number;
  paramsStart: number;
}

function parseFunctionAt(source: string, syntax: string, start: number): ParsedHandler | null {
  let cursor = start;
  while (cursor < syntax.length && /\s/.test(syntax[cursor])) cursor += 1;
  if (syntax.startsWith("async", cursor) && !/[A-Za-z0-9_$]/.test(syntax[cursor + 5] ?? "")) {
    cursor += 5;
    while (cursor < syntax.length && /\s/.test(syntax[cursor])) cursor += 1;
  }
  if (syntax.startsWith("function", cursor) && !/[A-Za-z0-9_$]/.test(syntax[cursor + 8] ?? "")) {
    const paramsOpen = syntax.indexOf("(", cursor + 8);
    if (paramsOpen < 0) return null;
    const params = balancedSlice(source, paramsOpen, "(", ")");
    if (!params) return null;
    let bodyOpen = params.endIndex;
    while (bodyOpen < syntax.length && /\s/.test(syntax[bodyOpen])) bodyOpen += 1;
    if (syntax[bodyOpen] !== "{") return null;
    const body = balancedSlice(source, bodyOpen, "{", "}");
    if (!body) return null;
    return { params: params.inner, body: body.inner, bodyStart: bodyOpen + 1, paramsStart: paramsOpen + 1 };
  }
  const arrow = syntax.indexOf("=>", cursor);
  if (arrow < 0) return null;
  const paramsRaw = syntax.slice(cursor, arrow).trim();
  if (!paramsRaw.startsWith("(")) return null;
  const relativeOpen = syntax.slice(cursor, arrow).indexOf("(");
  if (relativeOpen < 0) return null;
  const paramsOpen = cursor + relativeOpen;
  const params = balancedSlice(source, paramsOpen, "(", ")");
  if (!params || params.endIndex > arrow) return null;
  let bodyStart = arrow + 2;
  while (bodyStart < syntax.length && /\s/.test(syntax[bodyStart])) bodyStart += 1;
  if (syntax[bodyStart] === "{") {
    const body = balancedSlice(source, bodyStart, "{", "}");
    if (!body) return null;
    return { params: params.inner, body: body.inner, bodyStart: bodyStart + 1, paramsStart: paramsOpen + 1 };
  }
  return { params: params.inner, body: source.slice(bodyStart), bodyStart, paramsStart: paramsOpen + 1 };
}

function firstParamShape(params: string): { name: string | null; destructured: string[] | null } {
  const first = splitTopLevel(params, ",")[0]?.trim() ?? "";
  if (first.length === 0) return { name: null, destructured: null };
  if (first.startsWith("{")) {
    const balanced = balancedSlice(first, 0, "{", "}");
    if (!balanced) return { name: null, destructured: null };
    return { name: null, destructured: parseDestructuredKeys(balanced.inner) };
  }
  const name = /^([A-Za-z_$][\w$]*)/.exec(first)?.[1] ?? null;
  return { name, destructured: null };
}

function resolveHandler(source: string, syntax: string, site: SubscriberSite): ParsedHandler | null {
  const rawArg = site.handlerArg.trim();
  if (/^[A-Za-z_$][\w$]*$/.test(rawArg)) {
    const declaration = new RegExp(
      `(?:function\\s+${escapeRegExp(rawArg)}\\b|(?:const|let|var)\\s+${escapeRegExp(rawArg)}\\s*=\\s*)`,
    ).exec(syntax);
    if (!declaration) return null;
    if (declaration[0].startsWith("function")) return parseFunctionAt(source, syntax, declaration.index);
    const valueStart = declaration.index + declaration[0].length;
    return parseFunctionAt(source, syntax, valueStart);
  }
  const handlerStart = source.indexOf(rawArg, site.subscribeOpen + 1);
  if (handlerStart < 0) return null;
  return parseFunctionAt(source, syntax, handlerStart);
}

function findPayloadReference(
  source: string,
  handler: ParsedHandler,
  removedKeys: readonly string[],
  subscribeLine: number,
): { field: string; line: number } | null {
  const shape = firstParamShape(handler.params);
  if (shape.destructured) {
    const matched = removedKeys.find((key) => shape.destructured!.includes(key));
    if (matched) return { field: matched, line: lineNumberAt(source, handler.paramsStart) };
  }
  if (!shape.name) return null;
  const bodyCode = blankJsNonCode(handler.body);
  const bodySyntax = blankJsComments(handler.body);
  for (const key of removedKeys) {
    const dot = new RegExp(`\\b${shape.name}\\s*(?:\\?\\.|\\.)\\s*${key}\\b`).exec(bodyCode);
    if (dot) return { field: key, line: lineNumberAt(source, handler.bodyStart + dot.index) };
    const bracket = new RegExp(`\\b${shape.name}\\s*\\[\\s*['"]${key}['"]\\s*\\]`).exec(bodySyntax);
    if (bracket) return { field: key, line: lineNumberAt(source, handler.bodyStart + bracket.index) };
    const destructure = new RegExp(`\\{([^{}]*)\\}\\s*=\\s*(?:await\\s+)?${shape.name}\\b`, "g");
    for (const match of bodySyntax.matchAll(destructure)) {
      if (!parseDestructuredKeys(match[1]).includes(key)) continue;
      return { field: key, line: lineNumberAt(source, handler.bodyStart + match.index) };
    }
  }
  void subscribeLine;
  return null;
}

export function findSubscriberFindings(
  source: string,
  sites: readonly SubscriberSite[],
  deltas: readonly PubSubDelta[],
): SubscriberFinding[] {
  const syntax = blankJsComments(source);
  const findings: SubscriberFinding[] = [];
  for (const delta of deltas) {
    for (const site of sites) {
      if (site.topic !== delta.topic) continue;
      if (delta.kind === "topic-dropped") {
        findings.push({ site, kind: "topic", line: site.line });
        continue;
      }
      const handler = resolveHandler(source, syntax, site);
      if (!handler) continue;
      const reference = findPayloadReference(source, handler, delta.removedKeys, site.line);
      if (reference) findings.push({ site, kind: "payload", field: reference.field, line: reference.line });
    }
  }
  return findings;
}

export function mergeSharedConstants(sources: readonly string[]): Map<string, string> {
  const merged = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const source of sources) {
    for (const [name, value] of extractTopicConstants(source)) {
      if (ambiguous.has(name)) continue;
      if (merged.has(name) && merged.get(name) !== value) {
        merged.delete(name);
        ambiguous.add(name);
        continue;
      }
      merged.set(name, value);
    }
  }
  return merged;
}
