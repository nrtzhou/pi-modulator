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

export function parseSimpleCommand(command: unknown): string[] | null {
  if (typeof command !== "string") return null;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_LENGTH || /[\r\n]/.test(trimmed)) return null;
  return tokenizeSimpleCommand(trimmed);
}

export function safeExecutablePath(token: string): string | null {
  const normalized = token.replaceAll("\\", "/");
  if (normalized.startsWith("./") || normalized.startsWith("../") || normalized.includes("/../")) return null;
  if (!/^[A-Za-z0-9._+@/-]+$/.test(normalized)) return null;
  const parts = normalized.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  return parts[parts.length - 1];
}
