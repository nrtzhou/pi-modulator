const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

// Strip terminal control sequences and normalize line endings before matching
// fixed diagnostic lines. Returns null for non-string input.
export function normalizeDiagnosticText(text: unknown): string | null {
  if (typeof text !== "string") return null;
  return normalizeNewlines(text.replace(ANSI_ESCAPE, ""));
}
