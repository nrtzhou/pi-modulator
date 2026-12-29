import { safeExecutablePath, tokenizeSimpleCommand } from "./shell-command.ts";

const MAX_COMMAND_LENGTH = 4096;
const HELP_TOKENS = new Set(["-h", "--help", "--version", "-V"]);
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

// Tokenize a single direct stack command without shell operators, expansions
// or globs. Leading environment assignments are stripped so `MIX_ENV=test mix
// ...` remains one direct invocation. Help/version flags are rejected for all
// command families because usage output is not diagnostic evidence.
export function parseStackCommand(command: unknown): string[] | null {
  if (typeof command !== "string" || /[\r\n]/.test(command)) return null;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_LENGTH) return null;
  const tokens = tokenizeSimpleCommand(trimmed);
  if (!tokens) return null;
  let index = 0;
  while (index < tokens.length && ENV_ASSIGNMENT.test(tokens[index])) index += 1;
  const words = tokens.slice(index);
  if (words.length === 0) return null;
  if (words.some((token) => HELP_TOKENS.has(token))) return null;
  return words;
}

// Accept a bare executable name or a safe relative path whose basename
// matches. Absolute paths, `..`/`.` segments and shell metacharacters are
// rejected so a name in a log or argument cannot impersonate the tool binary.
export function isStackExecutable(token: string, names: readonly string[]): boolean {
  if (names.includes(token)) return true;
  if (!token.includes("/") && !token.includes("\\")) return false;
  const base = safeExecutablePath(token);
  return base !== null && names.includes(base);
}
