import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { safeDottedIdentifier } from "../js-identifiers.ts";
import { reconstructEditedText } from "../mobile-edit-evidence.ts";
import { isScopedStackPath } from "../stack-edit-evidence.ts";
import { collectSeenFiles, findSeenFile, resolveRelativePath, type SeenFile } from "../esm-import-evidence.ts";
import { findMatchingDelimiter, scanJsSource, skipSpaces } from "../js-source-scan.ts";
import {
  collectJsCalls,
  extractJsFunctions,
  maskedJsCode,
  nearestFunction,
  ownFunctionCode,
  type JsCallMatch,
  type JsFunctionRange,
} from "../js-control-flow.ts";

// Upstream ID: guard / retry-idempotency-guard (independent implementation).
// E43 and E44 share E43_PRIORITY; pipeline ties resolve by stable ruleId (E43 < E44).
export const E43_RULE_ID = "E43";
export const E43_UPSTREAM_ID = "retry-idempotency-guard";
export const E43_PRIORITY = 55;

const JS_TS_PATH = /\.(?:[cm]?[jt]sx?)$/i;
const IDEMPOTENCY_KEY =
  /\b(?:[A-Za-z0-9_$]*(?:idempot|dedup)[A-Za-z0-9_$]*|operationId|requestId|clientRequestId)\b/i;
const HTTP_WRITE_METHOD = /\bmethod\s*:\s*["'](?:POST|PUT|PATCH|DELETE)["']/i;

const WRITE_METHODS = new Set([
  "insert",
  "insertOne",
  "insertMany",
  "upsert",
  "updateOne",
  "updateMany",
  "replaceOne",
  "deleteOne",
  "deleteMany",
  "save",
  "create",
  "destroy",
  "publish",
  "emit",
  "send",
  "enqueue",
  "write",
  "writeFile",
  "writeFileSync",
  "appendFile",
  "appendFileSync",
  "createWriteStream",
  "mkdir",
  "mkdirSync",
  "rm",
  "rmSync",
  "unlink",
  "unlinkSync",
  "rename",
  "renameSync",
  "copyFile",
  "copyFileSync",
  "truncate",
  "truncateSync",
  "chmod",
  "chmodSync",
  "post",
  "put",
  "patch",
]);

const COLLECTION_MUTATORS = new Set(["push", "unshift", "splice", "set", "add", "delete", "clear"]);
const STANDALONE_SIDE_EFFECTS = new Set([
  "writeFile",
  "writeFileSync",
  "appendFile",
  "appendFileSync",
  "createWriteStream",
  "mkdir",
  "mkdirSync",
  "rm",
  "rmSync",
  "unlink",
  "unlinkSync",
  "rename",
  "renameSync",
  "copyFile",
  "copyFileSync",
  "truncate",
  "truncateSync",
  "chmod",
  "chmodSync",
  "exec",
  "execSync",
  "spawn",
  "spawnSync",
]);

const DEDUPE_GUARD_PATTERNS = [
  /\b(?:seen|processed|dedup\w*|delivered|completed|handled|visited|done|applied|claimed|idempotency\w*)\s*\.\s*has\s*\(/i,
  /\b(?:seen|processed|dedup\w*|delivered|completed|handled|visited|done|applied|claimed|idempotency\w*)\s*\[/i,
  /\b(?:dedupe|dedup|isDuplicate|alreadyProcessed|hasProcessed|isProcessed|claimIdempotency|tryClaim|checkIdempotency|wasProcessed)\s*\(/i,
];

interface RetryScope {
  start: number;
  end: number;
}

interface HelperResolution {
  range: JsFunctionRange;
  masked: string;
  raw: string;
  functions: JsFunctionRange[];
  sourceKey: string;
}

interface HelperEffect {
  keys: string[];
  target: string;
  guardBeforeFirst: boolean;
  idempotencyParamIndex: number;
}

interface EffectCount {
  target: string;
  count: number;
  firstLine: number;
}

function splitTopLevelArgs(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(") paren += 1;
    else if (char === ")") paren = Math.max(0, paren - 1);
    else if (char === "[") bracket += 1;
    else if (char === "]") bracket = Math.max(0, bracket - 1);
    else if (char === "{") brace += 1;
    else if (char === "}") brace = Math.max(0, brace - 1);
    else if (char === "," && paren === 0 && bracket === 0 && brace === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  if (parts.length === 1 && parts[0].trim() === "") return [];
  return parts;
}

function hasDedupeGuard(text: string): boolean {
  return DEDUPE_GUARD_PATTERNS.some((pattern) => pattern.test(text));
}

function idempotencyParamIndex(parameters: string): number {
  const parts = splitTopLevelArgs(parameters);
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index].trim();
    if (!part) continue;
    if (part.startsWith("{")) {
      if (IDEMPOTENCY_KEY.test(part)) return index;
      continue;
    }
    const match = /^(?:\.\.\.)?([A-Za-z_$][A-Za-z0-9_$]*)/.exec(part);
    if (match && IDEMPOTENCY_KEY.test(match[1])) return index;
  }
  return -1;
}

function isProvidedArg(arg: string | undefined): boolean {
  if (arg === undefined) return false;
  const trimmed = arg.trim();
  return trimmed.length > 0 && trimmed !== "undefined" && trimmed !== "null";
}

function collectFreshLocals(code: string, start: number, end: number): Set<string> {
  const locals = new Set<string>();
  const pattern =
    /\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=;\n]{1,120})?=\s*(?:new\s+(?:Set|Map|WeakSet|WeakMap|Array)\s*(?:<[^>]*>)?\s*\(|\[|\{|Object\.create\s*\(|Array\.from\s*\(|\d)/g;
  pattern.lastIndex = start;
  for (let match = pattern.exec(code); match && match.index < end; match = pattern.exec(code)) {
    if (match.index >= start) locals.add(match[1]);
  }
  return locals;
}

function directSideEffect(call: JsCallMatch, freshLocals: ReadonlySet<string>): string | null {
  if (call.parts.length > 1) {
    const method = call.parts[call.parts.length - 1];
    const root = call.parts[0];
    if (COLLECTION_MUTATORS.has(method)) {
      return freshLocals.has(root) ? null : call.chain;
    }
    if (WRITE_METHODS.has(method)) return call.chain;
    return null;
  }
  if (STANDALONE_SIDE_EFFECTS.has(call.chain)) return call.chain;
  if (call.chain === "fetch" && HTTP_WRITE_METHOD.test(call.argsRaw)) return call.chain;
  return null;
}

function extractRetryScopes(code: string): RetryScope[] {
  const scopes: RetryScope[] = [];
  const loopPattern = /\b(?:for|while)\s*\(/g;
  for (let match = loopPattern.exec(code); match; match = loopPattern.exec(code)) {
    const previous = match.index > 0 ? code[match.index - 1] : "";
    if (previous && /[\w$.]/.test(previous)) continue;
    const openParen = match.index + match[0].length - 1;
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    if (closeParen < 0) continue;
    const openBrace = skipSpaces(code, closeParen + 1);
    if (code[openBrace] !== "{") continue;
    const closeBrace = findMatchingDelimiter(code, openBrace, "{", "}");
    if (closeBrace < 0) continue;
    const condition = code.slice(openParen + 1, closeParen);
    const body = code.slice(openBrace, closeBrace + 1);
    if (!/\btry\b/.test(body) || !/\bcatch\b/.test(body)) continue;
    const retryWord = /\b(?:attempt|attempts|retry|retries|maxAttempts|maxRetries|tries|backoff)\b/i;
    if (!retryWord.test(condition) && !/\b(?:attempt|attempts|retry|retries|retryable)\b/i.test(body)) continue;
    scopes.push({ start: match.index, end: closeBrace + 1 });
  }

  const helperPattern =
    /\b(?:withRetry|retry|retryAsync|runWithRetry|executeWithRetry|retryOperation|retryWithBackoff|retryOnConflict)\s*\(/g;
  for (let match = helperPattern.exec(code); match; match = helperPattern.exec(code)) {
    const previous = match.index > 0 ? code[match.index - 1] : "";
    if (previous && /[\w$]/.test(previous)) continue;
    const prefix = code.slice(Math.max(0, match.index - 24), match.index);
    if (/\bfunction\s*$/.test(prefix)) continue;
    const openParen = match.index + match[0].length - 1;
    const closeParen = findMatchingDelimiter(code, openParen, "(", ")");
    if (closeParen < 0) continue;
    scopes.push({ start: match.index, end: closeParen + 1 });
  }
  return scopes;
}

function collectImportBindings(rawCode: string): Map<string, { importedName: string; specifier: string }> {
  const importCode = scanJsSource(rawCode).importCode;
  const bindings = new Map<string, { importedName: string; specifier: string }>();
  const named =
    /^[ \t]*import\s+(?:[A-Za-z_$][A-Za-z0-9_$]*\s*,\s*)?\{([^{};]{1,2048})\}\s*from\s*["']([^"'\s]+)["']/gm;
  for (let match = named.exec(importCode); match; match = named.exec(importCode)) {
    for (const item of match[1].split(",")) {
      const alias = /^([A-Za-z_$][A-Za-z0-9_$]*)(?:\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*))?$/.exec(item.trim());
      if (!alias) continue;
      bindings.set(alias[2] ?? alias[1], { importedName: alias[1], specifier: match[2] });
    }
  }
  const defaultImport = /^[ \t]*import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s*["']([^"'\s]+)["']/gm;
  for (let match = defaultImport.exec(importCode); match; match = defaultImport.exec(importCode)) {
    bindings.set(match[1], { importedName: "default", specifier: match[2] });
  }
  return bindings;
}

function isExportedFunction(code: string, fn: JsFunctionRange, defaultOnly: boolean): boolean {
  const head = code.slice(fn.declarationStart, fn.bodyStart);
  if (defaultOnly) return /\bexport\s+default\b/.test(head);
  if (/\bexport\b/.test(head)) return true;
  return new RegExp(`\\bexport\\s*\\{[^}]*\\b${fn.name}\\b[^}]*\\}`).test(code);
}

function resolveImportedHelper(
  name: string,
  imports: ReadonlyMap<string, { importedName: string; specifier: string }>,
  currentPath: string,
  seenFiles: readonly SeenFile[],
): HelperResolution | null {
  const binding = imports.get(name);
  if (!binding || !binding.specifier.startsWith(".")) return null;
  const targetPath = resolveRelativePath(currentPath, binding.specifier);
  if (!targetPath || targetPath === currentPath) return null;
  const seen = findSeenFile(seenFiles, targetPath);
  if (!seen || !seen.complete) return null;
  const masked = maskedJsCode(seen.text);
  const functions = extractJsFunctions(masked);
  const defaultOnly = binding.importedName === "default";
  const matches = functions.filter(
    (fn) => (defaultOnly || fn.name === binding.importedName) && isExportedFunction(masked, fn, defaultOnly),
  );
  if (matches.length !== 1) return null;
  return { range: matches[0], masked, raw: seen.text, functions, sourceKey: targetPath };
}

function inspectHelper(helper: HelperResolution): HelperEffect | null {
  const ownMasked = ownFunctionCode(helper.masked, helper.functions, helper.range);
  const ownRaw = ownFunctionCode(helper.raw, helper.functions, helper.range);
  const freshLocals = collectFreshLocals(ownMasked, helper.range.bodyStart, helper.range.bodyEnd);
  const calls = collectJsCalls(ownMasked, ownRaw).filter(
    (call) => call.start >= helper.range.bodyStart && call.end <= helper.range.bodyEnd,
  );
  const keys: string[] = [];
  let firstTarget = "";
  let firstIndex = -1;
  for (const call of calls) {
    const target = directSideEffect(call, freshLocals);
    if (!target) continue;
    keys.push(target);
    if (firstIndex < 0) {
      firstIndex = call.start;
      firstTarget = target;
    }
  }
  if (keys.length === 0) return null;
  return {
    keys: [...new Set(keys)].sort(),
    target: firstTarget,
    guardBeforeFirst: hasDedupeGuard(ownMasked.slice(helper.range.bodyStart, firstIndex)),
    idempotencyParamIndex: idempotencyParamIndex(helper.range.parameters),
  };
}

function guardBefore(code: string, owner: JsFunctionRange | null, index: number): boolean {
  if (!owner) return false;
  return hasDedupeGuard(code.slice(owner.bodyStart, index));
}

interface RetryCallEffect {
  target: string;
  key: string;
  protectedSite: boolean;
}

function resolveCallHelper(
  name: string,
  owner: JsFunctionRange | null,
  masked: string,
  raw: string,
  functions: JsFunctionRange[],
  imports: ReadonlyMap<string, { importedName: string; specifier: string }>,
  path: string,
  seenFiles: readonly SeenFile[],
): HelperResolution | null {
  const localMatches = functions.filter((fn) => fn.name === name);
  if (localMatches.length === 1 && localMatches[0] !== owner) {
    return { range: localMatches[0], masked, raw, functions, sourceKey: path };
  }
  if (localMatches.length === 0) return resolveImportedHelper(name, imports, path, seenFiles);
  return null;
}

function cachedHelperEffect(helper: HelperResolution, cache: Map<string, HelperEffect | null>): HelperEffect | null {
  const cacheKey = `${helper.sourceKey}:${helper.range.bodyStart}:${helper.range.bodyEnd}`;
  let effect = cache.get(cacheKey);
  if (effect === undefined) {
    effect = inspectHelper(helper);
    cache.set(cacheKey, effect);
  }
  return effect;
}

function resolveRetryCallEffect(
  call: JsCallMatch,
  owner: JsFunctionRange | null,
  masked: string,
  raw: string,
  functions: JsFunctionRange[],
  imports: ReadonlyMap<string, { importedName: string; specifier: string }>,
  path: string,
  seenFiles: readonly SeenFile[],
  helperCache: Map<string, HelperEffect | null>,
): RetryCallEffect | null {
  const freshLocals = owner
    ? collectFreshLocals(masked, owner.bodyStart, owner.bodyEnd)
    : collectFreshLocals(masked, 0, masked.length);
  const direct = directSideEffect(call, freshLocals);
  if (direct) {
    return {
      target: call.chain,
      key: `direct:${call.chain}`,
      protectedSite: IDEMPOTENCY_KEY.test(call.argsMasked) || guardBefore(masked, owner, call.start),
    };
  }
  if (call.parts.length !== 1) return null;
  const helper = resolveCallHelper(call.chain, owner, masked, raw, functions, imports, path, seenFiles);
  if (!helper) return null;
  const effect = cachedHelperEffect(helper, helperCache);
  if (!effect) return null;
  const args = splitTopLevelArgs(call.argsMasked);
  const paramPassed = effect.idempotencyParamIndex >= 0 && isProvidedArg(args[effect.idempotencyParamIndex]);
  return {
    target: call.chain,
    key: `helper:${call.chain}:${effect.keys.join(",")}`,
    protectedSite:
      IDEMPOTENCY_KEY.test(call.argsMasked) ||
      guardBefore(masked, owner, call.start) ||
      effect.guardBeforeFirst ||
      paramPassed,
  };
}

function collectRetryEffects(
  path: string,
  raw: string,
  seenFiles: readonly SeenFile[],
): Map<string, Map<string, EffectCount>> {
  const result = new Map<string, Map<string, EffectCount>>();
  const masked = maskedJsCode(raw);
  const scopes = extractRetryScopes(masked);
  if (scopes.length === 0) return result;
  const functions = extractJsFunctions(masked);
  const calls = collectJsCalls(masked, raw);
  const imports = collectImportBindings(raw);
  const processedCalls = new Set<number>();
  const helperCache = new Map<string, HelperEffect | null>();

  for (const scope of scopes) {
    for (const call of calls) {
      if (call.start < scope.start || call.start >= scope.end) continue;
      if (processedCalls.has(call.start)) continue;
      processedCalls.add(call.start);
      const owner = nearestFunction(functions, call.start) ?? nearestFunction(functions, scope.start);
      const effect = resolveRetryCallEffect(call, owner, masked, raw, functions, imports, path, seenFiles, helperCache);
      if (!effect || effect.protectedSite) continue;
      const ownerKey = owner?.name ?? "";
      const byKey = result.get(ownerKey) ?? new Map<string, EffectCount>();
      const existing = byKey.get(effect.key);
      if (existing) existing.count += 1;
      else byKey.set(effect.key, { target: effect.target, count: 1, firstLine: call.line });
      result.set(ownerKey, byKey);
    }
  }
  return result;
}

function buildHint(path: string, functionName: string, target: string): string | null {
  const safeTarget = safeDottedIdentifier(target);
  if (!safeTarget) return null;
  const safeFunction = safeDottedIdentifier(functionName);
  const tail = `的写入/副作用调用；重试可能重复执行，请核对幂等或去重。`;
  if (safeFunction) {
    const withFunction = `${SOURCE_LABEL} 本次编辑在 ${path} 的 ${safeFunction} 函数新增重试路径，含对 ${safeTarget} ${tail}`;
    if (isHintWithinLimit(withFunction)) return withFunction;
  }
  const plain = `${SOURCE_LABEL} 本次编辑在 ${path} 新增重试路径，含对 ${safeTarget} ${tail}`;
  return isHintWithinLimit(plain) ? plain : null;
}

export function evaluateRetryIdempotencyGuard(result: VerifiedTurn): Candidate | null {
  const evidence = reconstructEditedText(result);
  if (!evidence) return null;
  if (!JS_TS_PATH.test(evidence.path) || !isScopedStackPath(evidence.path)) return null;
  const seenFiles = collectSeenFiles(result);
  const before = collectRetryEffects(evidence.path, evidence.before, seenFiles);
  const after = collectRetryEffects(evidence.path, evidence.after, seenFiles);

  let selected: { functionName: string; target: string; count: number; line: number; key: string } | null = null;
  for (const [functionName, byKey] of after) {
    const previousByKey = before.get(functionName);
    for (const [key, effect] of byKey) {
      const previousCount = previousByKey?.get(key)?.count ?? 0;
      if (effect.count <= previousCount) continue;
      if (
        !selected ||
        effect.firstLine < selected.line ||
        (effect.firstLine === selected.line && key < selected.key)
      ) {
        selected = {
          functionName,
          target: effect.target,
          count: effect.count,
          line: effect.firstLine,
          key,
        };
      }
    }
  }
  if (!selected) return null;
  const hint = buildHint(evidence.path, selected.functionName, selected.target);
  if (!hint) return null;
  return {
    ruleId: E43_RULE_ID,
    upstreamId: E43_UPSTREAM_ID,
    priority: E43_PRIORITY,
    factKey: `${E43_RULE_ID}:${E43_UPSTREAM_ID}:${JSON.stringify([
      evidence.path,
      selected.functionName,
      selected.target,
      selected.count,
    ])}`,
    hint,
  };
}
