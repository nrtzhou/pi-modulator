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

function jsToolWords(tokens: string[]): string[] {
  const [tool, sub] = tokens;
  if (tool === "npx") return tokens.slice(sub === "--no-install" ? 2 : 1);
  if (tool === "bunx") return tokens.slice(1);
  if (["pnpm", "yarn", "bun", "npm"].includes(tool) && sub === "exec") {
    return tokens.slice(tokens[2] === "--" ? 3 : 2);
  }
  if (tool === "pnpm" || tool === "yarn") return tokens.slice(1);
  return tokens;
}

function parseDirectTokens(command: unknown): string[] | null {
  if (typeof command !== "string") return null;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND_LENGTH || /[\r\n]/.test(trimmed)) return null;
  const tokens = tokenizeSimpleCommand(trimmed);
  if (!tokens) return null;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) return null;
  if (tokens.some((token) => ["-h", "--help", "--version", "-V"].includes(token))) return null;
  return tokens;
}

export interface DirectNextCommand {
  tokens: string[];
  action: "dev" | "build";
}

export function parseDirectNextCommand(command: unknown): DirectNextCommand | null {
  const tokens = parseDirectTokens(command);
  if (!tokens) return null;
  const [bin, action] = jsToolWords(tokens);
  if (bin !== "next" || (action !== "dev" && action !== "build")) return null;
  return { tokens, action };
}

export interface DirectExpoCheckCommand {
  tokens: string[];
  check: "install-check" | "doctor";
}

export function parseDirectExpoCheckCommand(command: unknown): DirectExpoCheckCommand | null {
  const tokens = parseDirectTokens(command);
  if (!tokens) return null;
  const [bin, action, ...args] = jsToolWords(tokens);
  if (bin === "expo-doctor") return { tokens, check: "doctor" };
  if (bin === "expo" && action === "install" && args.includes("--check")) {
    return { tokens, check: "install-check" };
  }
  return null;
}

export interface DirectFlutterAnalyzeCommand {
  tokens: string[];
  launcher: "flutter" | "dart" | "fvm";
}

export function parseDirectFlutterAnalyzeCommand(command: unknown): DirectFlutterAnalyzeCommand | null {
  const tokens = parseDirectTokens(command);
  if (!tokens) return null;
  const launcher = tokens[0] === "fvm" ? "fvm" : tokens[0] === "flutter" || tokens[0] === "dart" ? tokens[0] : null;
  if (launcher === null) return null;
  const [bin, sub] = tokens[0] === "fvm" ? tokens.slice(1) : tokens;
  if ((bin !== "flutter" && bin !== "dart") || sub !== "analyze") return null;
  return { tokens, launcher };
}
