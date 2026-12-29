const MAX_COMMAND_LENGTH = 4096;

export function tokenizeSimpleCommand(command: string): string[] | null {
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

const TOOL_LAUNCHERS = new Set(["uv", "poetry", "pdm", "pipenv", "pipx"]);
const PYTHON_BINARY = /^(?:python(?:\d+(?:\.\d+)?)?)$/;

export function safeExecutablePath(token: string): string | null {
  const normalized = token.replaceAll("\\", "/");
  if (normalized.startsWith("./") || normalized.startsWith("../") || normalized.includes("/../")) return null;
  if (!/^[A-Za-z0-9._+@/-]+$/.test(normalized)) return null;
  const parts = normalized.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  return parts[parts.length - 1];
}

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
  if (typeof command !== "string") return null;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_LENGTH || /[\r\n]/.test(trimmed)) return null;
  const tokens = tokenizeSimpleCommand(trimmed);
  if (!tokens) return null;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) return null;
  if (tokens.some((token) => ["-h", "--help", "--version", "-V"].includes(token))) return null;
  const index = findPytestIndex(tokens);
  if (index === null) return null;
  return { tokens, args: tokens.slice(index + 1) };
}
