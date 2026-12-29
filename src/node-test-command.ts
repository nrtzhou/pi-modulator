import { safeExecutablePath, tokenizeSimpleCommand } from "./pytest-command.ts";

const MAX_COMMAND_LENGTH = 4096;
const NODE_TEST_FILE = /^(?:\.\/)?[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*\.[cm]?[jt]sx?$/i;

function isNodeBinary(token: string): boolean {
  if (token === "node") return true;
  if (!token.includes("/") && !token.includes("\\")) return false;
  return safeExecutablePath(token) === "node";
}

export interface DirectNodeTestInvocation {
  tokens: string[];
  files: string[];
}

// Only a single direct `node --test` invocation with optional simple relative test files
// is accepted; flags, pipes, compound commands and dynamic arguments stay silent.
export function parseDirectNodeTestCommand(command: unknown): DirectNodeTestInvocation | null {
  if (typeof command !== "string") return null;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_LENGTH || /[\r\n]/.test(trimmed)) return null;
  const tokens = tokenizeSimpleCommand(trimmed);
  if (!tokens) return null;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) return null;
  if (tokens.some((token) => ["-h", "--help", "--version", "-v", "-V"].includes(token))) return null;
  if (tokens.length < 2 || !isNodeBinary(tokens[0]) || tokens[1] !== "--test") return null;
  const files = tokens.slice(2);
  for (const file of files) {
    if (!NODE_TEST_FILE.test(file)) return null;
  }
  return { tokens, files };
}
