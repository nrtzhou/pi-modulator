import { resolveRelativePath } from "./esm-import-evidence.ts";
import { escapeRegExp, findMatchingDelimiter, scanJsSource } from "./js-source-scan.ts";

// Parses visible JS/TS modules for E45 (hoare-shared-guard) shared default
// object exports, shallow factories and named relative imports. Only the
// verified session text is inspected; no filesystem access happens here.

export const MAX_SHARED_SOURCE_CHARS = 256 * 1024;
export interface SeenText {
  path: string;
  text: string;
}

export type SharedKind = "object" | "collection";

interface SharedConstant {
  name: string;
  exported: boolean;
  kind: SharedKind;
  nestedKeys: string[];
}

interface SharedExposure {
  symbol: string;
  kind: SharedKind;
  nestedKeys: string[];
  mode: "whole" | "partial";
  uncloned: string[];
  oneLevel: string[];
}

interface SharedModule {
  consts: Map<string, SharedConstant>;
  factories: Map<string, SharedExposure>;
}

interface LiteralEntry {
  key: string | null;
  value: string;
  spread: string | null;
}

export interface SharedImportBinding {
  localName: string;
  defPath: string;
  symbol: string;
  kind: SharedKind;
  nestedKeys: string[];
  factory: { mode: "whole" | "partial"; uncloned: string[]; oneLevel: string[] } | null;
}

type Taint =
  | { mode: "whole"; symbol: string; defPath: string; kind: SharedKind; nestedKeys: string[] }
  | {
      mode: "partial";
      symbol: string;
      defPath: string;
      kind: SharedKind;
      uncloned: string[];
      oneLevel: string[];
    }
  | { mode: "nested"; symbol: string; defPath: string; key: string };

export interface SharedMutationFinding {
  symbol: string;
  key: string | null;
}

function lineDepths(code: string): number[] {
  const depths: number[] = [];
  let depth = 0;
  for (const line of code.split("\n")) {
    depths.push(depth);
    for (const char of line) {
      if (char === "{") depth += 1;
      else if (char === "}") depth = Math.max(0, depth - 1);
    }
  }
  return depths;
}

function lineStarts(lines: string[]): number[] {
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return starts;
}

export function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "{" || char === "[" || char === "(") depth += 1;
    else if (char === "}" || char === "]" || char === ")") depth = Math.max(0, depth - 1);
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

export function parseEntries(code: string, openIndex: number, closeIndex: number): LiteralEntry[] {
  const entries: LiteralEntry[] = [];
  for (const part of splitTopLevel(code.slice(openIndex + 1, closeIndex), ",")) {
    const spreadMatch = /^\.\.\.\s*([A-Za-z_$][\w$]*)$/.exec(part);
    if (spreadMatch) {
      entries.push({ key: null, value: part, spread: spreadMatch[1] });
      continue;
    }
    if (part.startsWith("...")) {
      entries.push({ key: null, value: part, spread: null });
      continue;
    }
    const match = /^([A-Za-z_$][\w$]*)\s*(?::\s*([\s\S]+))?$/.exec(part);
    if (!match) continue;
    entries.push({ key: match[1], value: match[2] ?? match[1], spread: null });
  }
  return entries;
}

export function isDeepCloneExpression(value: string): boolean {
  return /\bstructuredClone\s*\(/.test(value) || /JSON\.parse\s*\(\s*JSON\.stringify\s*\(/.test(value);
}

function referencesShared(value: string, tokens: readonly string[]): boolean {
  return tokens.some((token) => new RegExp(`\\b${escapeRegExp(token)}\\b`).test(value));
}

function isFullCloneExpression(value: string): boolean {
  const trimmed = value.trim();
  if (isDeepCloneExpression(trimmed)) return true;
  return /^new\s+(?:Map|Set|WeakMap|WeakSet)\b/.test(trimmed);
}

function isFreshCloneExpression(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return true;
  if (/^Object\.assign\s*\(\s*\{\s*\}/.test(trimmed)) return true;
  if (/^Array\.from\s*\(/.test(trimmed)) return true;
  return /\.\s*(?:slice|map|filter|concat)\s*\(/.test(trimmed);
}

function isOneLevelClone(value: string, tokens: readonly string[]): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return referencesShared(trimmed, tokens) || trimmed.includes("...");
  }
  if (/^Object\.assign\s*\(\s*\{\s*\}/.test(trimmed)) {
    return referencesShared(trimmed, tokens) || trimmed.includes("...");
  }
  if (/^Array\.from\s*\(/.test(trimmed)) return referencesShared(trimmed, tokens);
  if (/\.\s*(?:slice|map|filter|concat)\s*\(/.test(trimmed)) return referencesShared(trimmed, tokens);
  return false;
}

function isNestedMutableValue(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith("Object.freeze(")) return false;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return true;
  return /^new\s+(?:Map|Set|WeakMap|WeakSet|Date|Array|Uint8Array|Buffer)\b/.test(trimmed);
}

function nestedKeysOfObject(code: string, openIndex: number, closeIndex: number): string[] {
  const keys: string[] = [];
  for (const entry of parseEntries(code, openIndex, closeIndex)) {
    if (entry.key && isNestedMutableValue(entry.value) && !keys.includes(entry.key)) keys.push(entry.key);
  }
  return keys;
}

function collectSharedConstants(
  code: string,
  lines: string[],
  depths: number[],
  starts: number[],
): Map<string, SharedConstant> {
  const consts = new Map<string, SharedConstant>();
  for (let index = 0; index < lines.length; index += 1) {
    if (depths[index] !== 0) continue;
    const match = /^\s*(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*/.exec(lines[index]);
    if (!match) continue;
    let cursor = starts[index] + match[0].length;
    while (cursor < code.length && /\s/.test(code[cursor])) cursor += 1;
    if (code.startsWith("new", cursor)) continue;
    if (code.startsWith("Object.freeze(", cursor)) {
      cursor += "Object.freeze(".length;
      while (cursor < code.length && /\s/.test(code[cursor])) cursor += 1;
    }
    const openChar = code[cursor];
    if (openChar !== "{" && openChar !== "[") continue;
    const closeChar = openChar === "{" ? "}" : "]";
    const closeIndex = findMatchingDelimiter(code, cursor, openChar, closeChar);
    if (closeIndex < 0) continue;
    let kind: SharedKind = "object";
    let nestedKeys: string[] = [];
    if (openChar === "{") {
      nestedKeys = nestedKeysOfObject(code, cursor, closeIndex);
    } else {
      kind = "collection";
      const firstObject = code.slice(cursor + 1, closeIndex).indexOf("{");
      if (firstObject >= 0) {
        const openIndex = cursor + 1 + firstObject;
        const objectEnd = findMatchingDelimiter(code, openIndex, "{", "}");
        if (objectEnd > openIndex) nestedKeys = nestedKeysOfObject(code, openIndex, objectEnd);
      }
    }
    consts.set(match[2], { name: match[2], exported: Boolean(match[1]), kind, nestedKeys });
  }
  return consts;
}

function collectSharedFactories(
  code: string,
  lines: string[],
  depths: number[],
  starts: number[],
  consts: Map<string, SharedConstant>,
): Map<string, SharedExposure> {
  const factories = new Map<string, SharedExposure>();
  for (let index = 0; index < lines.length; index += 1) {
    if (depths[index] !== 0) continue;
    const match = /^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(lines[index]);
    if (!match) continue;
    const openParen = starts[index] + match[0].lastIndexOf("(");
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    if (closeParen < 0) continue;
    const openBrace = code.indexOf("{", closeParen + 1);
    if (openBrace < 0 || openBrace - closeParen > 400) continue;
    const closeBrace = findMatchingDelimiter(code, openBrace, "{", "}");
    if (closeBrace < 0) continue;
    const exposure = parseFactoryExposure(code.slice(openBrace + 1, closeBrace), consts);
    if (exposure) factories.set(match[1], exposure);
  }
  return factories;
}

function parseSharedModule(text: string): SharedModule {
  if (text.length > MAX_SHARED_SOURCE_CHARS) return { consts: new Map(), factories: new Map() };
  const code = scanJsSource(text).code;
  const lines = code.split("\n");
  const depths = lineDepths(code);
  const starts = lineStarts(lines);
  const consts = collectSharedConstants(code, lines, depths, starts);
  const factories = collectSharedFactories(code, lines, depths, starts, consts);
  return { consts, factories };
}

function splitStatements(body: string): string[] {
  const statements: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === "{" || char === "[" || char === "(") depth += 1;
    else if (char === "}" || char === "]" || char === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && (char === ";" || char === "\n")) {
      const statement = body.slice(start, index).trim();
      if (statement.length > 0) statements.push(statement);
      start = index + 1;
    }
  }
  const tail = body.slice(start).trim();
  if (tail.length > 0) statements.push(tail);
  return statements;
}

export function cloneAdjustedKeys(
  sourceKeys: string[],
  entries: LiteralEntry[],
  tokens: readonly string[],
): { uncloned: string[]; oneLevel: string[] } {
  const uncloned = new Set(sourceKeys);
  const oneLevel = new Set<string>();
  for (const entry of entries) {
    if (!entry.key || !uncloned.has(entry.key)) continue;
    const value = entry.value;
    if (isFullCloneExpression(value)) {
      uncloned.delete(entry.key);
      oneLevel.delete(entry.key);
      continue;
    }
    if (isOneLevelClone(value, tokens)) {
      uncloned.delete(entry.key);
      oneLevel.add(entry.key);
      continue;
    }
    if (isFreshCloneExpression(value)) {
      uncloned.delete(entry.key);
      oneLevel.delete(entry.key);
    }
  }
  return { uncloned: [...uncloned], oneLevel: [...oneLevel] };
}

function factorySpreadExposure(
  expression: string,
  consts: Map<string, SharedConstant>,
  aliases: Map<string, SharedExposure>,
): SharedExposure | null {
  const close = findMatchingDelimiter(expression, 0, "{", "}");
  if (close < 0) return null;
  const entries = parseEntries(expression, 0, close);
  for (const entry of entries) {
    if (!entry.spread) continue;
    const constant = consts.get(entry.spread);
    const alias = aliases.get(entry.spread);
    const symbol = constant?.name ?? alias?.symbol;
    const kind = constant?.kind ?? alias?.kind;
    const nestedKeys = constant?.nestedKeys ?? alias?.nestedKeys ?? [];
    if (!symbol || !kind) continue;
    const sourceKeys = alias && alias.mode === "partial" ? [...alias.uncloned, ...alias.oneLevel] : nestedKeys;
    const { uncloned, oneLevel } = cloneAdjustedKeys(sourceKeys, entries, [entry.spread, symbol]);
    if (uncloned.length === 0 && oneLevel.length === 0) return null;
    return { symbol, kind, nestedKeys, mode: "partial", uncloned, oneLevel };
  }
  return null;
}

function factoryAssignExposure(
  expression: string,
  consts: Map<string, SharedConstant>,
  aliases: Map<string, SharedExposure>,
): SharedExposure | null {
  const assign = /^Object\.assign\s*\(\s*\{\s*\}\s*,\s*([A-Za-z_$][\w$]*)/.exec(expression);
  if (!assign) return null;
  const constant = consts.get(assign[1]);
  if (constant) {
    return {
      symbol: constant.name,
      kind: constant.kind,
      nestedKeys: constant.nestedKeys,
      mode: "partial",
      uncloned: [...constant.nestedKeys],
      oneLevel: [],
    };
  }
  return aliases.get(assign[1]) ?? null;
}

function evaluateFactoryExpression(
  rawExpression: string,
  consts: Map<string, SharedConstant>,
  aliases: Map<string, SharedExposure>,
): SharedExposure | null {
  const expression = rawExpression.trim().replace(/;\s*$/, "").trim();
  if (expression.length === 0 || isDeepCloneExpression(expression)) return null;
  if (/^[A-Za-z_$][\w$]*$/.test(expression)) {
    const constant = consts.get(expression);
    if (!constant) return aliases.get(expression) ?? null;
    return {
      symbol: constant.name,
      kind: constant.kind,
      nestedKeys: constant.nestedKeys,
      mode: "whole",
      uncloned: [],
      oneLevel: [],
    };
  }
  if (expression.startsWith("{")) return factorySpreadExposure(expression, consts, aliases);
  return factoryAssignExposure(expression, consts, aliases);
}

function parseFactoryExposure(body: string, consts: Map<string, SharedConstant>): SharedExposure | null {
  const aliases = new Map<string, SharedExposure>();
  for (const statement of splitStatements(body)) {
    const declaration = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/.exec(statement);
    if (declaration) {
      const exposure = evaluateFactoryExpression(declaration[2], consts, aliases);
      if (exposure) aliases.set(declaration[1], exposure);
      else aliases.delete(declaration[1]);
      continue;
    }
    const returned = /^return\s+([\s\S]+)$/.exec(statement);
    if (returned) {
      const exposure = evaluateFactoryExpression(returned[1], consts, aliases);
      if (exposure) return exposure;
    }
  }
  return null;
}

interface NamedImportSpecifier {
  imported: string;
  local: string;
}

function parseNamedImports(text: string): Array<{ moduleName: string; specifiers: NamedImportSpecifier[] }> {
  const imports: Array<{ moduleName: string; specifiers: NamedImportSpecifier[] }> = [];
  const importCode = scanJsSource(text).importCode;
  const pattern =
    /(?:^|\n)[ \t]*import\s+(type\s+)?(?:[A-Za-z_$][\w$]*\s*,\s*)?\{([^{};]{1,2048})\}\s*from\s*["']([^"'\s]+)["']/g;
  for (const match of importCode.matchAll(pattern)) {
    if (match[1]) continue;
    const specifiers: NamedImportSpecifier[] = [];
    for (const raw of match[2].split(",")) {
      const trimmed = raw.trim();
      if (trimmed.length === 0 || /^type\s+/.test(trimmed)) continue;
      const spec = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(trimmed);
      if (!spec) continue;
      specifiers.push({ imported: spec[1], local: spec[2] ?? spec[1] });
    }
    if (specifiers.length > 0) imports.push({ moduleName: match[3], specifiers });
  }
  return imports;
}

function moduleCandidates(base: string): string[] {
  const candidates: string[] = [base];
  const scriptExtension = /\.(?:js|jsx|mjs|cjs)$/i.exec(base);
  if (scriptExtension) {
    const stem = base.slice(0, -scriptExtension[0].length);
    for (const extension of [".ts", ".tsx", ".mts", ".cts"]) candidates.push(`${stem}${extension}`);
    return candidates;
  }
  if (!/\.[A-Za-z0-9]+$/.test(base)) {
    for (const extension of [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]) {
      candidates.push(`${base}${extension}`);
    }
    for (const extension of [".ts", ".tsx", ".js", ".mjs"]) candidates.push(`${base}/index${extension}`);
  }
  return candidates;
}

function resolveDefinitionPath(
  editedPath: string,
  moduleName: string,
  seenFiles: ReadonlyMap<string, SeenText>,
): string | null {
  const base = resolveRelativePath(editedPath, moduleName);
  if (!base) return null;
  for (const candidate of moduleCandidates(base)) {
    if (candidate === editedPath) continue;
    if (seenFiles.has(candidate)) return candidate;
  }
  return null;
}

function bindModuleImports(
  localName: string,
  definitionPath: string,
  mod: SharedModule,
  imported: string,
  bindings: SharedImportBinding[],
): void {
  const constant = mod.consts.get(imported);
  if (constant && constant.exported) {
    bindings.push({
      localName,
      defPath: definitionPath,
      symbol: constant.name,
      kind: constant.kind,
      nestedKeys: constant.nestedKeys,
      factory: null,
    });
    return;
  }
  const factory = mod.factories.get(imported);
  if (!factory) return;
  bindings.push({
    localName,
    defPath: definitionPath,
    symbol: factory.symbol,
    kind: factory.kind,
    nestedKeys: factory.nestedKeys,
    factory: { mode: factory.mode, uncloned: factory.uncloned, oneLevel: factory.oneLevel },
  });
}

export function resolveSharedImports(
  editedPath: string,
  text: string,
  seenFiles: ReadonlyMap<string, SeenText>,
): SharedImportBinding[] {
  const bindings: SharedImportBinding[] = [];
  const parsedModules = new Map<string, SharedModule>();
  for (const statement of parseNamedImports(text)) {
    const definitionPath = resolveDefinitionPath(editedPath, statement.moduleName, seenFiles);
    if (!definitionPath) continue;
    let mod = parsedModules.get(definitionPath);
    if (!mod) {
      const seen = seenFiles.get(definitionPath);
      if (!seen) continue;
      mod = parseSharedModule(seen.text);
      parsedModules.set(definitionPath, mod);
    }
    for (const specifier of statement.specifiers) {
      bindModuleImports(specifier.local, definitionPath, mod, specifier.imported, bindings);
    }
  }
  return bindings;
}
