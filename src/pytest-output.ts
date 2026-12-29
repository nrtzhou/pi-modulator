const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;

const USAGE_ERROR = /^\s*(?:ERROR:\s*)?usage:\s*pytest\b|^\s*pytest:\s*error:/im;
const CONTRADICTING_FAILURE = /\b[1-9]\d*\s+(?:passed|failed|errors?)\b|^\s*(?:FAILED|ERROR)\s+/im;
const EMPTY_SELECTION_PATTERNS = [
  /\bno tests ran\b/i,
  /\bno tests collected\b/i,
  /\bcollected\s+0\s+items?\b/i,
  /\b0\s+selected\b/i,
  /\b0\s+(?:items?|tests?)\s+collected\b/i,
  /\b\d+\s+deselected\s+in\s+[\d.]+s\b/i,
];

export function isPytestEmptySelectionOutput(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const cleaned = text.replace(ANSI_ESCAPE, "").replace(/\r\n?/g, "\n");
  if (cleaned.trim() === "") return false;
  if (USAGE_ERROR.test(cleaned) || CONTRADICTING_FAILURE.test(cleaned)) return false;
  return EMPTY_SELECTION_PATTERNS.some((pattern) => pattern.test(cleaned));
}
