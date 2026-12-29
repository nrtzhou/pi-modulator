import type { VerifiedTurn } from "./types.ts";
import { isPlainObject } from "./json.ts";
import { collectValidReadHistory, stripReadContinuationNote } from "./history-projection.ts";
import { normalizeSafeRelativePath } from "./path-safety.ts";
import { containsSensitiveText } from "./sensitive.ts";
import { bashDiagnosticEvidence } from "./diagnostic-evidence.ts";
import { isStackExecutable } from "./stack-command.ts";

const MODULE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs"];

export interface SeenFile {
  path: string;
  text: string;
  complete: boolean;
}

export interface NodeEsmProjectConfig {
  bundler: boolean;
  nodeEsm: boolean;
}

export interface EsmExtensionMismatch {
  importerPath: string;
  specifier: string;
  targetPath: string;
  missingExtension: boolean;
}

export function collectSeenFiles(result: VerifiedTurn): SeenFile[] {
  const byPath = new Map<string, SeenFile>();
  for (const read of collectValidReadHistory(result)) {
    const complete = read.offset === 1 && stripReadContinuationNote(read.text) === read.text;
    byPath.set(read.path, { path: read.path, text: read.text, complete });
  }
  return [...byPath.values()];
}

export function findSeenFile(files: readonly SeenFile[], path: string): SeenFile | undefined {
  return files.find((file) => file.path === path);
}

export function dirnamePosix(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

export function basenamePosix(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? path : path.slice(index + 1);
}

export function joinPosix(base: string, child: string): string {
  return base.length === 0 ? child : `${base}/${child}`;
}

export function normalizeSegments(path: string): string | null {
  const parts: string[] = [];
  for (const segment of path.split("/")) {
    if (segment.length === 0 || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.length > 0 ? parts.join("/") : null;
}

export function resolveRelativePath(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null;
  const raw = joinPosix(dirnamePosix(fromFile), specifier);
  const normalized = normalizeSegments(raw);
  return normalized === null ? null : normalizeSafeRelativePath(normalized);
}

export function relativeSpecifier(fromFile: string, targetPath: string): string | null {
  const from = dirnamePosix(fromFile);
  const fromParts = from.length === 0 ? [] : from.split("/");
  const targetParts = targetPath.split("/");
  let common = 0;
  while (common < fromParts.length && common < targetParts.length && fromParts[common] === targetParts[common]) {
    common += 1;
  }
  const up = Array(fromParts.length - common).fill("..");
  const rest = targetParts.slice(common);
  const parts = [...up, ...rest];
  if (parts.length === 0) return null;
  const joined = parts.join("/");
  return joined.startsWith("..") ? joined : `./${joined}`;
}

function toSafeRelativeFromCwd(cwd: string | undefined, rawPath: string): string | null {
  let path = rawPath.trim();
  if (path.length === 0) return null;
  if (path.startsWith("file://")) {
    path = path.slice("file://".length);
    if (!path.startsWith("/")) return null;
    try {
      path = decodeURIComponent(path);
    } catch {
      return null;
    }
  }
  if (path.startsWith("/")) {
    if (typeof cwd !== "string" || !cwd.startsWith("/")) return null;
    const base = cwd.length > 1 && cwd.endsWith("/") ? cwd.slice(0, -1) : cwd;
    if (!path.startsWith(`${base}/`)) return null;
    path = path.slice(base.length + 1);
  }
  return normalizeSafeRelativePath(path);
}

export function moduleExtension(path: string): string {
  const lower = path.toLowerCase();
  for (const extension of MODULE_EXTENSIONS) {
    if (lower.endsWith(extension)) return extension;
  }
  return "";
}

export function stripModuleExtension(path: string): string {
  const extension = moduleExtension(path);
  return extension.length === 0 ? path : path.slice(0, path.length - extension.length);
}

function stripJsonComments(text: string): string {
  let result = "";
  let quote: '"' | null = null;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (quote !== null) {
      result += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"') {
      quote = char;
      result += char;
      continue;
    }
    if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index += 1;
      result += "\n";
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) {
        result += text[index] === "\n" ? "\n" : " ";
        index += 1;
      }
      index += 1;
      continue;
    }
    result += char;
  }
  return result;
}

function stripJsonTrailingCommas(text: string): string {
  let result = "";
  let quote: '"' | null = null;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== null) {
      result += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"') {
      quote = char;
      result += char;
      continue;
    }
    if (char === ",") {
      let lookahead = index + 1;
      while (lookahead < text.length && /\s/.test(text[lookahead])) lookahead += 1;
      if (text[lookahead] === "}" || text[lookahead] === "]") continue;
    }
    result += char;
  }
  return result;
}

export function parseJsonConfig(text: string): unknown | null {
  try {
    const cleaned = stripJsonTrailingCommas(stripJsonComments(text.replace(/^\uFEFF/, "")));
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

export function nearestSeenFile(files: readonly SeenFile[], importerPath: string, basename: string): SeenFile | undefined {
  let dir = dirnamePosix(importerPath);
  for (;;) {
    const candidate = findSeenFile(files, joinPosix(dir, basename));
    if (candidate) return candidate;
    if (dir.length === 0) return undefined;
    dir = dirnamePosix(dir);
  }
}

interface TsSettings {
  module?: string;
  moduleResolution?: string;
}

function readTsSettings(files: readonly SeenFile[], file: SeenFile, depth = 0): TsSettings {
  const parsed = parseJsonConfig(file.text);
  if (!isPlainObject(parsed)) return {};
  const own: TsSettings = {};
  const options = isPlainObject(parsed.compilerOptions) ? parsed.compilerOptions : null;
  if (options && typeof options.module === "string") own.module = options.module.trim().toLowerCase();
  if (options && typeof options.moduleResolution === "string") own.moduleResolution = options.moduleResolution.trim().toLowerCase();
  if (depth >= 4 || typeof parsed.extends !== "string" || parsed.extends.length === 0) return own;
  const parentPath = resolveRelativePath(file.path, parsed.extends);
  const parent = parentPath ? findSeenFile(files, parentPath) : undefined;
  if (!parent || !parent.complete) return own;
  const inherited = readTsSettings(files, parent, depth + 1);
  return {
    ...inherited,
    ...(own.module !== undefined ? { module: own.module } : {}),
    ...(own.moduleResolution !== undefined ? { moduleResolution: own.moduleResolution } : {}),
  };
}

export function resolveNodeEsmConfig(files: readonly SeenFile[], importerPath: string): NodeEsmProjectConfig {
  const packageFile = nearestSeenFile(files, importerPath, "package.json");
  const tsconfigFile = nearestSeenFile(files, importerPath, "tsconfig.json");
  if (!packageFile && !tsconfigFile) return { bundler: false, nodeEsm: false };
  if (tsconfigFile && !tsconfigFile.complete) return { bundler: true, nodeEsm: false };
  let packageType: string | undefined;
  if (packageFile && packageFile.complete) {
    const parsed = parseJsonConfig(packageFile.text);
    if (isPlainObject(parsed) && typeof parsed.type === "string") packageType = parsed.type.trim().toLowerCase();
  }
  const settings = tsconfigFile ? readTsSettings(files, tsconfigFile) : {};
  if (settings.moduleResolution === "bundler") return { bundler: true, nodeEsm: false };
  const extension = moduleExtension(importerPath);
  if (extension === ".cjs" || extension === ".cts") return { bundler: false, nodeEsm: false };
  const explicitMjs = extension === ".mjs" || extension === ".mts";
  if (explicitMjs) return { bundler: false, nodeEsm: true };
  const nodeEsm = packageType === "module" && settings.module !== "commonjs";
  return { bundler: false, nodeEsm };
}

export function hasBundlerResolution(files: readonly SeenFile[], importerPath: string): boolean {
  const tsconfigFile = nearestSeenFile(files, importerPath, "tsconfig.json");
  if (!tsconfigFile) return false;
  if (!tsconfigFile.complete) return true;
  return readTsSettings(files, tsconfigFile).moduleResolution === "bundler";
}

const DIRECT_TS_COMMANDS = new Set(["node", "tsc", "vue-tsc", "ts-node", "ts-node-esm"]);
const TS_COMMAND_PREFIXES: readonly (readonly string[])[] = [
  [],
  ["npx"],
  ["npx", "--no-install"],
  ["pnpm", "exec"],
  ["pnpm", "exec", "--"],
  ["pnpm", "dlx"],
  ["yarn"],
  ["yarn", "exec"],
  ["bunx"],
  ["bun", "x"],
  ["npm", "exec"],
  ["npm", "exec", "--"],
];

export function isNodeOrTypescriptCommand(words: readonly string[]): boolean {
  for (const prefix of TS_COMMAND_PREFIXES) {
    if (!prefix.every((part, index) => words[index] === part)) continue;
    const bin = words[prefix.length];
    if (typeof bin !== "string") continue;
    if (isStackExecutable(bin, [...DIRECT_TS_COMMANDS])) return true;
  }
  return false;
}

function safeSpecifierForHint(specifier: string): string | null {
  if (specifier.length === 0 || specifier.length > 96) return null;
  if (!/^\.\.?\/(?:[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*\/)*[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*$/.test(specifier)) return null;
  if (containsSensitiveText(specifier)) return null;
  return specifier;
}

function resolveMismatchTarget(
  files: readonly SeenFile[],
  importerPath: string,
  specifier: string,
): { targetPath: string; missingExtension: boolean } | null {
  const resolved = resolveRelativePath(importerPath, specifier);
  if (!resolved) return null;
  const specifierExtension = moduleExtension(specifier);
  const matchStem = (base: string) =>
    files.filter((file) => {
      const stem = stripModuleExtension(file.path);
      return stem === base || stem === `${base}/index`;
    });
  if (specifierExtension.length === 0) {
    const matches = matchStem(resolved);
    if (matches.length !== 1) return null;
    return { targetPath: matches[0].path, missingExtension: true };
  }
  if (files.some((file) => file.path === resolved)) return null;
  if (specifierExtension === ".js" || specifierExtension === ".mjs" || specifierExtension === ".cjs") return null;
  const base = stripModuleExtension(resolved);
  const matches = matchStem(base);
  if (matches.length !== 1) return null;
  return { targetPath: matches[0].path, missingExtension: false };
}

function parseNodeModuleNotFoundLine(line: string): { moduleRaw: string; importerRaw: string } | null {
  const match = /Cannot find module ['"]([^'"]+)['"] imported from (.+)$/.exec(line.trim());
  if (!match) return null;
  return { moduleRaw: match[1], importerRaw: match[2].trim() };
}


interface TscEsmLine {
  importerRaw: string;
  lineNumber: number;
  suggestion: string | null;
}

function parseTscEsmLine(line: string): TscEsmLine | null {
  const match =
    /^\s*([^\s:(][^(:\r\n]*)\((\d+),\d+\):\s*error\s+(?:TS2834|TS2835):\s*(.*)$/.exec(line) ??
    /^\s*([^\s:(][^:\r\n]*):(\d+):\d+\s*-\s*error\s+(?:TS2834|TS2835):\s*(.*)$/.exec(line);
  if (!match) return null;
  const suggestionMatch = /['"`](\.\.?\/[^'"`\s]+)['"`]/.exec(match[3]);
  return {
    importerRaw: match[1].trim(),
    lineNumber: Number.parseInt(match[2], 10),
    suggestion: suggestionMatch ? suggestionMatch[1] : null,
  };
}

function extractRelativeSpecifiers(text: string): string[] {
  const specs: string[] = [];
  const patterns = [
    /\bfrom\s*['"](?:\.\.?\/[^'"]+)['"]/g,
    /\bimport\s*\(\s*['"](?:\.\.?\/[^'"]+)['"]/g,
    /^\s*import\s*['"](?:\.\.?\/[^'"]+)['"]/gm,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const quoted = /['"]([^'"]+)['"]/.exec(match[0]);
      if (quoted && !specs.includes(quoted[1])) specs.push(quoted[1]);
    }
  }
  return specs;
}

function stripJsExtension(specifier: string): string {
  return /\.[mc]?js$/i.test(specifier) ? specifier.replace(/\.[mc]?js$/i, "") : specifier;
}

function inferTscSpecifier(
  files: readonly SeenFile[],
  importerPath: string,
  parsed: TscEsmLine,
): string | null {
  const suggestionStem = parsed.suggestion ? stripJsExtension(parsed.suggestion) : null;
  const importer = findSeenFile(files, importerPath);
  if (importer && importer.complete) {
    const specs = extractRelativeSpecifiers(importer.text);
    if (suggestionStem) {
      const resolvedStem = resolveRelativePath(importerPath, suggestionStem);
      if (resolvedStem) {
        const matching = specs.filter((spec) => {
          const resolvedSpec = resolveRelativePath(importerPath, spec);
          return resolvedSpec !== null && stripModuleExtension(resolvedSpec) === stripModuleExtension(resolvedStem);
        });
        const unique = [...new Set(matching)];
        if (unique.length === 1) return unique[0];
        if (unique.length > 1) return null;
        return null;
      }
    }
    const line = importer.text.split("\n")[parsed.lineNumber - 1] ?? "";
    const quoted = /['"`](\.\.?\/[^'"`\s]+)['"`]/.exec(line);
    if (quoted) return quoted[1];
    return null;
  }
  return suggestionStem;
}

function findTscExtensionMismatch(result: VerifiedTurn, files: readonly SeenFile[], output: string): EsmExtensionMismatch | null {
  for (const line of output.split("\n")) {
    const parsed = parseTscEsmLine(line);
    if (!parsed) continue;
    const importerPath = toSafeRelativeFromCwd(result.cwd, parsed.importerRaw);
    if (!importerPath) continue;
    const specifier = inferTscSpecifier(files, importerPath, parsed);
    if (!specifier) continue;
    const config = resolveNodeEsmConfig(files, importerPath);
    if (config.bundler || !config.nodeEsm) continue;
    const target = resolveMismatchTarget(files, importerPath, specifier);
    if (!target) continue;
    return { importerPath, specifier, ...target };
  }
  return null;
}

function findNodeExtensionMismatch(result: VerifiedTurn, files: readonly SeenFile[], output: string): EsmExtensionMismatch | null {
  for (const line of output.split("\n")) {
    const parsed = parseNodeModuleNotFoundLine(line);
    if (!parsed) continue;
    if (!parsed.moduleRaw.startsWith("/") && !parsed.moduleRaw.startsWith("file://")) continue;
    const missingRel = toSafeRelativeFromCwd(result.cwd, parsed.moduleRaw);
    const importerPath = toSafeRelativeFromCwd(result.cwd, parsed.importerRaw);
    if (!missingRel || !importerPath) continue;
    const specifier = relativeSpecifier(importerPath, missingRel);
    if (!specifier || specifier.length === 0) continue;
    const config = resolveNodeEsmConfig(files, importerPath);
    if (config.bundler || !config.nodeEsm) continue;
    const target = resolveMismatchTarget(files, importerPath, specifier);
    if (!target) continue;
    return { importerPath, specifier, ...target };
  }
  return null;
}

export function findEsmExtensionMismatch(result: VerifiedTurn): EsmExtensionMismatch | null {
  if (result.toolName !== "bash" || result.isError !== true) return null;
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence || !isNodeOrTypescriptCommand(evidence.words)) return null;
  const files = collectSeenFiles(result);
  if (files.length === 0) return null;
  return findTscExtensionMismatch(result, files, evidence.output) ?? findNodeExtensionMismatch(result, files, evidence.output);
}

export { toSafeRelativeFromCwd as toSeenRelativePath };
export { safeSpecifierForHint };
