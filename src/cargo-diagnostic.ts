import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { isNamedExecutable, parseDirectCommand } from "./direct-command.ts";

const CARGO_ACTIONS = new Set(["check", "test", "build", "clippy"]);
const LOCK_PATH = String.raw`(?:[^\r\n]{0,768}[\\/])?Cargo\.lock`;
const CARGO_LOCK_DRIFT = new RegExp(
  "^error: (?:cannot update the lock file " + LOCK_PATH + " because|the lock file " + LOCK_PATH +
    " needs to be updated but) --locked was passed to prevent this[ \\t]*$",
  "m",
);

export interface LockedCargoCommand {
  tokens: string[];
  action: string;
}

// Only Cargo's own --locked flag before the `--` delimiter counts. Options
// forwarded to a test binary or run target after `--` are not Cargo's lock mode.
export function parseLockedCargoCommand(command: unknown): LockedCargoCommand | null {
  const tokens = parseDirectCommand(command);
  if (!tokens) return null;
  if (!isNamedExecutable(tokens[0], ["cargo", "cargo.exe"])) return null;
  const delimiter = tokens.indexOf("--");
  const args = delimiter < 0 ? tokens.slice(1) : tokens.slice(1, delimiter);
  if (args.length > 0 && /^\+[\w.-]+$/.test(args[0])) args.shift();
  if (!args.includes("--locked")) return null;
  if (args[0] === "--locked") args.shift();
  const action = args[0];
  if (!action || !CARGO_ACTIONS.has(action)) return null;
  return { tokens, action };
}

export function isCargoLockDriftOutput(text: unknown): boolean {
  const cleaned = normalizeDiagnosticText(text);
  if (cleaned === null) return false;
  return CARGO_LOCK_DRIFT.test(cleaned);
}
