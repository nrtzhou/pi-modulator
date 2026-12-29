// Direct command parsing shared by F04-F08 stack diagnostics.
// Independent implementation; accepts only one literal command without shell
// pipes, redirections, expansions or compound separators.
const MAX_COMMAND_LENGTH = 4096;

function tokenizeSimpleCommand(command: string): string[] | null {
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

function safeExecutablePath(token: string): string | null {
  const normalized = token.replaceAll("\\", "/");
  if (normalized.startsWith("./") || normalized.startsWith("../") || normalized.includes("/../")) return null;
  if (!/^[A-Za-z0-9._+@/-]+$/.test(normalized)) return null;
  const parts = normalized.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  return parts[parts.length - 1] ?? null;
}

export function executableBase(token: string): string | null {
  return safeExecutablePath(token);
}

export function isToolExecutable(token: string, name: string): boolean {
  return executableBase(token) === name;
}

export function parseDirectCommand(command: unknown): string[] | null {
  if (typeof command !== "string") return null;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_LENGTH || /[\r\n]/.test(trimmed)) return null;
  const tokens = tokenizeSimpleCommand(trimmed);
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
