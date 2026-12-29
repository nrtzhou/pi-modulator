import type { VerifiedTurn } from "./types.ts";
import { isPlainObject } from "./json.ts";
import { analyzeSeenModule } from "./esm-module-shape.ts";
import { SOURCE_LABEL } from "./budget.ts";
import { isHintWithinLimit } from "./limits.ts";
import { containsSensitiveText } from "./sensitive.ts";
import { bashDiagnosticEvidence } from "./diagnostic-evidence.ts";
import {
  basenamePosix,
  collectSeenFiles,
  dirnamePosix,
  findEsmExtensionMismatch,
  findSeenFile,
  hasBundlerResolution,
  isNodeOrTypescriptCommand,
  joinPosix,
  parseJsonConfig,
  resolveRelativePath,
  toSeenRelativePath,
  type SeenFile,
} from "./esm-import-evidence.ts";

const NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,31}$/;

export interface EsmLinkerFacts {
  key: unknown[];
  hint: string;
}

interface NamedExportDiagnostic {
  exportName: string;
  specifier: string;
  commonJs: boolean;
}

function parseNamedExportLine(line: string): NamedExportDiagnostic | null {
  const cjsMatch = /Named export ['"]([^'"]+)['"] not found\. The requested module ['"]([^'"]+)['"] is a CommonJS module/.exec(line);
  if (cjsMatch) return { exportName: cjsMatch[1], specifier: cjsMatch[2], commonJs: true };
  const esmMatch = /The requested module ['"]([^'"]+)['"] does not provide an export named ['"]([^'"]+)['"]/.exec(line);
  if (esmMatch) return { exportName: esmMatch[2], specifier: esmMatch[1], commonJs: false };
  return null;
}

function findImporterPath(result: VerifiedTurn, output: string): string | null {
  for (const rawLine of output.split("\n")) {
    const line = rawLine.trim();
    const match =
      /^(file:\/\/\S+?):\d+\s*$/.exec(line) ??
      /^([^\s():]+\.(?:[cm]?[jt]s|tsx|jsx|mts|cts)):\d+\s*$/.exec(line);
    if (!match) continue;
    const importer = toSeenRelativePath(result.cwd, match[1]);
    if (importer) return importer;
  }
  return null;
}

function safeExportName(value: string): boolean {
  return (NAME_PATTERN.test(value) || value === "default") && !containsSensitiveText(value);
}

function safeSpecifierForLookup(value: string): boolean {
  if (value.length === 0 || value.length > 160) return false;
  if (/\s/.test(value) || containsSensitiveText(value)) return false;
  return true;
}

function displayNames(names: readonly string[]): string[] {
  return names.filter(safeExportName).slice(0, 3);
}

function esmExportHint(targetPath: string, exportName: string, names: readonly string[]): string | null {
  const base = `${SOURCE_LABEL} 链接失败：已读的 ${targetPath} 未见导出 ${exportName}（未重新检查）。`;
  if (!isHintWithinLimit(base)) return null;
  const list = displayNames(names);
  if (list.length === 0) return base;
  const detailed = `${SOURCE_LABEL} 链接失败：已读的 ${targetPath} 未见导出 ${exportName}；已见导出：${list.join("、")}（未重新检查）。`;
  return isHintWithinLimit(detailed) ? detailed : base;
}

function cjsExportHint(targetPath: string, exportName: string, names: readonly string[]): string | null {
  const base = `${SOURCE_LABEL} 链接失败：已读的 ${targetPath} 为 CommonJS 形态，未见静态具名导出 ${exportName}（未重新检查）。`;
  if (!isHintWithinLimit(base)) return null;
  const list = displayNames(names);
  if (list.length === 0) return base;
  const detailed = `${SOURCE_LABEL} 链接失败：已读的 ${targetPath} 为 CommonJS 形态，未见具名导出 ${exportName}；已见：${list.join("、")}（未重新检查）。`;
  return isHintWithinLimit(detailed) ? detailed : base;
}

function buildNamedExportFacts(
  files: readonly SeenFile[],
  target: SeenFile,
  specifier: string,
  diagnostic: NamedExportDiagnostic,
): EsmLinkerFacts | null {
  if (!target.complete || !safeExportName(diagnostic.exportName)) return null;
  const shape = analyzeSeenModule(files, target);
  if (!shape) return null;
  if (diagnostic.commonJs && shape.format !== "cjs") return null;
  if (shape.format === "esm" && shape.dynamic) return null;
  if (shape.named.includes(diagnostic.exportName)) return null;
  const hint =
    shape.format === "cjs"
      ? cjsExportHint(target.path, diagnostic.exportName, shape.named)
      : esmExportHint(target.path, diagnostic.exportName, shape.named);
  if (!hint) return null;
  return {
    key: ["export", target.path, diagnostic.exportName, shape.format, specifier],
    hint,
  };
}


interface BareSpecifier {
  packageName: string;
  subpath: string;
}

function parseBareSpecifier(specifier: string): BareSpecifier | null {
  if (specifier.length === 0 || specifier.length > 160 || containsSensitiveText(specifier)) return null;
  if (!/^(?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._@+-]+)*$/.test(specifier)) return null;
  const parts = specifier.split("/");
  if (parts.some((part) => part === "." || part === ".." || part.length === 0)) return null;
  if (specifier.startsWith("@")) {
    if (parts.length < 2) return null;
    const packageName = parts.slice(0, 2).join("/");
    const rest = parts.slice(2);
    return { packageName, subpath: rest.length === 0 ? "." : `./${rest.join("/")}` };
  }
  const packageName = parts[0];
  const rest = parts.slice(1);
  return { packageName, subpath: rest.length === 0 ? "." : `./${rest.join("/")}` };
}

function conditionalTarget(value: unknown, depth = 0): string | null {
  if (depth > 3) return null;
  if (typeof value === "string") {
    if (value.length === 0 || value.length > 160 || value.includes("*") || containsSensitiveText(value)) return null;
    return value;
  }
  if (!isPlainObject(value)) return null;
  for (const key of ["import", "node", "default"]) {
    if (!Object.hasOwn(value, key)) continue;
    return conditionalTarget(value[key], depth + 1);
  }
  return null;
}

function resolveExportsTarget(manifest: SeenFile, exportsField: unknown, subpath: string): string | null {
  const inspected = inspectExportsField(exportsField);
  if (!inspected || inspected.kind === "dynamic") return null;
  let value: unknown;
  if (inspected.kind === "string") {
    if (subpath !== ".") return null;
    value = inspected.rootTarget;
  } else if (inspected.kind === "map") {
    if (!inspected.entries.has(subpath)) return null;
    value = inspected.entries.get(subpath);
  } else {
    if (subpath !== ".") return null;
    value = inspected.rootValue;
  }
  const target = conditionalTarget(value);
  if (!target || !target.startsWith("./")) return null;
  return resolveRelativePath(manifest.path, target);
}

function findReachableManifest(
  files: readonly SeenFile[],
  importerPath: string,
  packageName: string,
): SeenFile | null {
  const candidates: SeenFile[] = [];
  let dir = dirnamePosix(importerPath);
  for (;;) {
    const modulesPath = joinPosix(joinPosix(dir, "node_modules"), `${packageName}/package.json`);
    const moduleManifest = findSeenFile(files, modulesPath);
    if (moduleManifest && moduleManifest.complete) {
      const parsed = parseJsonConfig(moduleManifest.text);
      if (isPlainObject(parsed) && parsed.name === packageName) candidates.push(moduleManifest);
    }
    const selfManifest = findSeenFile(files, joinPosix(dir, "package.json"));
    if (selfManifest && selfManifest.complete) {
      const parsed = parseJsonConfig(selfManifest.text);
      if (isPlainObject(parsed) && parsed.name === packageName && !candidates.includes(selfManifest)) {
        candidates.push(selfManifest);
      }
    }
    if (dir.length === 0) break;
    dir = dirnamePosix(dir);
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function resolveSeenNamedExportTarget(
  files: readonly SeenFile[],
  importerPath: string,
  specifier: string,
): SeenFile | null {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const targetPath = resolveRelativePath(importerPath, specifier);
    if (!targetPath) return null;
    const target = findSeenFile(files, targetPath);
    return target ? target : null;
  }
  const bare = parseBareSpecifier(specifier);
  if (!bare) return null;
  const manifest = findReachableManifest(files, importerPath, bare.packageName);
  if (!manifest) return null;
  const parsed = parseJsonConfig(manifest.text);
  if (!isPlainObject(parsed)) return null;
  let targetPath: string | null = null;
  if (parsed.exports !== undefined) {
    targetPath = resolveExportsTarget(manifest, parsed.exports, bare.subpath);
  } else if (bare.subpath === "." && typeof parsed.main === "string") {
    const mainPath = resolveRelativePath(manifest.path, parsed.main.startsWith("./") ? parsed.main : `./${parsed.main}`);
    targetPath = mainPath;
  }
  if (!targetPath) return null;
  const target = findSeenFile(files, targetPath);
  return target ? target : null;
}

function findNamedExportFacts(
  result: VerifiedTurn,
  files: readonly SeenFile[],
  output: string,
): EsmLinkerFacts | null {
  const importer = findImporterPath(result, output);
  if (!importer) return null;
  for (const line of output.split("\n")) {
    const diagnostic = parseNamedExportLine(line);
    if (!diagnostic || !safeSpecifierForLookup(diagnostic.specifier)) continue;
    const target = resolveSeenNamedExportTarget(files, importer, diagnostic.specifier);
    if (!target) continue;
    if (hasBundlerResolution(files, importer)) return null;
    return buildNamedExportFacts(files, target, diagnostic.specifier, diagnostic);
  }
  return null;
}


function safeSubpathKey(key: string): boolean {
  if (key.length === 0 || key.length > 64 || containsSensitiveText(key)) return false;
  if (key === ".") return true;
  if (!key.startsWith("./")) return false;
  return key
    .slice(2)
    .split("/")
    .every((segment) => segment.length > 0 && segment !== "." && segment !== ".." && /^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*$/.test(segment));
}

function valueHasWildcard(value: unknown, depth = 0): boolean {
  if (depth > 5) return true;
  if (typeof value === "string") return value.includes("*");
  if (Array.isArray(value)) return value.some((item) => valueHasWildcard(item, depth + 1));
  if (isPlainObject(value)) return Object.values(value).some((item) => valueHasWildcard(item, depth + 1));
  return false;
}

type ExportsInspection =
  | { kind: "string"; rootTarget: string }
  | { kind: "map"; entries: Map<string, unknown> }
  | { kind: "conditional"; rootValue: unknown }
  | { kind: "dynamic" }
  | null;

function inspectExportsField(value: unknown): ExportsInspection {
  if (typeof value === "string") {
    if (value.length === 0 || value.length > 160 || value.includes("*") || containsSensitiveText(value)) {
      return { kind: "dynamic" };
    }
    return { kind: "string", rootTarget: value };
  }
  if (!isPlainObject(value)) return null;
  const keys = Object.keys(value);
  if (keys.length === 0) return null;
  if (keys.some((key) => key.includes("*") || key.length > 64 || containsSensitiveText(key))) return { kind: "dynamic" };
  const subpaths = keys.filter((key) => key.startsWith("."));
  if (subpaths.length === 0) {
    return valueHasWildcard(value) ? { kind: "dynamic" } : { kind: "conditional", rootValue: value };
  }
  if (subpaths.length !== keys.length) return null;
  if (subpaths.some((key) => !safeSubpathKey(key))) return { kind: "dynamic" };
  if (valueHasWildcard(value)) return { kind: "dynamic" };
  return { kind: "map", entries: new Map(keys.map((key) => [key, value[key]])) };
}

function parsePackageSubpathLine(line: string): { subpath: string; manifestRaw: string; importerRaw: string } | null {
  const match = /Package subpath ['"]?(\.[^'"\s]*)['"]? is not defined by "exports" in (\S+) imported from (\S+)/.exec(line);
  if (!match) return null;
  return { subpath: match[1], manifestRaw: match[2], importerRaw: match[3] };
}

function findPackageSubpathFacts(
  result: VerifiedTurn,
  files: readonly SeenFile[],
  output: string,
): EsmLinkerFacts | null {
  for (const line of output.split("\n")) {
    const parsed = parsePackageSubpathLine(line);
    if (!parsed || !safeSubpathKey(parsed.subpath) || parsed.subpath === ".") continue;
    const manifestPath = toSeenRelativePath(result.cwd, parsed.manifestRaw);
    const importerPath = toSeenRelativePath(result.cwd, parsed.importerRaw);
    if (!manifestPath || !importerPath) continue;
    if (hasBundlerResolution(files, importerPath)) return null;
    const manifest = findSeenFile(files, manifestPath);
    if (!manifest || !manifest.complete) continue;
    const parsedManifest = parseJsonConfig(manifest.text);
    if (!isPlainObject(parsedManifest)) continue;
    const inspected = inspectExportsField(parsedManifest.exports);
    if (!inspected || inspected.kind === "dynamic") continue;
    let allowed: string[];
    if (inspected.kind === "string" || inspected.kind === "conditional") {
      if (parsed.subpath === ".") continue;
      allowed = ["."];
    } else {
      if (inspected.entries.has(parsed.subpath)) continue;
      allowed = [...inspected.entries.keys()];
    }
    const safeAllowed = allowed.filter(safeSubpathKey);
    if (safeAllowed.length === 0) continue;
    const list = safeAllowed.slice(0, 3).join("、");
    const hint = `${SOURCE_LABEL} 模块链接失败：已读的 ${manifestPath} 未映射子路径 ${parsed.subpath}；已见导出子路径：${list}（未重新检查）。`;
    if (!isHintWithinLimit(hint)) continue;
    return {
      key: ["subpath", manifestPath, parsed.subpath, safeAllowed],
      hint,
    };
  }
  return null;
}


function parseDirectoryImportLine(line: string): { dirRaw: string; importerRaw: string } | null {
  const match =
    /Directory import ['"]([^'"]+)['"] is not supported resolving ES modules imported from (\S+)/.exec(line);
  if (!match) return null;
  return { dirRaw: match[1], importerRaw: match[2] };
}

function findDirectoryImportFacts(
  result: VerifiedTurn,
  files: readonly SeenFile[],
  output: string,
): EsmLinkerFacts | null {
  for (const line of output.split("\n")) {
    const parsed = parseDirectoryImportLine(line);
    if (!parsed) continue;
    const dirPath = toSeenRelativePath(result.cwd, parsed.dirRaw);
    const importerPath = toSeenRelativePath(result.cwd, parsed.importerRaw);
    if (!dirPath || !importerPath) continue;
    if (hasBundlerResolution(files, importerPath)) return null;
    const entries = files.filter(
      (file) =>
        dirnamePosix(file.path) === dirPath &&
        /^index\.(?:mjs|js|cjs|mts|cts|ts)$/.test(basenamePosix(file.path)),
    );
    if (entries.length !== 1) continue;
    const entryPath = entries[0].path;
    const hint = `${SOURCE_LABEL} 目录导入 ${dirPath} 失败；已读目录入口为 ${entryPath}（Node ESM 不支持目录导入，未重新检查）。`;
    if (!isHintWithinLimit(hint)) continue;
    return { key: ["dir", dirPath, entryPath], hint };
  }
  return null;
}

export function findEsmLinkerFacts(result: VerifiedTurn): EsmLinkerFacts | null {
  if (result.toolName !== "bash" || result.isError !== true) return null;
  const diagnostic = bashDiagnosticEvidence(result);
  if (!diagnostic || !isNodeOrTypescriptCommand(diagnostic.words)) return null;
  const files = collectSeenFiles(result);
  if (files.length === 0) return null;
  if (findEsmExtensionMismatch(result)) return null;
  return (
    findPackageSubpathFacts(result, files, diagnostic.output) ??
    findNamedExportFacts(result, files, diagnostic.output) ??
    findDirectoryImportFacts(result, files, diagnostic.output)
  );
}
