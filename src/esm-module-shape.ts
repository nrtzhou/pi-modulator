import { isPlainObject } from "./json.ts";
import { nearestSeenFile, parseJsonConfig, type SeenFile } from "./esm-import-evidence.ts";

export interface ModuleShape {
  format: "esm" | "cjs";
  named: string[];
  dynamic: boolean;
}

function stripCode(text: string, keepStrings: boolean): string {
  let out = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === "/" && next === "/") {
      index += 2;
      while (index < text.length && text[index] !== "\n") index += 1;
      out += "\n";
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) {
        if (text[index] === "\n") out += "\n";
        index += 1;
      }
      index += 2;
      out += " ";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      const quote = char;
      let cursor = index + 1;
      let content = "";
      while (cursor < text.length) {
        if (text[cursor] === "\\") {
          content += text[cursor] + (text[cursor + 1] ?? "");
          cursor += 2;
          continue;
        }
        if (text[cursor] === quote) {
          cursor += 1;
          break;
        }
        content += text[cursor];
        cursor += 1;
      }
      out += keepStrings ? quote + content + quote : " ";
      index = cursor;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of text) {
    if (char === "{" || char === "[" || char === "(") depth += 1;
    if (char === "}" || char === "]" || char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim().length > 0) parts.push(current);
  return parts;
}

function collectObjectLiteralNames(inner: string, names: Set<string>): boolean {
  for (const rawPart of splitTopLevel(inner)) {
    const part = rawPart.trim();
    if (part.length === 0) continue;
    if (part.startsWith("...") || part.startsWith("[")) return true;
    const match = /^(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::|\(|$)/.exec(part);
    if (!match) return true;
    names.add(match[1]);
  }
  return false;
}

function analyzeCjsExports(code: string): { named: string[]; dynamic: boolean; hasCjs: boolean } {
  const names = new Set<string>();
  let dynamic = false;
  const hasCjs = /\bmodule\.exports\b/.test(code) || /\bexports\.[A-Za-z_$]/.test(code);
  for (const match of code.matchAll(/\b(?:module\.)?exports\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=(?!=)/g)) names.add(match[1]);
  for (const match of code.matchAll(/\bmodule\.exports\s*=\s*/g)) {
    const start = match.index + match[0].length;
    let cursor = start;
    while (cursor < code.length && /\s/.test(code[cursor])) cursor += 1;
    if (code[cursor] !== "{") {
      dynamic = true;
      continue;
    }
    let depth = 0;
    let end = cursor;
    for (; end < code.length; end += 1) {
      if (code[end] === "{") depth += 1;
      if (code[end] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0 || collectObjectLiteralNames(code.slice(cursor + 1, end), names)) dynamic = true;
  }
  if (/Object\.(?:assign|defineProperty)\s*\(\s*exports\b/.test(code)) dynamic = true;
  return { named: [...names], dynamic, hasCjs };
}

function collectExportList(clause: string, names: Set<string>): boolean {
  for (const rawPart of splitTopLevel(clause)) {
    const part = rawPart.trim();
    if (part.length === 0) continue;
    const cleaned = part.startsWith("type ") ? part.slice("type ".length).trim() : part;
    if (cleaned.length === 0) continue;
    const match = /^([A-Za-z_$][A-Za-z0-9_$]*)(?:\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*))?$/.exec(cleaned);
    if (!match) return true;
    names.add(match[2] ?? match[1]);
  }
  return false;
}

function analyzeEsmExports(code: string): { named: string[]; dynamic: boolean; hasEsmSyntax: boolean } {
  const names = new Set<string>();
  let dynamic = false;
  let hasEsmSyntax = false;
  for (const match of code.matchAll(/^\s*export\s+(?:async\s+)?(?:function|class|const|let|var|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm)) {
    names.add(match[1]);
    hasEsmSyntax = true;
  }
  if (/^\s*export\s+default\b/m.test(code)) {
    names.add("default");
    hasEsmSyntax = true;
  }
  if (/^\s*export\s+(?:const|let|var|function|class)\s*[\[{]/m.test(code)) dynamic = true;
  for (const match of code.matchAll(/^\s*export\s*\{([^}]*)\}/gm)) {
    hasEsmSyntax = true;
    if (collectExportList(match[1], names)) dynamic = true;
  }
  for (const match of code.matchAll(/^\s*export\s*\*\s*as\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\b/gm)) {
    names.add(match[1]);
    hasEsmSyntax = true;
  }
  if (/^\s*export\s*\*(?!\s*as\b)/m.test(code)) {
    dynamic = true;
    hasEsmSyntax = true;
  }
  if (/^\s*export\s*=\s*/m.test(code)) dynamic = true;
  if (/^\s*(?:import|export)\b/m.test(code)) hasEsmSyntax = true;
  return { named: [...names], dynamic, hasEsmSyntax };
}

export function analyzeSeenModule(files: readonly SeenFile[], target: SeenFile): ModuleShape | null {
  const code = stripCode(target.text, false);
  const cjs = analyzeCjsExports(code);
  const esm = analyzeEsmExports(code);
  const lower = target.path.toLowerCase();
  if (lower.endsWith(".cjs") || lower.endsWith(".cts")) {
    return cjs.hasCjs || !esm.hasEsmSyntax ? { format: "cjs", named: cjs.named, dynamic: cjs.dynamic } : null;
  }
  if (lower.endsWith(".mjs") || lower.endsWith(".mts")) {
    return esm.hasEsmSyntax && cjs.hasCjs ? null : { format: "esm", named: esm.named, dynamic: esm.dynamic };
  }
  const packageFile = nearestSeenFile(files, target.path, "package.json");
  if (packageFile) {
    if (!packageFile.complete) return null;
    const parsed = parseJsonConfig(packageFile.text);
    const type = isPlainObject(parsed) && typeof parsed.type === "string" ? parsed.type.trim().toLowerCase() : undefined;
    if (type === "module") {
      return cjs.hasCjs ? null : { format: "esm", named: esm.named, dynamic: esm.dynamic };
    }
    if (type !== undefined) return { format: "cjs", named: cjs.named, dynamic: cjs.dynamic };
  }
  if (cjs.hasCjs && !esm.hasEsmSyntax) return { format: "cjs", named: cjs.named, dynamic: cjs.dynamic };
  if (esm.hasEsmSyntax && !cjs.hasCjs) return { format: "esm", named: esm.named, dynamic: esm.dynamic };
  return null;
}
