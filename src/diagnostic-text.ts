const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;

// Strip terminal control sequences and normalize line endings before matching
// fixed diagnostic lines. Returns null for non-string input.
export function normalizeDiagnosticText(text: unknown): string | null {
  if (typeof text !== "string") return null;
  return text.replace(ANSI_ESCAPE, "").replace(/\r\n?/g, "\n");
}
