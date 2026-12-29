import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject, type JsonObject } from "../json.ts";
import { isHintWithinLimit } from "../limits.ts";
import { hasEquivalentDiagnostic, reconstructEditedText } from "../mobile-edit-evidence.ts";

// Upstream ID: expo / expo-native-dependency (independent implementation).
// E18 only reports a confirmed runtime dependency addition/change in an
// existing Expo application after a verified edit; it never claims version
// incompatibility or suggests installing dependencies.

export const E18_RULE_ID = "E18";
export const E18_UPSTREAM_ID = "expo-native-dependency";
export const E18_PRIORITY = 55;

// Supported native runtime modules whose permissions/plugin configuration may
// change; an arbitrary expo-* package name is not inferred as native.
export const EXPO_NATIVE_RUNTIME_MODULES = [
  "expo-audio",
  "expo-camera",
  "expo-contacts",
  "expo-image-picker",
  "expo-local-authentication",
  "expo-location",
  "expo-notifications",
  "expo-secure-store",
] as const;

const SIMPLE_VERSION = /^[~^]?\d+(?:\.\d+){0,2}$/;
const EXISTING_DEPENDENCY_DIAGNOSTIC =
  /expo[- ]native[- ]dependency|expo native (?:runtime )?dependenc|native runtime dependenc|原生运行依赖/i;

export function buildExpoNativeDependencyHint(path: string, modules: readonly string[]): string {
  const first = modules[0] ?? "原生模块";
  const extra = modules.length > 1 ? ` 等 ${modules.length} 项` : "";
  return `${SOURCE_LABEL} 本次编辑在 ${path} 新增或改变了受支持的原生运行依赖（${first}${extra}）；请核对 Expo SDK、原生权限与构建流程，这不构成安装或升级建议。`;
}

function parseManifest(text: string): JsonObject | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return isPlainObject(parsed) ? parsed : null;
}

function isExpoApp(manifest: JsonObject): boolean {
  const dependencies = manifest.dependencies;
  if (!isPlainObject(dependencies)) return false;
  const expo = dependencies.expo;
  const reactNative = dependencies["react-native"];
  return typeof expo === "string" && expo.trim() !== "" && typeof reactNative === "string" && reactNative.trim() !== "";
}

function expoExclusions(manifest: JsonObject): string[] | null {
  const config = manifest.expo;
  if (config === undefined) return [];
  if (!isPlainObject(config)) return null;
  const install = config.install;
  if (install === undefined) return [];
  if (!isPlainObject(install)) return null;
  const exclude = install.exclude;
  if (exclude === undefined) return [];
  if (!Array.isArray(exclude) || exclude.some((name) => typeof name !== "string")) return null;
  return exclude as string[];
}

export function evaluateExpoNativeDependency(result: VerifiedTurn): Candidate | null {
  const evidence = reconstructEditedText(result);
  if (!evidence) return null;
  if (evidence.path !== "package.json" && !evidence.path.endsWith("/package.json")) return null;
  if (hasEquivalentDiagnostic(result, EXISTING_DEPENDENCY_DIAGNOSTIC)) return null;
  const before = parseManifest(evidence.before);
  const after = parseManifest(evidence.after);
  if (!before || !after) return null;
  if (!isExpoApp(before) || !isExpoApp(after)) return null;
  const excluded = expoExclusions(after);
  if (excluded === null) return null;
  const beforeDependencies = before.dependencies as JsonObject;
  const afterDependencies = after.dependencies as JsonObject;
  const changed = EXPO_NATIVE_RUNTIME_MODULES.filter((name) => {
    const version = afterDependencies[name];
    if (typeof version !== "string" || !SIMPLE_VERSION.test(version)) return false;
    if (version === beforeDependencies[name]) return false;
    return !excluded.includes(name);
  }).sort();
  if (changed.length === 0) return null;
  const hint = buildExpoNativeDependencyHint(evidence.path, changed);
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E18_RULE_ID,
    upstreamId: E18_UPSTREAM_ID,
    priority: E18_PRIORITY,
    factKey: `${E18_RULE_ID}:${E18_UPSTREAM_ID}:${JSON.stringify([evidence.path, changed])}`,
    hint,
  };
}
