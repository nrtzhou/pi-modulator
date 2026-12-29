import type { VerifiedTurn } from "./types.ts";
import { collectReadEvidence } from "./visible-file-evidence.ts";
import { scanJsSegments } from "./js-source-scan.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { resolveRelativePath } from "./esm-import-evidence.ts";

// Shared, pure JS/TS module evidence for the T23 export-contract guards.
// Everything is derived from visible verified reads and the current edit;
// no module scans the filesystem or loads external code.

const MAX_CONSUMER_SOURCE_BYTES = 256 * 1024;
const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"] as const;
const NON_SOURCE_SEGMENTS = new Set([
  ".git",
  "node_modules",
  "vendor",
  "deps",
  "_build",
  "dist",
  "build",
  "target",
  ".next",
  ".expo",
  "test",
  "tests",
  "__tests__",
  "fixtures",
  "__fixtures__",
  "examples",
  "samples",
  "__mocks__",
  "mocks",
  "__specs__",
]);
const SOURCE_EXTENSION = /\.(?:[cm]?[jt]sx?)$/i;
const DECLARATION_TEST_BASENAME = /(?:\.d\.[cm]?[jt]sx?|\.(?:test|spec|stories)\.[^./]+|_(?:test|spec)\.[^./]+)$/i;
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;

const SENTINEL_OPEN = "\u0001";
const SENTINEL_CLOSE = "\u0002";

export interface JsTokenStream {
  text: string;
  strings: string[];
}

export interface ExportedFunctionSource {
  name: string;
  body: JsTokenStream;
  expressionBody: boolean;
}

export interface ClassDefinitionSource {
  name: string;
  exported: boolean;
  body: JsTokenStream;
  extendsError: boolean;
}

export interface ModuleBinding {
  path: string;
  localName: string;
}

function blankKeepNewlines(text: string): string {
  return text.replace(/[^\r\n]/g, " ");
}

export function maskJsStructure(source: string): string {
  let masked = "";
  for (const segment of scanJsSegments(source)) {
    masked += segment.kind === "code" ? segment.text : blankKeepNewlines(segment.text);
  }
  return masked;
}

function decodeStringLiteral(raw: string): string | null {
  if (raw.length < 2) return null;
  const quote = raw[0];
  if ((quote !== '"' && quote !== "'") || raw[raw.length - 1] !== quote) return null;
  let decoded = "";
  for (let index = 1; index < raw.length - 1; index += 1) {
    const char = raw[index];
    if (char !== "\\") {
      decoded += char;
      continue;
    }
    index += 1;
    const next = raw[index];
    if (next === undefined) return null;
    if (next === "n") decoded += "\n";
    else if (next === "r") decoded += "\r";
    else if (next === "t") decoded += "\t";
    else if (next === "b") decoded += "\b";
    else if (next === "f") decoded += "\f";
    else if (next === "v") decoded += "\v";
    else decoded += next;
  }
  return decoded;
}

export function buildTokenStream(source: string): JsTokenStream {
  const strings: string[] = [];
  let text = "";
  for (const segment of scanJsSegments(source)) {
    if (segment.kind === "code") {
      text += segment.text;
    } else if (segment.kind === "string") {
      const decoded = decodeStringLiteral(segment.text);
      if (decoded === null) {
        text += blankKeepNewlines(segment.text);
      } else {
        text += `${SENTINEL_OPEN}${strings.length}${SENTINEL_CLOSE}`;
        strings.push(decoded);
      }
    } else {
      text += blankKeepNewlines(segment.text);
    }
  }
  return { text, strings };
}

export function isSafeIdentifier(value: string): boolean {
  return IDENTIFIER.test(value);
}

export function isContractSourcePath(path: string): boolean {
  if (!normalizeSafeRelativePath(path)) return false;
  const segments = path.split("/");
  if (segments.length > 32) return false;
  if (segments.some((segment) => NON_SOURCE_SEGMENTS.has(segment))) return false;
  const base = segments[segments.length - 1] ?? "";
  if (!SOURCE_EXTENSION.test(base)) return false;
  return !DECLARATION_TEST_BASENAME.test(base);
}

export function lineAt(text: string, index: number): number {
  let line = 1;
  const limit = Math.min(index, text.length);
  for (let offset = 0; offset < limit; offset += 1) {
    if (text.charCodeAt(offset) === 10) line += 1;
  }
  return line;
}

export function findMatching(text: string, openIndex: number, open: string, close: string): number {
  if (text[openIndex] !== open) return -1;
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

export function extractExpressionSpan(text: string, start: number, stopAtComma = false): number {
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") {
      if (depth === 0) return index;
      depth -= 1;
    } else if (depth === 0 && (char === ";" || char === "\n" || (stopAtComma && char === ","))) {
      return index;
    }
  }
  return text.length;
}

function skipBlanks(text: string, start: number): number {
  let index = start;
  while (index < text.length && (text[index] === " " || text[index] === "\t" || text[index] === "\r" || text[index] === "\n")) {
    index += 1;
  }
  return index;
}

function parseFunctionBody(masked: string, source: string, closeParen: number): JsTokenStream | null {
  const header = /^\s*(?::[^{;]{0,300})?\s*\{/.exec(masked.slice(closeParen + 1));
  if (!header) return null;
  const openBrace = closeParen + 1 + header[0].lastIndexOf("{");
  const closeBrace = findMatching(masked, openBrace, "{", "}");
  if (closeBrace < 0) return null;
  return buildTokenStream(source.slice(openBrace + 1, closeBrace));
}

function parseDeclarationFunctions(source: string, masked: string): ExportedFunctionSource[] {
  const functions: ExportedFunctionSource[] = [];
  const pattern =
    /\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]{0,63})\s*(?:<[^>{]{0,200}>)?\s*\(/g;
  for (const match of masked.matchAll(pattern)) {
    const openParen = match.index + match[0].length - 1;
    const closeParen = findMatching(masked, openParen, "(", ")");
    if (closeParen < 0) continue;
    const body = parseFunctionBody(masked, source, closeParen);
    if (body) functions.push({ name: match[1], body, expressionBody: false });
  }
  return functions;
}

function parseArrowFunctions(source: string, masked: string): ExportedFunctionSource[] {
  const functions: ExportedFunctionSource[] = [];
  const pattern =
    /\bexport\s+const\s+([A-Za-z_$][A-Za-z0-9_$]{0,63})\s*(?::[^=;]{0,300})?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]{0,63})\s*(?::[^=;]{0,300})?=>/g;
  for (const match of masked.matchAll(pattern)) {
    const afterArrow = match.index + match[0].length;
    const start = skipBlanks(masked, afterArrow);
    if (start >= masked.length) continue;
    if (masked[start] === "{") {
      const closeBrace = findMatching(masked, start, "{", "}");
      if (closeBrace < 0) continue;
      functions.push({
        name: match[1],
        body: buildTokenStream(source.slice(start + 1, closeBrace)),
        expressionBody: false,
      });
      continue;
    }
    const end = extractExpressionSpan(masked, start);
    functions.push({
      name: match[1],
      body: buildTokenStream(source.slice(start, end)),
      expressionBody: true,
    });
  }
  return functions;
}

export function parseExportedFunctions(source: string): Map<string, ExportedFunctionSource> {
  const masked = maskJsStructure(source);
  const parsed = [...parseDeclarationFunctions(source, masked), ...parseArrowFunctions(source, masked)];
  const result = new Map<string, ExportedFunctionSource>();
  for (const fn of parsed) {
    if (!result.has(fn.name)) result.set(fn.name, fn);
  }
  return result;
}

export function parseClassDefinitions(source: string): ClassDefinitionSource[] {
  const masked = maskJsStructure(source);
  const classes: ClassDefinitionSource[] = [];
  const pattern =
    /\b(?:(export)\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]{0,63})(?:\s+extends\s+([A-Za-z_$][A-Za-z0-9_$.]{0,127}))?/g;
  for (const match of masked.matchAll(pattern)) {
    const openBrace = masked.indexOf("{", match.index + match[0].length);
    if (openBrace < 0) continue;
    const closeBrace = findMatching(masked, openBrace, "{", "}");
    if (closeBrace < 0) continue;
    const base = match[3] ?? "";
    const extendsError = /(?:^|\.)[A-Za-z_$]*Error$/.test(base);
    classes.push({
      name: match[2],
      exported: match[1] === "export",
      body: buildTokenStream(source.slice(openBrace + 1, closeBrace)),
      extendsError,
    });
  }
  return classes;
}

export function collectVisibleContractFiles(
  result: VerifiedTurn,
  targetPath: string,
  targetAfter: string,
): Map<string, string> {
  const grouped = new Map<string, Set<string>>();
  for (const read of collectReadEvidence(result)) {
    if (!isContractSourcePath(read.path)) continue;
    if (read.text.length === 0 || read.text.length > MAX_CONSUMER_SOURCE_BYTES) continue;
    const existing = grouped.get(read.path);
    if (existing) existing.add(read.text);
    else grouped.set(read.path, new Set([read.text]));
  }
  const visible = new Map<string, string>();
  for (const [path, texts] of grouped) {
    if (texts.size === 1) visible.set(path, [...texts][0]);
  }
  visible.set(targetPath, targetAfter);
  return visible;
}

function sourceCandidates(base: string): string[] {
  const extension = /\.(?:[cm]?[jt]sx?)$/i.exec(base);
  if (extension) {
    const lower = extension[0].toLowerCase();
    const alternatives: Record<string, string[]> = {
      ".js": [".ts", ".tsx"],
      ".jsx": [".tsx"],
      ".mjs": [".mts"],
      ".cjs": [".cts"],
    };
    const stem = base.slice(0, -extension[0].length);
    return [base, ...(alternatives[lower] ?? []).map((alt) => `${stem}${alt}`)];
  }
  const candidates: string[] = [];
  for (const ext of SOURCE_EXTENSIONS) candidates.push(`${base}${ext}`);
  for (const ext of SOURCE_EXTENSIONS) candidates.push(`${base}/index${ext}`);
  return candidates;
}

export function resolveVisibleRelativePath(
  fromPath: string,
  specifier: string,
  visiblePaths: ReadonlySet<string>,
): string | null {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null;
  const base = resolveRelativePath(fromPath, specifier);
  if (!base) return null;
  if (visiblePaths.has(base)) return base;
  const matches = [...new Set(sourceCandidates(base).filter((candidate) => visiblePaths.has(candidate)))];
  return matches.length === 1 ? matches[0] : null;
}

interface ModuleLinks {
  imports: Array<{ specifier: string; imported: string; local: string }>;
  namedReexports: Array<{ specifier: string; imported: string; exported: string }>;
  starReexports: string[];
}

function parseBindingSpecifiers(raw: string, skipTypes: boolean): Array<{ imported: string; local: string }> {
  const bindings: Array<{ imported: string; local: string }> = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (skipTypes || /^type\s/.test(trimmed)) continue;
    const match = /^([A-Za-z_$][A-Za-z0-9_$]{0,63})(?:\s+as\s+([A-Za-z_$][A-Za-z0-9_$]{0,63}))?$/.exec(trimmed);
    if (!match) continue;
    bindings.push({ imported: match[1], local: match[2] ?? match[1] });
  }
  return bindings;
}

function stringTokenValue(strings: string[], rawIndex: string | undefined): string | null {
  if (rawIndex === undefined) return null;
  const value = strings[Number(rawIndex)];
  return typeof value === "string" && value.length > 0 && value.length <= 300 ? value : null;
}

function parseModuleLinks(text: string): ModuleLinks {
  const stream = buildTokenStream(text);
  const links: ModuleLinks = { imports: [], namedReexports: [], starReexports: [] };
  const importPattern = /\bimport\s+(type\s+)?(?:[A-Za-z_$][A-Za-z0-9_$]*\s*,\s*)?\{([^{}]*)\}\s*from\s*\u0001(\d+)\u0002/g;
  for (const match of stream.text.matchAll(importPattern)) {
    const specifier = stringTokenValue(stream.strings, match[3]);
    if (!specifier) continue;
    for (const binding of parseBindingSpecifiers(match[2], match[1] !== undefined)) {
      links.imports.push({ specifier, imported: binding.imported, local: binding.local });
    }
  }
  const reexportPattern = /\bexport\s+(type\s+)?\{([^{}]*)\}\s*from\s*\u0001(\d+)\u0002/g;
  for (const match of stream.text.matchAll(reexportPattern)) {
    const specifier = stringTokenValue(stream.strings, match[3]);
    if (!specifier) continue;
    for (const binding of parseBindingSpecifiers(match[2], match[1] !== undefined)) {
      links.namedReexports.push({ specifier, imported: binding.imported, exported: binding.local });
    }
  }
  const starPattern = /\bexport\s*\*\s*from\s*\u0001(\d+)\u0002/g;
  for (const match of stream.text.matchAll(starPattern)) {
    const specifier = stringTokenValue(stream.strings, match[1]);
    if (specifier) links.starReexports.push(specifier);
  }
  return links;
}

function addProvider(providers: Map<string, Set<string>>, modulePath: string, name: string): boolean {
  let names = providers.get(modulePath);
  if (!names) {
    names = new Set();
    providers.set(modulePath, names);
  }
  if (names.has(name)) return false;
  names.add(name);
  return true;
}

function propagateProviders(
  links: Map<string, ModuleLinks>,
  targetPath: string,
  exportedName: string,
  visiblePaths: ReadonlySet<string>,
): Map<string, Set<string>> {
  const providers = new Map<string, Set<string>>([[targetPath, new Set([exportedName])]]);
  let changed = true;
  for (let pass = 0; changed && pass < 64; pass += 1) {
    changed = false;
    for (const [modulePath, moduleLinks] of links) {
      if (modulePath === targetPath) continue;
      for (const reexport of moduleLinks.namedReexports) {
        const resolved = resolveVisibleRelativePath(modulePath, reexport.specifier, visiblePaths);
        if (!resolved || !providers.get(resolved)?.has(reexport.imported)) continue;
        if (addProvider(providers, modulePath, reexport.exported)) changed = true;
      }
      for (const specifier of moduleLinks.starReexports) {
        const resolved = resolveVisibleRelativePath(modulePath, specifier, visiblePaths);
        const names = resolved ? providers.get(resolved) : undefined;
        if (!names) continue;
        for (const name of names) {
          if (addProvider(providers, modulePath, name)) changed = true;
        }
      }
    }
  }
  return providers;
}

export function collectConsumerBindings(
  targetPath: string,
  exportedName: string,
  visibleTexts: ReadonlyMap<string, string>,
): ModuleBinding[] {
  const visiblePaths = new Set(visibleTexts.keys());
  visiblePaths.add(targetPath);
  const links = new Map<string, ModuleLinks>();
  for (const [path, text] of visibleTexts) {
    if (path !== targetPath && !isContractSourcePath(path)) continue;
    links.set(path, parseModuleLinks(text));
  }
  const providers = propagateProviders(links, targetPath, exportedName, visiblePaths);
  const bindings = new Map<string, ModuleBinding>();
  for (const [modulePath, moduleLinks] of links) {
    if (modulePath === targetPath || !isContractSourcePath(modulePath)) continue;
    for (const importBinding of moduleLinks.imports) {
      const resolved = resolveVisibleRelativePath(modulePath, importBinding.specifier, visiblePaths);
      if (!resolved || !providers.get(resolved)?.has(importBinding.imported)) continue;
      bindings.set(`${modulePath}\u0000${importBinding.local}`, {
        path: modulePath,
        localName: importBinding.local,
      });
    }
  }
  return [...bindings.values()].sort((left, right) => left.path.localeCompare(right.path) || left.localName.localeCompare(right.localName));
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function splitTopLevel(text: string, delimiter: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth -= 1;
    else if (depth === 0 && char === delimiter) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

export function isInsideCallContext(text: string, index: number): boolean {
  const stack: boolean[] = [];
  for (let cursor = 0; cursor < index; cursor += 1) {
    const char = text[cursor];
    if (char === "(") {
      let previous = cursor - 1;
      while (previous >= 0 && (text[previous] === " " || text[previous] === "\t")) previous -= 1;
      const before = previous >= 0 ? text[previous] : "";
      stack.push(/[A-Za-z0-9_$)\]}]/.test(before));
    } else if (char === ")") {
      stack.pop();
    }
  }
  return stack.some(Boolean);
}
