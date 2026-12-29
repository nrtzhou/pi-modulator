const MAX_COMMAND_LENGTH = 4096;

const HELP_OR_VERSION_FLAGS = new Set(["-h", "--help", "-help", "--version", "-version", "-V"]);

// Tokenize a single direct shell invocation without interpreting shell syntax.
// Shell operators, substitutions, redirections, globs and comments are rejected;
// single-quoted content stays literal and double quotes reject expansion.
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

// Parse a plain single-command invocation without shell expansion, leading
// environment assignments or help/version requests.
export function parseDirectCommand(command: unknown): string[] | null {
  if (typeof command !== "string") return null;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_LENGTH || /[\r\n]/.test(trimmed)) return null;
  const tokens = tokenizeSimpleCommand(trimmed);
  if (!tokens) return null;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) return null;
  if (tokens.some((token) => HELP_OR_VERSION_FLAGS.has(token))) return null;
  return tokens;
}
