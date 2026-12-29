import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { isNamedExecutable, parseDirectCommand } from "./direct-command.ts";

const UNCHECKED_HEADER = /^Unchecked dependencies for environment [\w-]+:$/;
const DEPENDENCY_ENTRY = /^\* [\w-]+ \([^\r\n]{1,256}\)$/;
const LOCK_MISMATCH = /^[ \t]+lock mismatch: the dependency is out of date\./;
const MIX_MISSING_TEST_PATH =
  /^(?:\*\* \(Mix\) )?Paths given to "mix test" did not match any directory\/file: ((?:\.\/)?(?:apps\/[\w-]+\/)?test\/(?:[\w-]+\/)*[\w-]+_test\.exs(?::\d+)?)$/m;

export interface MixCommand {
  tokens: string[];
  task: string;
  args: string[];
}

export function parseMixCommand(command: unknown): MixCommand | null {
  const tokens = parseDirectCommand(command);
  if (!tokens) return null;
  if (!isNamedExecutable(tokens[0], ["mix", "mix.bat"])) return null;
  const task = tokens[1];
  if (!task || task.startsWith("-")) return null;
  return { tokens, task, args: tokens.slice(2) };
}

// Only a concrete dependency line immediately followed by its lock-mismatch
// line counts. A dependency that is merely not downloaded is a different
// diagnosis and must not activate this rule.
export function isMixLockMismatchOutput(text: unknown): boolean {
  const cleaned = normalizeDiagnosticText(text);
  if (cleaned === null) return false;
  let inReport = false;
  let dependency = false;
  for (const line of cleaned.split("\n")) {
    if (UNCHECKED_HEADER.test(line)) inReport = true;
    else if (!/^(?:\* |[ \t])/.test(line)) inReport = false;
    if (inReport && dependency && LOCK_MISMATCH.test(line)) return true;
    dependency = inReport && DEPENDENCY_ENTRY.test(line);
  }
  return false;
}

export function extractMixMissingTestPath(text: unknown): string | null {
  const cleaned = normalizeDiagnosticText(text);
  if (cleaned === null) return null;
  const match = MIX_MISSING_TEST_PATH.exec(cleaned);
  return match ? match[1] : null;
}

export interface MixTestSinglePath {
  tokens: string[];
  path: string;
}

// `mix test` must carry exactly one literal path and no tags or extra files.
export function parseMixTestSinglePath(command: unknown): MixTestSinglePath | null {
  const parsed = parseMixCommand(command);
  if (!parsed || parsed.task !== "test") return null;
  if (parsed.args.length !== 1) return null;
  const path = parsed.args[0];
  if (path.length === 0 || path.startsWith("-")) return null;
  return { tokens: parsed.tokens, path };
}
