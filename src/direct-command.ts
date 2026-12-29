import { parseSimpleCommand, safeExecutablePath } from "./shell-command.ts";

// Direct command parsing for F04-F08 stack diagnostics. Reuses the shared
// shell tokenizer; leading environment assignments and help/version flips stay
// silent because they are not a plain literal invocation of the tool.
export function executableBase(token: string): string | null {
  return safeExecutablePath(token);
}

export function isToolExecutable(token: string, name: string): boolean {
  return executableBase(token) === name;
}

export function parseDirectCommand(command: unknown): string[] | null {
  const tokens = parseSimpleCommand(command);
  if (!tokens) return null;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) return null;
  if (tokens.some((token) => ["-h", "--help", "--version", "-V"].includes(token))) return null;
  return tokens;
}

const PYTHON_LAUNCHERS = new Set(["uv", "poetry", "pdm", "pipenv", "pipx"]);
const PYTHON_BINARY = /^(?:python(?:\d+(?:\.\d+)?)?)$/;

function isTargetBinary(token: string, target: string): boolean {
  if (token === target) return true;
  if (!token.includes("/") && !token.includes("\\")) return false;
  return executableBase(token) === target;
}

function isPythonBinary(token: string): boolean {
  if (PYTHON_BINARY.test(token)) return true;
  if (!token.includes("/") && !token.includes("\\")) return false;
  const base = executableBase(token);
  return base !== null && PYTHON_BINARY.test(base);
}

function findToolArgs(tokens: string[], target: string): string[] | null {
  if (tokens.length === 0) return null;
  const head = tokens[0];
  const base = executableBase(head);
  if (base !== null && PYTHON_LAUNCHERS.has(base)) {
    if (tokens[1] !== "run") return null;
    const offset = tokens[2] === "--" ? 3 : 2;
    return findToolArgs(tokens.slice(offset), target);
  }
  if (isTargetBinary(head, target)) return tokens.slice(1);
  if (isPythonBinary(head)) {
    let index = 1;
    while (index < tokens.length && /^-[bBdEIOPqRsSuvx]+$/.test(tokens[index])) index += 1;
    if (tokens[index] === "-m" && isTargetBinary(tokens[index + 1] ?? "", target)) {
      return tokens.slice(index + 2);
    }
  }
  return null;
}

export function findPythonToolArgs(tokens: string[], target: string): string[] | null {
  return findToolArgs(tokens, target);
}
