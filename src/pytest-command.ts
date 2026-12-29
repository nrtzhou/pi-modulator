import { parseSimpleCommand, safeExecutablePath } from "./shell-command.ts";

const TOOL_LAUNCHERS = new Set(["uv", "poetry", "pdm", "pipenv", "pipx"]);
const PYTHON_BINARY = /^(?:python(?:\d+(?:\.\d+)?)?)$/;

function isPytestBinary(token: string): boolean {
  if (token === "pytest") return true;
  if (!token.includes("/") && !token.includes("\\")) return false;
  return safeExecutablePath(token) === "pytest";
}

function isPythonBinary(token: string): boolean {
  if (PYTHON_BINARY.test(token)) return true;
  if (!token.includes("/") && !token.includes("\\")) return false;
  const base = safeExecutablePath(token);
  return base !== null && PYTHON_BINARY.test(base);
}

function findPytestIndex(tokens: string[]): number | null {
  if (tokens.length === 0) return null;
  const head = tokens[0];
  if (isPytestBinary(head)) return 0;
  if (TOOL_LAUNCHERS.has(head) && tokens[1] === "run") {
    const offset = tokens[2] === "--" ? 3 : 2;
    return isPytestBinary(tokens[offset] ?? "") ? offset : null;
  }
  if (isPythonBinary(head)) {
    let index = 1;
    while (index < tokens.length && /^-[bBdEIOPqRsSuvx]+$/.test(tokens[index])) index += 1;
    if (tokens[index] === "-m" && isPytestBinary(tokens[index + 1] ?? "")) return index + 1;
  }
  return null;
}

export interface DirectPytestInvocation {
  tokens: string[];
  args: string[];
}

export function parseDirectPytestCommand(command: unknown): DirectPytestInvocation | null {
  const tokens = parseSimpleCommand(command);
  if (!tokens) return null;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) return null;
  if (tokens.some((token) => ["-h", "--help", "--version", "-V"].includes(token))) return null;
  const index = findPytestIndex(tokens);
  if (index === null) return null;
  return { tokens, args: tokens.slice(index + 1) };
}
