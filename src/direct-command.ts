import { safeExecutablePath } from "./shell-command.ts";
import { isStackExecutable } from "./stack-command.ts";

// Python tool lookup shared by F04 and F05; commands arrive after the shared
// bash evidence check (single direct literal invocation, no help/version).
export function isToolExecutable(token: string, name: string): boolean {
  return isStackExecutable(token, [name]);
}

const PYTHON_LAUNCHERS = new Set(["uv", "poetry", "pdm", "pipenv", "pipx"]);
const PYTHON_BINARY = /^(?:python(?:\d+(?:\.\d+)?)?)$/;

function isPythonBinary(token: string): boolean {
  if (PYTHON_BINARY.test(token)) return true;
  if (!token.includes("/") && !token.includes("\\")) return false;
  const base = safeExecutablePath(token);
  return base !== null && PYTHON_BINARY.test(base);
}

function findToolArgs(tokens: string[], target: string): string[] | null {
  if (tokens.length === 0) return null;
  const head = tokens[0];
  const base = safeExecutablePath(head);
  if (base !== null && PYTHON_LAUNCHERS.has(base)) {
    if (tokens[1] !== "run") return null;
    const offset = tokens[2] === "--" ? 3 : 2;
    return findToolArgs(tokens.slice(offset), target);
  }
  if (isStackExecutable(head, [target])) return tokens.slice(1);
  if (isPythonBinary(head)) {
    let index = 1;
    while (index < tokens.length && /^-[bBdEIOPqRsSuvx]+$/.test(tokens[index])) index += 1;
    if (tokens[index] === "-m" && isStackExecutable(tokens[index + 1] ?? "", [target])) {
      return tokens.slice(index + 2);
    }
  }
  return null;
}

export function findPythonToolArgs(tokens: string[], target: string): string[] | null {
  return findToolArgs(tokens, target);
}
