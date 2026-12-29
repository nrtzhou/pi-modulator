const MAX_COMMAND_LENGTH = 4096;
const HELP_TOKENS = new Set(["-h", "--help", "--version", "-V"]);
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

function tokenize(command: string): string[] | null {
  const tokens: string[] = [];
  let current = "";
  let started = false;
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
      started = true;
      continue;
    }
    if (quote === '"') {
      if (char === '"') {
        quote = null;
      } else if (char === "\\" || char === "$" || char === "`") {
        return null;
      } else {
        current += char;
      }
      started = true;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (char === " " || char === "\t") {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    if (";|&<>()`$(){}".includes(char)) return null;
    if (char === "\\" || char === "*" || char === "?" || char === "~" || char === "#") return null;
    current += char;
    started = true;
  }
  if (quote !== null) return null;
  if (started) tokens.push(current);
  return tokens.length > 0 ? tokens : null;
}

// Tokenize a single direct command without shell operators, expansions or
// globs. Leading environment assignments are stripped so `MIX_ENV=test mix ...`
// remains one direct invocation. Help/version flags are rejected for all
// command families because usage output is not diagnostic evidence.
export function parseDirectCommand(command: unknown): string[] | null {
  if (typeof command !== "string" || /[\r\n]/.test(command)) return null;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_LENGTH) return null;
  const tokens = tokenize(trimmed);
  if (!tokens) return null;
  let index = 0;
  while (index < tokens.length && ENV_ASSIGNMENT.test(tokens[index])) index += 1;
  const words = tokens.slice(index);
  if (words.length === 0) return null;
  if (words.some((token) => HELP_TOKENS.has(token))) return null;
  return words;
}

// Accept a bare executable name or a safe path whose basename matches. Paths
// with `..`, `.` segments, or shell metacharacters are rejected so a name in a
// log or argument cannot impersonate the tool binary.
export function isNamedExecutable(token: string, names: readonly string[]): boolean {
  if (names.includes(token)) return true;
  const normalized = token.replaceAll("\\", "/");
  if (!normalized.includes("/")) return false;
  if (normalized.startsWith("../") || normalized.includes("/../")) return false;
  if (!/^[A-Za-z0-9._+@/-]+$/.test(normalized)) return false;
  const parts = normalized.split("/").filter((part) => part !== "");
  if (parts.length === 0 || parts.some((part) => part === "." || part === "..")) return false;
  return names.includes(parts[parts.length - 1]);
}
