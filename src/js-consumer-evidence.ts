import {
  buildTokenStream,
  collectConsumerBindings,
  escapeRegex,
  findMatching,
  isInsideCallContext,
  lineAt,
  splitTopLevel,
  type JsTokenStream,
} from "./js-module-evidence.ts";
import { parseBindingPattern } from "./js-contract-analysis.ts";
import { isHintWithinLimit } from "./limits.ts";
import { containsSensitiveText } from "./sensitive.ts";

// Consumer-side JS/TS evidence for the T23 guards. Call sites, destructuring,
// handlers, null branches and JSON sinks are located with the same tokenized
// view used by producer analysis; strings and comments cannot masquerade as
// executable code.

export interface ConsumerSite {
  path: string;
  line: number;
}

export function getTokenStream(
  visible: ReadonlyMap<string, string>,
  path: string,
  cache: Map<string, JsTokenStream>,
): JsTokenStream | null {
  const text = visible.get(path);
  if (text === undefined) return null;
  let stream = cache.get(path);
  if (!stream) {
    stream = buildTokenStream(text);
    cache.set(path, stream);
  }
  return stream;
}

export function validHint(hint: string): boolean {
  return isHintWithinLimit(hint) && !containsSensitiveText(hint);
}

export function collectConsumerSites(
  targetPath: string,
  fnName: string,
  visible: ReadonlyMap<string, string>,
  cache: Map<string, JsTokenStream>,
  findLines: (stream: JsTokenStream, localName: string) => number[],
): ConsumerSite[] {
  const bindings = collectConsumerBindings(targetPath, fnName, visible);
  const unique = new Map<string, ConsumerSite>();
  for (const binding of bindings) {
    const stream = getTokenStream(visible, binding.path, cache);
    if (!stream) continue;
    const lines = findLines(stream, binding.localName);
    if (lines.length === 0) continue;
    unique.set(`${binding.path}:${lines[0]}`, { path: binding.path, line: lines[0] });
  }
  return [...unique.values()].sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line);
}

export interface CallSite {
  index: number;
  endIndex: number;
  line: number;
}

export interface ResultReferences {
  callSites: CallSite[];
  variables: Set<string>;
}

export interface DestructuringSite {
  kind: "call" | "variable";
  target: string;
  keys: string[];
  line: number;
}

export interface DiscriminatorSets {
  classes: readonly string[];
  codes: readonly string[];
}

export function findCallSites(text: string, localName: string): CallSite[] {
  const sites: CallSite[] = [];
  const pattern = new RegExp(`${escapeRegex(localName)}\\s*\\(`, "g");
  for (const match of text.matchAll(pattern)) {
    const index = match.index;
    const previous = index > 0 ? text[index - 1] : "";
    if (previous && /[A-Za-z0-9_$.]/.test(previous)) continue;
    const before = text.slice(Math.max(0, index - 12), index);
    if (/\b(?:new|function)\s+$/.test(before)) continue;
    const open = index + match[0].lastIndexOf("(");
    const close = findMatching(text, open, "(", ")");
    if (close < 0) continue;
    sites.push({ index, endIndex: close + 1, line: lineAt(text, index) });
  }
  return sites;
}

export function collectDestructuringSites(stream: JsTokenStream, localName: string): DestructuringSite[] {
  const text = stream.text;
  const sites: DestructuringSite[] = [];
  for (const match of text.matchAll(/\b(?:const|let|var)\s*\{/g)) {
    const open = match.index + match[0].length - 1;
    const close = findMatching(text, open, "{", "}");
    if (close < 0) continue;
    const after = text.slice(close + 1);
    const parsed = parseBindingPattern(text.slice(open + 1, close), stream.strings);
    const call = new RegExp(`^\\s*=\\s*(?:await\\s+)?${escapeRegex(localName)}\\s*\\(`).exec(after);
    if (call) {
      sites.push({ kind: "call", target: localName, keys: parsed.keys, line: lineAt(text, match.index) });
      continue;
    }
    const variable = /^\s*=\s*([A-Za-z_$][A-Za-z0-9_$]{0,63})\b/.exec(after);
    if (variable) {
      sites.push({ kind: "variable", target: variable[1], keys: parsed.keys, line: lineAt(text, match.index) });
    }
  }
  return sites;
}

export function collectResultReferences(stream: JsTokenStream, localName: string): ResultReferences {
  const text = stream.text;
  const variables = new Set<string>();
  const assignment = new RegExp(
    `\\b(?:const|let|var)\\s+([A-Za-z_$][A-Za-z0-9_$]{0,63})\\s*=\\s*(?:await\\s+)?${escapeRegex(localName)}\\s*\\(`,
    "g",
  );
  for (const match of text.matchAll(assignment)) variables.add(match[1]);
  for (const match of text.matchAll(/\b(?:const|let|var)\s*\{/g)) {
    const open = match.index + match[0].length - 1;
    const close = findMatching(text, open, "{", "}");
    if (close < 0) continue;
    const after = text.slice(close + 1);
    if (!new RegExp(`^\\s*=\\s*(?:await\\s+)?${escapeRegex(localName)}\\s*\\(`).test(after)) continue;
    const parsed = parseBindingPattern(text.slice(open + 1, close), stream.strings);
    for (const local of parsed.locals) variables.add(local);
  }
  return { callSites: findCallSites(text, localName), variables };
}

export function findReturnKeyUsageLines(stream: JsTokenStream, localName: string, keys: readonly string[]): number[] {
  const keySet = new Set(keys);
  if (keySet.size === 0) return [];
  const text = stream.text;
  const lines = new Set<number>();
  const references = collectResultReferences(stream, localName);
  for (const call of references.callSites) {
    const tail = text.slice(call.endIndex, call.endIndex + 160);
    const property = /^\s*(?:\?\.|\.)\s*([A-Za-z_$][A-Za-z0-9_$]{0,63})/.exec(tail);
    if (property && keySet.has(property[1])) lines.add(call.line);
    const bracket = /^\s*\[\s*\u0001(\d+)\u0002\s*\]/.exec(tail);
    if (bracket && keySet.has(stream.strings[Number(bracket[1])] ?? "")) lines.add(call.line);
  }
  for (const site of collectDestructuringSites(stream, localName)) {
    if (site.kind === "call") {
      if (site.keys.some((key) => keySet.has(key))) lines.add(site.line);
    } else if (references.variables.has(site.target) && site.keys.some((key) => keySet.has(key))) {
      lines.add(site.line);
    }
  }
  for (const variable of references.variables) {
    for (const key of keySet) {
      const pattern = new RegExp(
        `(?<![A-Za-z0-9_$.])${escapeRegex(variable)}\\s*(?:\\?\\.|\\.)\\s*${escapeRegex(key)}\\b`,
        "g",
      );
      for (const match of text.matchAll(pattern)) lines.add(lineAt(text, match.index));
    }
    const bracketPattern = new RegExp(
      `(?<![A-Za-z0-9_$.])${escapeRegex(variable)}\\s*\\[\\s*\\u0001(\\d+)\\u0002\\s*\\]`,
      "g",
    );
    for (const match of text.matchAll(bracketPattern)) {
      const value = stream.strings[Number(match[1])];
      if (typeof value === "string" && keySet.has(value)) lines.add(lineAt(text, match.index));
    }
  }
  return [...lines].sort((left, right) => left - right);
}

function variableHasNullableBranch(text: string, variable: string): boolean {
  const escaped = escapeRegex(variable);
  const patterns = [
    new RegExp(`(?<![A-Za-z0-9_$.])!\\s*${escaped}(?![A-Za-z0-9_$.])`),
    new RegExp(`(?<![A-Za-z0-9_$.])${escaped}\\s*(?:===?|!==?)\\s*(?:null|undefined|false)\\b`),
    new RegExp(`\\b(?:null|undefined|false)\\s*(?:===?|!==?)\\s*${escaped}(?![A-Za-z0-9_$.])`),
    new RegExp(`\\bif\\s*\\(\\s*${escaped}\\s*\\)`),
    new RegExp(`(?<![A-Za-z0-9_$.])${escaped}\\s*\\?(?!\\.)`),
  ];
  return patterns.some((pattern) => pattern.test(text));
}

export function hasNullableBranch(stream: JsTokenStream, references: ResultReferences): boolean {
  const text = stream.text;
  for (const variable of references.variables) {
    if (variableHasNullableBranch(text, variable)) return true;
  }
  for (const call of references.callSites) {
    const before = text.slice(Math.max(0, call.index - 48), call.index);
    if (/\bif\s*\(\s*!\s*$/.test(before) || /\bif\s*\(\s*$/.test(before)) return true;
    const after = text.slice(call.endIndex, call.endIndex + 60);
    if (/^\s*(?:===?|!==?)\s*(?:null|undefined|false)\b/.test(after)) return true;
  }
  return false;
}

function isIndexInSpans(spans: ReadonlyArray<[number, number]>, index: number): boolean {
  return spans.some(([start, end]) => index >= start && index <= end);
}

export function findTrySpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  for (const match of text.matchAll(/\btry\b/g)) {
    let cursor = match.index + match[0].length;
    while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;
    if (text[cursor] !== "{") continue;
    const close = findMatching(text, cursor, "{", "}");
    if (close > cursor) spans.push([cursor, close]);
  }
  return spans;
}

export function findHandlerLines(stream: JsTokenStream, discriminator: DiscriminatorSets): number[] {
  const text = stream.text;
  const lines = new Set<number>();
  for (const className of discriminator.classes) {
    if (!className) continue;
    const pattern = new RegExp(`\\binstanceof\\s+(?:[A-Za-z_$][A-Za-z0-9_$]*\\s*\\.\\s*)*${escapeRegex(className)}\\b`, "g");
    for (const match of text.matchAll(pattern)) lines.add(lineAt(text, match.index));
  }
  const classes = new Set(discriminator.classes);
  if (classes.size > 0) {
    const namePattern =
      /(?:\.\s*name\s*(?:===?|!==?)\s*\u0001(\d+)\u0002|\u0001(\d+)\u0002\s*(?:===?|!==?)\s*[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*\s*\.\s*name)/g;
    for (const match of text.matchAll(namePattern)) {
      const value = stream.strings[Number(match[1] ?? match[2])];
      if (typeof value === "string" && classes.has(value)) lines.add(lineAt(text, match.index));
    }
  }
  const codes = new Set(discriminator.codes);
  if (codes.size > 0) {
    const codePattern =
      /(?:\.\s*code\s*(?:===?|!==?)\s*\u0001(\d+)\u0002|\u0001(\d+)\u0002\s*(?:===?|!==?)\s*[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*\s*\.\s*code|\bcase\s+\u0001(\d+)\u0002\s*:)/g;
    for (const match of text.matchAll(codePattern)) {
      const value = stream.strings[Number(match[1] ?? match[2] ?? match[3])];
      if (typeof value === "string" && codes.has(value)) lines.add(lineAt(text, match.index));
    }
  }
  return [...lines].sort((left, right) => left - right);
}

export function callSitesOutsideTry(stream: JsTokenStream, localName: string): CallSite[] {
  const spans = findTrySpans(stream.text);
  return findCallSites(stream.text, localName).filter((call) => !isIndexInSpans(spans, call.index));
}

function argumentReferencesResult(argument: string, localName: string, references: ResultReferences): boolean {
  const callPattern = new RegExp(`(?<![A-Za-z0-9_$.])${escapeRegex(localName)}\\s*\\(`, "g");
  for (const match of argument.matchAll(callPattern)) {
    if (!isInsideCallContext(argument, match.index)) return true;
  }
  for (const variable of references.variables) {
    const variablePattern = new RegExp(`(?<![A-Za-z0-9_$.])${escapeRegex(variable)}(?![A-Za-z0-9_$])`, "g");
    for (const match of argument.matchAll(variablePattern)) {
      let next = match.index + match[0].length;
      while (next < argument.length && (argument[next] === " " || argument[next] === "\t")) next += 1;
      if (argument[next] === ":") continue;
      if (isInsideCallContext(argument, match.index)) continue;
      return true;
    }
  }
  return false;
}

function jsonStringifySinks(stream: JsTokenStream, localName: string, references: ResultReferences): number[] {
  const text = stream.text;
  const lines = new Set<number>();
  for (const match of text.matchAll(/\bJSON\s*\.\s*stringify\s*\(/g)) {
    const open = match.index + match[0].lastIndexOf("(");
    const close = findMatching(text, open, "(", ")");
    if (close < 0) continue;
    const args = splitTopLevel(text.slice(open + 1, close), ",");
    if (args.length === 0) continue;
    if (args.length >= 2) {
      const replacer = args[1].trim();
      if (replacer.length > 0 && replacer !== "null" && replacer !== "undefined") continue;
    }
    if (argumentReferencesResult(args[0], localName, references)) lines.add(lineAt(text, match.index));
  }
  for (const match of text.matchAll(/\.\s*json\s*\(/g)) {
    const open = match.index + match[0].lastIndexOf("(");
    const close = findMatching(text, open, "(", ")");
    if (close < 0) continue;
    const args = splitTopLevel(text.slice(open + 1, close), ",");
    if (args.length === 0 || args[0].trim().length === 0) continue;
    if (argumentReferencesResult(args[0], localName, references)) lines.add(lineAt(text, match.index));
  }
  return [...lines].sort((left, right) => left - right);
}

export function findJsonSinkLines(stream: JsTokenStream, localName: string): number[] {
  const references = collectResultReferences(stream, localName);
  if (references.callSites.length === 0 && references.variables.size === 0) return [];
  return jsonStringifySinks(stream, localName, references);
}
