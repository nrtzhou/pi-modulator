import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { isPlainObject } from "../json.ts";
import {
  collectEditTransition,
  declaredMajor,
  findOwningPackage,
  packageRelativePath,
} from "../framework-edit-evidence.ts";
import { collectSeenFiles, dirnamePosix, joinPosix, parseJsonConfig } from "../esm-import-evidence.ts";

// Upstream ID: tailwind / tailwind-config-removed (independent implementation).
export const E17_RULE_ID = "E17";
export const E17_UPSTREAM_ID = "tailwind-config-removed";
export const E17_PRIORITY = 55;

const SCRIPT_NAME = /^(?:build|dev|watch)(?::(?:css|styles|tailwind))?$/;
const CSS_CLI_PATH = /^(?:\w[\w.-]*\/)*\w[\w.-]*\.css$/;
const CSS_TOKEN = /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^/"'\\{};]+|\/(?!\*)|[{};]/gy;
const MAX_CSS_BYTES = 128 * 1024;

interface TailwindDirectives {
  major: 3 | 4;
  config: boolean;
}

interface TailwindCliEntry {
  major: 3 | 4;
  path: string;
}

function cliInput(command: string, major: number): string | null {
  if (command.length > 2048 || /[\r\n]/.test(command)) return null;
  const args = command.trim().split(/[ \t]+/);
  const npx = args[0] === "npx";
  if (npx) args.shift();
  const bin = args.shift();
  if (bin !== (npx && major === 4 ? "@tailwindcss/cli" : "tailwindcss")) return null;
  let input: string | null = null;
  let output: string | null = null;
  while (args.length > 0) {
    const flag = args.shift()!;
    if (["-w", "--watch", "-m", "--minify"].includes(flag)) continue;
    const rawPath = args.shift();
    if (rawPath === undefined) return null;
    const path = rawPath.replace(/^\.\//, "");
    if (!CSS_CLI_PATH.test(path)) return null;
    if (input === null && ["-i", "--input"].includes(flag)) input = path;
    else if (output === null && ["-o", "--output"].includes(flag)) output = path;
    else return null;
  }
  return input !== null && input !== output ? input : null;
}

function tailwindProject(data: Record<string, unknown>): TailwindCliEntry | null {
  const major = declaredMajor(data, "tailwindcss");
  if (major !== 3 && major !== 4) return null;
  if (major === 4 && declaredMajor(data, "@tailwindcss/cli") !== 4) return null;
  const scripts = isPlainObject(data.scripts) ? data.scripts : null;
  if (!scripts) return null;
  const inputs = new Set<string>();
  for (const [name, command] of Object.entries(scripts)) {
    if (!SCRIPT_NAME.test(name) || typeof command !== "string") continue;
    const input = cliInput(command, major);
    if (input !== null) inputs.add(input);
  }
  if (inputs.size !== 1) return null;
  return { major, path: [...inputs][0] };
}

function parseCssDirectives(css: string): TailwindDirectives | null {
  if (css.length === 0 || css.length > MAX_CSS_BYTES) return null;
  let depth = 0;
  let consumed = 0;
  let statement = "";
  let config = false;
  let imported = false;
  let block = false;
  const layers: string[] = [];
  for (const match of css.matchAll(CSS_TOKEN)) {
    const part = match[0];
    consumed += part.length;
    if (part === "}") {
      depth -= 1;
      if (depth < 0) return null;
    } else if (depth > 0) {
      if (part === "{") depth += 1;
      if (!/^["'/]/.test(part) && /@(config|import|tailwind)\b/i.test(part)) return null;
    } else if (part === "{" || part === ";") {
      const line = statement.trim();
      statement = "";
      if (part === "{") {
        if (!line || /@(config|import|tailwind)\b/i.test(line)) return null;
        if (!imported && /^@theme\b/i.test(line)) return null;
        block = true;
        depth += 1;
      } else if (/^@import\s+(["'])tailwindcss\1$/.test(line)) {
        if (block || imported || config || layers.length > 0) return null;
        imported = true;
      } else if (/^@config\s+(["'])[#\w./-]+\1$/.test(line)) {
        if (config) return null;
        config = true;
      } else {
        const layer = /^@tailwind\s+(base|components|utilities)$/.exec(line);
        if (!layer) return null;
        layers.push(layer[1]);
      }
    } else {
      statement += part.startsWith("/*") ? " " : part;
    }
  }
  if (consumed !== css.length || depth !== 0 || statement.trim().length > 0) return null;
  if (imported && layers.length === 0) return { major: 4, config };
  if (!imported && layers.join(" ") === "base components utilities") return { major: 3, config };
  return null;
}

function seenInstalledVersionConflicts(result: VerifiedTurn, targetPath: string, name: string): boolean {
  const files = collectSeenFiles(result);
  let dir = dirnamePosix(targetPath);
  for (;;) {
    const manifestPath = joinPosix(joinPosix(dir, "node_modules"), `${name}/package.json`);
    const manifest = files.find((file) => file.path === manifestPath);
    if (manifest) {
      if (!manifest.complete || manifest.text.length === 0 || manifest.text.length > 64 * 1024) return true;
      const data = parseJsonConfig(manifest.text);
      if (!isPlainObject(data) || data.name !== name || typeof data.version !== "string") return true;
      return !/^4\.\d+\.\d+$/.test(data.version);
    }
    if (dir.length === 0) return false;
    dir = dirnamePosix(dir);
  }
}

export function evaluateTailwindConfigRemoved(result: VerifiedTurn): Candidate | null {
  const transition = collectEditTransition(result);
  if (!transition) return null;
  if (!transition.path.endsWith(".css")) return null;
  const pkg = findOwningPackage(result, transition.path);
  if (!pkg) return null;
  const relativePath = packageRelativePath(pkg, transition.path);
  if (!relativePath) return null;
  const project = tailwindProject(pkg.data);
  if (!project || project.major !== 4 || project.path !== relativePath) return null;
  if (seenInstalledVersionConflicts(result, transition.path, "tailwindcss")) return null;
  if (seenInstalledVersionConflicts(result, transition.path, "@tailwindcss/cli")) return null;
  const before = parseCssDirectives(transition.before);
  const after = parseCssDirectives(transition.after);
  if (!before || !after) return null;
  if (before.major !== 4 || !before.config) return null;
  if (after.major !== 4 || after.config) return null;
  const hint = `${SOURCE_LABEL} 本次修改在 ${transition.path} 移除唯一显式 @config 指令但保留 Tailwind v4 导入；仅描述本文件变化，不推断构建产物，请核对配置是否需要加载。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E17_RULE_ID,
    upstreamId: E17_UPSTREAM_ID,
    priority: E17_PRIORITY,
    factKey: `${E17_RULE_ID}:${E17_UPSTREAM_ID}:${JSON.stringify([transition.path])}`,
    hint,
  };
}
