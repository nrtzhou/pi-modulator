import { normalizeSafeRelativePath } from "./path-safety.ts";
import { tokenizeSimpleCommand } from "./pytest-command.ts";

export interface DirectSearchCommand {
  tool: "rg" | "grep";
  pattern: string;
  paths: string[];
}

const MAX_COMMAND_LENGTH = 4096;
const LITERAL_SYMBOL_QUERY = /^[A-Za-z_$][A-Za-z0-9_$]{2,63}$/;
const SHORT_BOOLEAN_FLAGS = new Set(["n", "N", "i", "w", "F", "l", "L", "c", "o", "q", "s", "H", "r", "R", "S", "E"]);
const LONG_BOOLEAN_FLAGS = new Set([
  "line-number",
  "ignore-case",
  "word-regexp",
  "fixed-strings",
  "files-with-matches",
  "files-without-match",
  "count",
  "count-matches",
  "only-matching",
  "quiet",
  "no-messages",
  "recursive",
  "smart-case",
  "case-sensitive",
  "with-filename",
  "no-filename",
  "no-heading",
  "heading",
  "no-ignore",
  "no-ignore-vcs",
  "no-ignore-dot",
  "no-ignore-parent",
  "no-ignore-global",
  "no-ignore-files",
  "hidden",
  "text",
  "multiline",
  "no-color",
]);

function safeSearchPath(token: string): string | null {
  if (token === "." || token === "./") return ".";
  const withoutTrailingSlash = token.length > 1 && token.endsWith("/") ? token.slice(0, -1) : token;
  return normalizeSafeRelativePath(withoutTrailingSlash);
}

export function parseDirectSearchCommand(command: unknown): DirectSearchCommand | null {
  if (typeof command !== "string") return null;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_LENGTH || /[\r\n]/.test(trimmed)) return null;
  const tokens = tokenizeSimpleCommand(trimmed);
  if (!tokens) return null;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) return null;
  const tool = tokens[0];
  if (tool !== "rg" && tool !== "grep") return null;

  let pattern: string | null = null;
  const rawPaths: string[] = [];
  let endOfFlags = false;
  let recursive = false;
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!endOfFlags && token === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && token.length > 1 && token.startsWith("-")) {
      if (token === "-h" || token === "-V" || token === "--help" || token === "--version") return null;
      if (token === "-e" || token === "--regexp") {
        if (pattern !== null) return null;
        const value = tokens[index + 1];
        if (value === undefined) return null;
        pattern = value;
        index += 1;
        continue;
      }
      if (token.startsWith("--regexp=")) {
        if (pattern !== null) return null;
        pattern = token.slice("--regexp=".length);
        if (pattern.length === 0) return null;
        continue;
      }
      if (token.startsWith("--")) {
        if (token.startsWith("--color=")) {
          if (!/^(?:never|always|auto)$/.test(token.slice("--color=".length))) return null;
          continue;
        }
        const name = token.slice(2);
        if (!LONG_BOOLEAN_FLAGS.has(name)) return null;
        if (name === "recursive") recursive = true;
        continue;
      }
      const flags = token.slice(1);
      if (flags.length === 0) return null;
      for (const flag of flags) {
        if (!SHORT_BOOLEAN_FLAGS.has(flag)) return null;
        if (flag === "r" || flag === "R") recursive = true;
      }
      continue;
    }
    if (pattern === null) {
      pattern = token;
    } else {
      rawPaths.push(token);
    }
  }
  if (pattern === null || !LITERAL_SYMBOL_QUERY.test(pattern)) return null;
  const paths: string[] = [];
  for (const rawPath of rawPaths) {
    const path = safeSearchPath(rawPath);
    if (!path) return null;
    paths.push(path);
  }
  if (tool === "grep" && paths.length === 0 && !recursive) return null;
  return { tool, pattern, paths };
}
