import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { isNamedExecutable, parseDirectCommand } from "./direct-command.ts";

const GO_ACTIONS = new Set(["build", "test", "vet", "list"]);
const GO_MODULE_DRIFT = /^go: updates to go\.mod needed\b/m;

export interface DirectGoCommand {
  tokens: string[];
  action: string;
}

export function parseGoDiagnosticCommand(command: unknown): DirectGoCommand | null {
  const tokens = parseDirectCommand(command);
  if (!tokens) return null;
  if (!isNamedExecutable(tokens[0], ["go"])) return null;
  const action = tokens[1];
  if (!action || !GO_ACTIONS.has(action)) return null;
  return { tokens, action };
}

export function isGoModuleDriftOutput(text: unknown): boolean {
  const cleaned = normalizeDiagnosticText(text);
  if (cleaned === null) return false;
  return GO_MODULE_DRIFT.test(cleaned);
}
