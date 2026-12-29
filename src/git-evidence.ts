import type { VerifiedTurn } from "./types.ts";
import { isPlainObject } from "./json.ts";
import { parseStackCommand } from "./stack-command.ts";
import { normalizeDiagnosticText } from "./diagnostic-text.ts";

export interface GitSuccessEvidence {
  words: string[];
  output: string;
}

// Successful Git rules only use one directly executed built-in bash command
// with a trusted zero host exit code and complete native output.
export function gitSuccessEvidence(result: VerifiedTurn, verb: string): GitSuccessEvidence | null {
  if (result.toolName !== "bash" || result.isError !== false) return null;
  if (result.exitCode !== 0) return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const words = parseStackCommand(result.input.command);
  if (!words || words.length < 2) return null;
  if (words[0] !== "git" || words[1] !== verb) return null;
  const output = normalizeDiagnosticText(result.bashOutput);
  if (output === null) return null;
  return { words, output };
}

// Direct simple read-only Git inspection commands that cannot change the
// working tree or index. Their output is not interpreted for history updates.
export function isKnownReadOnlyGitCommand(words: string[]): boolean {
  if (words.length < 2 || words[0] !== "git") return false;
  if (words[1] === "status") return true;
  if (words[1] === "diff") return true;
  return false;
}
