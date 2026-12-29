import type { VerifiedTurn } from "./types.ts";
import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { isPlainObject } from "./json.ts";
import { parseStackCommand } from "./stack-command.ts";

const EXTRA_HELP_FLAGS = new Set(["-help", "-version"]);

export interface BashDiagnosticEvidence {
  words: string[];
  output: string;
}

// A command diagnostic needs a single directly executed bash invocation, a
// trusted non-zero host exit code and complete native text from that call.
export function bashDiagnosticEvidence(result: VerifiedTurn): BashDiagnosticEvidence | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || !Number.isInteger(result.exitCode) || result.exitCode <= 0) return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const words = parseStackCommand(result.input.command);
  if (!words || words.some((token) => EXTRA_HELP_FLAGS.has(token))) return null;
  const output = normalizeDiagnosticText(result.bashOutput);
  if (output === null) return null;
  return { words, output };
}
