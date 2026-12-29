import { parseStackCommand } from "./stack-command.ts";

// Shared direct-command parsing for F18 next-client-hook,
// F19 expo-dependency-mismatch and F20 flutter-async-context
// (independent implementation).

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

export interface DirectNextCommand {
  tokens: string[];
  action: "dev" | "build";
}

export function parseDirectNextCommand(command: unknown): DirectNextCommand | null {
  const tokens = parseStackCommand(command);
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
  const tokens = parseStackCommand(command);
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
  const tokens = parseStackCommand(command);
  if (!tokens) return null;
  const launcher = tokens[0] === "fvm" ? "fvm" : tokens[0] === "flutter" || tokens[0] === "dart" ? tokens[0] : null;
  if (launcher === null) return null;
  const [bin, sub] = tokens[0] === "fvm" ? tokens.slice(1) : tokens;
  if ((bin !== "flutter" && bin !== "dart") || sub !== "analyze") return null;
  return { tokens, launcher };
}
