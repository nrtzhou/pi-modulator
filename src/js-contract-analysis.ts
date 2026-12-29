import { containsSensitiveText } from "./sensitive.ts";
import {
  escapeRegex,
  extractExpressionSpan,
  findMatching,
  isInsideCallContext,
  isIdentifierShape,
  parseClassDefinitions,
  splitTopLevel,
  type JsTokenStream,
} from "./js-module-evidence.ts";

// Producer-side JS/TS contract analysis for the T23 guards: return shapes,
// thrown discriminants and JSON wire values are inferred only from tokenized
// visible source text. No filesystem or runtime execution is involved.

export interface ObjectShapeAnalysis {
  known: boolean;
  keys: Set<string>;
}

export interface FunctionFailureProfile {
  thrownClasses: Set<string>;
  thrownCodes: Set<string>;
  returnsNullable: boolean;
}

export interface ClassInfo {
  hasToJSON: boolean;
  extendsError: boolean;
}

export interface ObjectLiteralShape {
  objectLiteral: boolean;
  dynamic: boolean;
  keys: Set<string>;
}

export interface BindingPattern {
  keys: string[];
  locals: string[];
}

const BUILTIN_CONSTRUCTORS = new Set([
  "Set",
  "Map",
  "Date",
  "RegExp",
  "Uint8Array",
  "Array",
  "Object",
  "Number",
  "String",
  "Boolean",
  "Promise",
  "URL",
  "WeakSet",
  "WeakMap",
  "ArrayBuffer",
  "DataView",
  "Buffer",
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "URIError",
]);

export function isSafeErrorCode(value: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_.:-]{0,47}$/.test(value) && !containsSensitiveText(value);
}

function unwrapOuterParens(value: string): string {
  let text = value.trim();
  while (text.startsWith("(") && findMatching(text, 0, "(", ")") === text.length - 1) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function isNullishLiteral(expression: string): boolean {
  return /^(?:null|undefined|false)$/.test(unwrapOuterParens(expression));
}

function findTopLevelChar(text: string, targets: string, start = 0): number {
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth -= 1;
    else if (depth === 0 && targets.includes(char)) return index;
  }
  return -1;
}

function decodeSentinel(value: string, strings: readonly string[]): string | undefined {
  const match = /^\u0001(\d+)\u0002$/.exec(value.trim());
  if (!match) return undefined;
  const decoded = strings[Number(match[1])];
  return typeof decoded === "string" ? decoded : undefined;
}

function decodeKey(raw: string, strings: readonly string[]): string | null | undefined {
  const value = raw.trim().replace(/^(?:async\s+)?(?:get\s+|set\s+)?\*?\s*/, "");
  const sentinel = decodeSentinel(value, strings);
  if (sentinel !== undefined) return isIdentifierShape(sentinel) ? sentinel : undefined;
  if (/^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(value)) return value;
  return undefined;
}

function objectPropertyKey(segment: string, strings: readonly string[]): string | null | undefined {
  if (segment.startsWith("[")) return null;
  const colon = findTopLevelChar(segment, ":");
  if (colon >= 0) return decodeKey(segment.slice(0, colon), strings);
  const paren = findTopLevelChar(segment, "(");
  if (paren >= 0) {
    const before = segment.slice(0, paren).trim();
    const match = /^(?:async\s+)?(?:get\s+|set\s+)?\*?\s*([A-Za-z_$][A-Za-z0-9_$]{0,63})$/.exec(before);
    return match ? match[1] : null;
  }
  if (findTopLevelChar(segment, "=") >= 0) return null;
  return decodeKey(segment, strings);
}

export function parseObjectLiteralShape(expression: string, strings: readonly string[]): ObjectLiteralShape {
  const text = unwrapOuterParens(expression);
  if (!text.startsWith("{") || findMatching(text, 0, "{", "}") !== text.length - 1) {
    return { objectLiteral: false, dynamic: false, keys: new Set() };
  }
  const keys = new Set<string>();
  let dynamic = false;
  for (const raw of splitTopLevel(text.slice(1, -1), ",")) {
    const segment = raw.trim();
    if (!segment) continue;
    if (segment.startsWith("...")) {
      dynamic = true;
      continue;
    }
    const key = objectPropertyKey(segment, strings);
    if (key === null) dynamic = true;
    else if (key !== undefined) keys.add(key);
  }
  return { objectLiteral: true, dynamic, keys };
}

function collectNestedBlockRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const match of text.matchAll(/=>\s*\{/g)) {
    const open = match.index + match[0].lastIndexOf("{");
    const close = findMatching(text, open, "{", "}");
    if (close > open) ranges.push([match.index, close]);
  }
  for (const match of text.matchAll(/\bfunction\b/g)) {
    const openParen = text.indexOf("(", match.index + match[0].length);
    if (openParen < 0) continue;
    const closeParen = findMatching(text, openParen, "(", ")");
    if (closeParen < 0) continue;
    const openBrace = text.indexOf("{", closeParen + 1);
    if (openBrace < 0) continue;
    const closeBrace = findMatching(text, openBrace, "{", "}");
    if (closeBrace > openBrace) ranges.push([match.index, closeBrace]);
  }
  for (const match of text.matchAll(/\bclass\b/g)) {
    const openBrace = text.indexOf("{", match.index + match[0].length);
    if (openBrace < 0) continue;
    const closeBrace = findMatching(text, openBrace, "{", "}");
    if (closeBrace > openBrace) ranges.push([match.index, closeBrace]);
  }
  return ranges;
}

function insideRanges(ranges: ReadonlyArray<[number, number]>, index: number): boolean {
  return ranges.some(([start, end]) => index >= start && index <= end);
}

function collectKeywordExpressions(stream: JsTokenStream, keyword: string): string[] {
  const text = stream.text;
  const ranges = collectNestedBlockRanges(text);
  const expressions: string[] = [];
  const pattern = new RegExp(`\\b${keyword}\\b`, "g");
  for (const match of text.matchAll(pattern)) {
    const index = match.index;
    if (insideRanges(ranges, index)) continue;
    if (index > 0 && text[index - 1] === ".") continue;
    const start = index + keyword.length;
    if (keyword === "return" && /^[ \t]*(?:\r?\n|$)/.test(text.slice(start))) continue;
    if (keyword === "return" && /^[ \t]*:/.test(text.slice(start))) continue;
    let cursor = start;
    while (cursor < text.length && (text[cursor] === " " || text[cursor] === "\t" || text[cursor] === "\r" || text[cursor] === "\n")) {
      cursor += 1;
    }
    if (cursor >= text.length) continue;
    const first = text[cursor];
    if (keyword === "return" && (first === ";" || first === "}" || first === "\n" || first === "\r")) continue;
    if (first === ";") continue;
    const end = extractExpressionSpan(text, cursor);
    const expression = text.slice(cursor, end).trim();
    if (expression) expressions.push(expression);
  }
  return expressions;
}

export function collectReturnExpressions(stream: JsTokenStream, expressionBody: boolean): string[] {
  if (expressionBody) {
    const expression = stream.text.trim();
    return expression.length > 0 ? [expression] : [];
  }
  return collectKeywordExpressions(stream, "return");
}

export function collectThrowExpressions(stream: JsTokenStream): string[] {
  return collectKeywordExpressions(stream, "throw");
}

export function analyzeReturnShape(stream: JsTokenStream, expressionBody: boolean): ObjectShapeAnalysis {
  const expressions = collectReturnExpressions(stream, expressionBody);
  if (expressions.length === 0) return { known: false, keys: new Set() };
  const keys = new Set<string>();
  let hasObject = false;
  for (const raw of expressions) {
    const expression = unwrapOuterParens(raw);
    if (isNullishLiteral(expression)) continue;
    const shape = parseObjectLiteralShape(expression, stream.strings);
    if (!shape.objectLiteral || shape.dynamic) return { known: false, keys: new Set() };
    hasObject = true;
    for (const key of shape.keys) keys.add(key);
  }
  return { known: hasObject, keys };
}

function decodeInlineCodeErrors(expression: string, strings: readonly string[]): string[] {
  const codes: string[] = [];
  for (const match of expression.matchAll(/\bcode\s*[:=]\s*\u0001(\d+)\u0002/g)) {
    const value = strings[Number(match[1])];
    if (typeof value === "string" && isSafeErrorCode(value) && !codes.includes(value)) codes.push(value);
  }
  return codes;
}

export function analyzeClassCodes(stream: JsTokenStream): Set<string> {
  const codes = new Set<string>();
  for (const match of stream.text.matchAll(/\bcode\s*=\s*\u0001(\d+)\u0002/g)) {
    const value = stream.strings[Number(match[1])];
    if (typeof value === "string" && isSafeErrorCode(value)) codes.add(value);
  }
  return codes;
}

export function collectClassCodes(texts: readonly string[]): Map<string, Set<string>> {
  const codesByClass = new Map<string, Set<string>>();
  for (const text of texts) {
    for (const cls of parseClassDefinitions(text)) {
      const codes = analyzeClassCodes(cls.body);
      if (codes.size === 0) continue;
      let existing = codesByClass.get(cls.name);
      if (!existing) {
        existing = new Set();
        codesByClass.set(cls.name, existing);
      }
      for (const code of codes) existing.add(code);
    }
  }
  return codesByClass;
}

export function collectClassInfo(texts: readonly string[]): Map<string, ClassInfo> {
  const info = new Map<string, ClassInfo>();
  for (const text of texts) {
    for (const cls of parseClassDefinitions(text)) {
      const hasToJSON = /\btoJSON\s*\(/.test(cls.body.text);
      const extendsError = cls.extendsError || /Error$/.test(cls.name);
      const existing = info.get(cls.name);
      if (existing) {
        existing.hasToJSON = existing.hasToJSON || hasToJSON;
        existing.extendsError = existing.extendsError || extendsError;
      } else {
        info.set(cls.name, { hasToJSON, extendsError });
      }
    }
  }
  return info;
}

export function analyzeFunctionFailure(
  stream: JsTokenStream,
  expressionBody: boolean,
  classCodes: ReadonlyMap<string, Set<string>>,
): FunctionFailureProfile {
  const returnsNullable = collectReturnExpressions(stream, expressionBody).some(isNullishLiteral);
  const thrownClasses = new Set<string>();
  const thrownCodes = new Set<string>();
  for (const expression of collectThrowExpressions(stream)) {
    for (const match of expression.matchAll(/\bnew\s+(?:[A-Za-z_$][A-Za-z0-9_$]*\s*\.\s*)*([A-Za-z_$][A-Za-z0-9_$]{0,63})\b/g)) {
      const className = match[1];
      thrownClasses.add(className);
      for (const code of classCodes.get(className) ?? []) thrownCodes.add(code);
    }
    for (const code of decodeInlineCodeErrors(expression, stream.strings)) thrownCodes.add(code);
  }
  return { thrownClasses, thrownCodes, returnsNullable };
}

function stripIncompatibleConversions(expression: string): string {
  return expression
    .replace(/\.\.\.\s*new\s+(?:Set|Map|Date|RegExp|Uint8Array|[A-Z][A-Za-z0-9_$]*)\s*\(/g, "...")
    .replace(/\bArray\s*\.\s*from\s*\(\s*new\s+(?:Set|Map)\s*\(/g, "Array.from(");
}

function aliasValueUsed(expression: string, name: string): boolean {
  const pattern = new RegExp(`(?<![A-Za-z0-9_$.])${escapeRegex(name)}(?![A-Za-z0-9_$])`, "g");
  for (const match of expression.matchAll(pattern)) {
    let next = match.index + match[0].length;
    while (next < expression.length && (expression[next] === " " || expression[next] === "\t")) next += 1;
    if (expression[next] === ":") continue;
    const before = expression.slice(0, match.index);
    if (/\.\.\.\s*$/.test(before)) continue;
    if (/\bArray\s*\.\s*from\s*\(\s*$/.test(before)) continue;
    return true;
  }
  return false;
}

function addDirectType(expression: string, pattern: RegExp, type: string, types: Set<string>): void {
  for (const match of expression.matchAll(pattern)) {
    if (isInsideCallContext(expression, match.index)) continue;
    types.add(type);
    return;
  }
}

function typesInExpression(rawExpression: string, classInfo: ReadonlyMap<string, ClassInfo>): Set<string> {
  const expression = stripIncompatibleConversions(rawExpression);
  const types = new Set<string>();
  addDirectType(expression, /\bnew\s+Set\s*\(/g, "Set", types);
  addDirectType(expression, /\bnew\s+Map\s*\(/g, "Map", types);
  addDirectType(expression, /\bBigInt\s*\(/g, "BigInt", types);
  addDirectType(expression, /\b\d+n\b/g, "BigInt", types);
  addDirectType(expression, /\bnew\s+Date\s*\(/g, "Date", types);
  addDirectType(expression, /\bnew\s+RegExp\s*\(/g, "RegExp", types);
  addDirectType(expression, /\bnew\s+Uint8Array\s*\(/g, "Uint8Array", types);
  addDirectType(expression, /\bUint8Array\s*\.\s*from\s*\(/g, "Uint8Array", types);
  for (const match of expression.matchAll(/\bnew\s+([A-Z][A-Za-z0-9_$]{0,63})\s*\(/g)) {
    const name = match[1];
    if (BUILTIN_CONSTRUCTORS.has(name) || /Error$/.test(name)) continue;
    if (isInsideCallContext(expression, match.index)) continue;
    const info = classInfo.get(name);
    if (info && !info.hasToJSON && !info.extendsError) types.add(name);
  }
  return types;
}

export function analyzeWireTypes(
  stream: JsTokenStream,
  expressionBody: boolean,
  classInfo: ReadonlyMap<string, ClassInfo>,
): Set<string> {
  const declarations: Array<{ name: string; init: string }> = [];
  for (const match of stream.text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]{0,63})\s*=/g)) {
    let cursor = match.index + match[0].length;
    while (cursor < stream.text.length && (stream.text[cursor] === " " || stream.text[cursor] === "\t")) cursor += 1;
    if (cursor >= stream.text.length) continue;
    const end = extractExpressionSpan(stream.text, cursor, true);
    declarations.push({ name: match[1], init: stream.text.slice(cursor, end) });
  }
  const aliases = new Map<string, Set<string>>();
  for (let pass = 0; pass < 3; pass += 1) {
    for (const declaration of declarations) {
      const types = typesInExpression(declaration.init, classInfo);
      for (const [name, aliasTypes] of aliases) {
        if (name !== declaration.name && aliasValueUsed(declaration.init, name)) {
          for (const type of aliasTypes) types.add(type);
        }
      }
      if (types.size === 0) continue;
      const existing = aliases.get(declaration.name) ?? new Set<string>();
      for (const type of types) existing.add(type);
      aliases.set(declaration.name, existing);
    }
  }
  const result = new Set<string>();
  for (const expression of collectReturnExpressions(stream, expressionBody)) {
    for (const type of typesInExpression(expression, classInfo)) result.add(type);
    for (const [name, types] of aliases) {
      if (aliasValueUsed(expression, name)) for (const type of types) result.add(type);
    }
  }
  return result;
}

export function parseBindingPattern(pattern: string, strings: readonly string[]): BindingPattern {
  const keys: string[] = [];
  const locals: string[] = [];
  for (const raw of splitTopLevel(pattern, ",")) {
    const segment = raw.trim();
    if (!segment || segment.startsWith("...") || segment.startsWith("[")) continue;
    const colon = findTopLevelChar(segment, ":");
    const equals = findTopLevelChar(segment, "=", colon >= 0 ? colon + 1 : 0);
    if (colon >= 0) {
      const key = decodeKey(segment.slice(0, colon), strings);
      if (typeof key === "string") keys.push(key);
      const localRaw = segment.slice(colon + 1, equals >= 0 ? equals : segment.length).trim();
      if (isIdentifierShape(localRaw)) locals.push(localRaw);
      continue;
    }
    const keyRaw = segment.slice(0, equals >= 0 ? equals : segment.length).trim();
    const key = decodeKey(keyRaw, strings);
    if (typeof key === "string") keys.push(key);
    if (isIdentifierShape(keyRaw)) locals.push(keyRaw);
  }
  return { keys, locals };
}
