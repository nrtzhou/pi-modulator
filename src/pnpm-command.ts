import { isToolExecutable } from "./direct-command.ts";

// Shared pnpm invocation parsing for F07 and F08. Only literal pnpm commands
// with bounded leading options are accepted; unknown options stay silent.
const VALUE_OPTIONS = new Set(["-C", "--dir", "-F", "--filter"]);
const FLAG_OPTIONS = new Set(["-r", "--recursive"]);

export interface PnpmInvocation {
  action: string;
  args: string[];
}

function afterPnpmOptions(args: string[]): string[] | null {
  let index = 0;
  while (index < args.length && args[index].startsWith("-")) {
    const raw = args[index];
    const equals = raw.indexOf("=");
    const name = equals >= 0 ? raw.slice(0, equals) : raw;
    const inlineValue = equals >= 0 ? raw.slice(equals + 1) : undefined;
    if (VALUE_OPTIONS.has(name)) {
      if (inlineValue === "") return null;
      if (inlineValue === undefined) {
        const next = args[index + 1];
        if (!next || next.startsWith("-")) return null;
        index += 2;
      } else {
        index += 1;
      }
    } else if (FLAG_OPTIONS.has(name)) {
      if (inlineValue !== undefined) return null;
      index += 1;
    } else {
      return null;
    }
  }
  return args.slice(index);
}

export function parsePnpmInvocation(tokens: string[]): PnpmInvocation | null {
  if (tokens.length === 0 || !isToolExecutable(tokens[0], "pnpm")) return null;
  const rest = afterPnpmOptions(tokens.slice(1));
  if (!rest || rest.length === 0) return null;
  return { action: rest[0], args: rest.slice(1) };
}
