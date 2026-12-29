import { escapeRegExp, findMatchingDelimiter, scanJsSource } from "./js-source-scan.ts";
import {
  MAX_SHARED_SOURCE_CHARS,
  cloneAdjustedKeys,
  isDeepCloneExpression,
  parseEntries,
  resolveSharedImports,
  splitTopLevel,
} from "./shared-default-module.ts";
import type { SeenText, SharedImportBinding, SharedKind } from "./shared-default-module.ts";

// Independent evidence scanner for E45 (hoare-shared-guard). It tracks aliases
// and shallow copies of shared default objects in the verified edit texts and
// reports newly introduced in-place nested mutations. No filesystem access or
// module loading happens here.

const MUTATING_METHODS =
  "push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|add|delete|clear";
const ASSIGN_OPERATOR =
  "(?:(?:\\*\\*|<<|>>|>>>|&&|\\|\\||\\?\\?|[+\\-*/%&|^])?=(?![=>])|\\+\\+|--)";
const ACCESS = "(?:\\s*\\.\\s*[A-Za-z_$][\\w$]*|\\s*\\[[^\\]\\n]{1,128}\\])";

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

function wholeTaint(symbol: string, defPath: string, kind: SharedKind, nestedKeys: string[]): Taint {
  return { mode: "whole", symbol, defPath, kind, nestedKeys };
}

function partialTaint(
  symbol: string,
  defPath: string,
  kind: SharedKind,
  uncloned: string[],
  oneLevel: string[],
): Taint | null {
  if (uncloned.length === 0 && oneLevel.length === 0) return null;
  return { mode: "partial", symbol, defPath, kind, uncloned, oneLevel };
}

function taintFromIdentifier(
  rhs: string,
  taints: Map<string, Taint>,
  factoryBindings: Map<string, SharedImportBinding>,
): Taint | null {
  if (/^[A-Za-z_$][\w$]*$/.test(rhs)) {
    const existing = taints.get(rhs);
    if (existing) return existing;
    return null;
  }
  const propertyAlias = /^([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)$/.exec(rhs);
  if (propertyAlias) {
    const source = taints.get(propertyAlias[1]);
    const key = propertyAlias[2];
    if (!source) return null;
    if (source.mode === "whole" && source.nestedKeys.includes(key)) {
      return { mode: "nested", symbol: source.symbol, defPath: source.defPath, key };
    }
    if (source.mode === "partial" && source.uncloned.includes(key)) {
      return { mode: "nested", symbol: source.symbol, defPath: source.defPath, key };
    }
    return null;
  }
  const conditional = /(?:\?\?|\|\||:)\s*([A-Za-z_$][\w$]*)\s*$/.exec(rhs);
  if (conditional) {
    const source = taints.get(conditional[1]);
    if (source?.mode === "whole") return source;
  }
  const factoryCall = /^([A-Za-z_$][\w$]*)\s*\(/.exec(rhs);
  if (factoryCall) {
    const binding = factoryBindings.get(factoryCall[1]);
    if (!binding?.factory) return null;
    if (binding.factory.mode === "whole") {
      return wholeTaint(binding.symbol, binding.defPath, binding.kind, binding.nestedKeys);
    }
    return partialTaint(
      binding.symbol,
      binding.defPath,
      binding.kind,
      binding.factory.uncloned,
      binding.factory.oneLevel,
    );
  }
  return null;
}

function taintFromShallowObject(
  rhs: string,
  taints: Map<string, Taint>,
): Taint | null {
  const close = findMatchingDelimiter(rhs, 0, "{", "}");
  if (close < 0) return null;
  const entries = parseEntries(rhs, 0, close);
  for (const entry of entries) {
    if (!entry.spread) continue;
    const source = taints.get(entry.spread);
    if (!source) continue;
    if (source.mode === "whole") {
      const adjusted = cloneAdjustedKeys(source.nestedKeys, entries, [entry.spread, source.symbol]);
      return partialTaint(source.symbol, source.defPath, source.kind, adjusted.uncloned, adjusted.oneLevel);
    }
    if (source.mode === "partial") {
      const adjusted = cloneAdjustedKeys([...source.uncloned, ...source.oneLevel], entries, [
        entry.spread,
        source.symbol,
      ]);
      return partialTaint(source.symbol, source.defPath, source.kind, adjusted.uncloned, adjusted.oneLevel);
    }
  }
  return null;
}

function exposureFromRhs(
  rawRhs: string,
  taints: Map<string, Taint>,
  factoryBindings: Map<string, SharedImportBinding>,
): Taint | null {
  const rhs = rawRhs.trim().replace(/;\s*$/, "").trim();
  if (rhs.length === 0 || isDeepCloneExpression(rhs)) return null;
  const direct = taintFromIdentifier(rhs, taints, factoryBindings);
  if (direct) return direct;
  if (rhs.startsWith("{")) return taintFromShallowObject(rhs, taints);
  const assign = /^Object\.assign\s*\(\s*\{\s*\}\s*,\s*([A-Za-z_$][\w$]*)/.exec(rhs);
  if (assign) {
    const source = taints.get(assign[1]);
    if (source?.mode === "whole") {
      return partialTaint(source.symbol, source.defPath, source.kind, [...source.nestedKeys], []);
    }
    if (source?.mode === "partial") {
      return partialTaint(source.symbol, source.defPath, source.kind, [...source.uncloned], [...source.oneLevel]);
    }
  }
  return null;
}

function clearParameters(segment: string, taints: Map<string, Taint>): void {
  for (const match of segment.matchAll(/\bfunction\s+[A-Za-z_$][\w$]*\s*\(([^)]*)\)/g)) {
    for (const parameter of match[1].split(",")) {
      const name = parameter.trim().split(/[\s=]/)[0];
      if (/^[A-Za-z_$][\w$]*$/.test(name)) taints.delete(name);
    }
  }
}

function applyDeclaration(
  segment: string,
  taints: Map<string, Taint>,
  factoryBindings: Map<string, SharedImportBinding>,
): void {
  const match = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/.exec(segment);
  if (!match) return;
  taints.delete(match[1]);
  const taint = exposureFromRhs(match[2], taints, factoryBindings);
  if (taint) taints.set(match[1], taint);
}

function splitTopLevelStatements(line: string): string[] {
  return splitTopLevel(line, ";");
}

function bracketBalance(text: string): number {
  let depth = 0;
  for (const char of text) {
    if (char === "{" || char === "[" || char === "(") depth += 1;
    else if (char === "}" || char === "]" || char === ")") depth = Math.max(0, depth - 1);
  }
  return depth;
}

function startOfDeclaration(rhs: string): boolean {
  const trimmed = rhs.trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

interface MutationPattern {
  pattern: RegExp;
  key: string | null;
}

function wholePatterns(boundary: string): MutationPattern[] {
  return [
    { pattern: new RegExp(`${boundary}${ACCESS}*\\s*\\.\\s*(?:${MUTATING_METHODS})\\s*\\(`, "g"), key: null },
    { pattern: new RegExp(`${boundary}${ACCESS}+\\s*${ASSIGN_OPERATOR}`, "g"), key: null },
    { pattern: new RegExp(`\\bdelete\\s+${boundary}(?:\\s*\\.|\\s*\\[)`, "g"), key: null },
    {
      pattern: new RegExp(`\\bObject\\.assign\\s*\\(\\s*${boundary}(?:\\s*\\.|\\s*\\[|\\s*,)`, "g"),
      key: null,
    },
  ];
}

function partialPatterns(boundary: string, taint: Extract<Taint, { mode: "partial" }>): MutationPattern[] {
  const patterns: MutationPattern[] = [];
  const deepKeys = [...new Set([...taint.uncloned, ...taint.oneLevel])];
  if (deepKeys.length > 0) {
    const keys = deepKeys.map(escapeRegExp).join("|");
    patterns.push(
      {
        pattern: new RegExp(
          `${boundary}\\s*\\.\\s*(?:${keys})${ACCESS}+\\s*\\.\\s*(?:${MUTATING_METHODS})\\s*\\(`,
          "g",
        ),
        key: deepKeys[0],
      },
      {
        pattern: new RegExp(`${boundary}\\s*\\.\\s*(?:${keys})${ACCESS}+\\s*${ASSIGN_OPERATOR}`, "g"),
        key: deepKeys[0],
      },
      {
        pattern: new RegExp(`\\bdelete\\s+${boundary}\\s*\\.\\s*(?:${keys})(?:\\s*\\.|\\s*\\[)`, "g"),
        key: deepKeys[0],
      },
      {
        pattern: new RegExp(
          `\\bObject\\.assign\\s*\\(\\s*${boundary}\\s*\\.\\s*(?:${keys})${ACCESS}?\\s*,`,
          "g",
        ),
        key: deepKeys[0],
      },
    );
  }
  if (taint.uncloned.length > 0) {
    const keys = taint.uncloned.map(escapeRegExp).join("|");
    patterns.push({
      pattern: new RegExp(`${boundary}\\s*\\.\\s*(?:${keys})\\s*\\.\\s*(?:${MUTATING_METHODS})\\s*\\(`, "g"),
      key: taint.uncloned[0],
    });
  }
  return patterns;
}

function nestedPatterns(boundary: string, key: string): MutationPattern[] {
  return [
    { pattern: new RegExp(`${boundary}${ACCESS}*\\s*\\.\\s*(?:${MUTATING_METHODS})\\s*\\(`, "g"), key },
    { pattern: new RegExp(`${boundary}${ACCESS}+\\s*${ASSIGN_OPERATOR}`, "g"), key },
    { pattern: new RegExp(`\\bdelete\\s+${boundary}(?:\\s*\\.|\\s*\\[)`, "g"), key },
    {
      pattern: new RegExp(`\\bObject\\.assign\\s*\\(\\s*${boundary}(?:\\s*\\.|\\s*\\[|\\s*,)`, "g"),
      key,
    },
  ];
}

function patternsForTaint(name: string, taint: Taint): MutationPattern[] {
  const boundary = `(?<![\\w$.])${escapeRegExp(name)}`;
  if (taint.mode === "whole") return wholePatterns(boundary);
  if (taint.mode === "partial") return partialPatterns(boundary, taint);
  return nestedPatterns(boundary, taint.key);
}

function mutationMatches(segment: string, taints: Map<string, Taint>): SharedMutationFinding[] {
  const findings: SharedMutationFinding[] = [];
  for (const [name, taint] of taints.entries()) {
    for (const item of patternsForTaint(name, taint)) {
      for (const _match of segment.matchAll(item.pattern)) {
        findings.push({ symbol: taint.symbol, key: item.key });
      }
    }
  }
  return findings;
}

export function collectSharedDefaultMutations(
  editedPath: string,
  text: string,
  seenFiles: ReadonlyMap<string, SeenText>,
): SharedMutationFinding[] {
  if (text.length > MAX_SHARED_SOURCE_CHARS) return [];
  const code = scanJsSource(text).code;
  const bindings = resolveSharedImports(editedPath, text, seenFiles);
  const taints = new Map<string, Taint>();
  const factoryBindings = new Map<string, SharedImportBinding>();
  for (const binding of bindings) {
    if (binding.factory) {
      factoryBindings.set(binding.localName, binding);
    } else {
      taints.set(
        binding.localName,
        wholeTaint(binding.symbol, binding.defPath, binding.kind, binding.nestedKeys),
      );
    }
  }
  if (taints.size === 0 && factoryBindings.size === 0) return [];
  const findings: SharedMutationFinding[] = [];
  const lines = code.split("\n");
  let pending = "";
  for (const rawLine of lines) {
    if (pending.length > 0) {
      pending = `${pending}\n${rawLine}`;
      if (bracketBalance(pending) > 0) continue;
      applyDeclaration(pending, taints, factoryBindings);
      pending = "";
      continue;
    }
    for (const segment of splitTopLevelStatements(rawLine)) {
      clearParameters(segment, taints);
      const declaration = /^\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*([\s\S]+)$/.exec(segment);
      if (declaration && startOfDeclaration(declaration[1]) && bracketBalance(segment) > 0) {
        pending = segment;
        break;
      }
      if (declaration) {
        applyDeclaration(segment, taints, factoryBindings);
        continue;
      }
      if (/^\s*import\b/.test(segment)) continue;
      findings.push(...mutationMatches(segment, taints));
    }
  }
  if (pending.length > 0) applyDeclaration(pending, taints, factoryBindings);
  return findings;
}
