import type { VerifiedTurn } from "./types.ts";
import { isPlainObject } from "./json.ts";
import { parseSimpleCommand } from "./shell-command.ts";

const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const HELP_OR_VERSION_FLAGS = new Set(["-h", "--help", "-help", "--version", "-version", "-V"]);

export interface BashDiagnosticEvidence {
  words: string[];
  output: string;
}

function parseDirectCommand(command: unknown): string[] | null {
  const tokens = parseSimpleCommand(command);
  if (!tokens) return null;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) return null;
  if (tokens.some((token) => HELP_OR_VERSION_FLAGS.has(token))) return null;
  return tokens;
}

// A command diagnostic needs a single directly executed bash invocation, a
// trusted non-zero host exit code and complete native text from that call.
export function bashDiagnosticEvidence(result: VerifiedTurn): BashDiagnosticEvidence | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || !Number.isInteger(result.exitCode) || result.exitCode <= 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const words = parseDirectCommand(result.input.command);
  if (!words) return null;
  const output = result.bashOutput.replace(ANSI_ESCAPE, "").replace(/\r\n?/g, "\n");
  return { words, output };
}
