import { containsSensitiveText } from "./sensitive.ts";

// Conservative relative-path rules shared by path-based recovery hints.
// Reject traversal, hidden, sensitive, control-character, and unusual path
// forms so hints only ever echo a bounded, safe relative location.
const MAX_RELATIVE_PATH_LENGTH = 160;
const SAFE_SEGMENT = /^[A-Za-z0-9_@+][A-Za-z0-9._@+-]*$/;
const SENSITIVE_SEGMENT =
  /(?:^|[._-])(?:secret|secrets|credential|credentials|passwd|private[_-]?key|api[_-]?key|id_rsa|id_ed25519|token)(?:[._-]|$)/i;
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/;

export interface RelativePathPolicy {
  maxLength?: number;
  maxDepth?: number;
  allowHiddenSegments?: boolean;
  allowSensitiveText?: boolean;
  enforceSegmentCharset?: boolean;
}

// Single path-validation source of truth. The default policy is conservative
// for anything that may be echoed; callers matching internal read evidence can
// relax named checks explicitly while keeping traversal/absolute/control rules.
export function normalizeSafeRelativePath(value: unknown, policy: RelativePathPolicy = {}): string | null {
  const maxLength = policy.maxLength ?? MAX_RELATIVE_PATH_LENGTH;
  const maxDepth = policy.maxDepth ?? Number.POSITIVE_INFINITY;
  const allowHiddenSegments = policy.allowHiddenSegments ?? false;
  const allowSensitiveText = policy.allowSensitiveText ?? false;
  const enforceSegmentCharset = policy.enforceSegmentCharset ?? true;
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > maxLength) return null;
  if (value !== value.trim()) return null;
  if (value.includes("\\") || CONTROL_CHAR.test(value)) return null;
  let normalized = value;
  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  if (normalized.length === 0 || normalized.startsWith("/")) return null;
  const segments = normalized.split("/");
  if (segments.length > maxDepth) return null;
  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") return null;
    if (!allowHiddenSegments && segment.startsWith(".")) return null;
    if (enforceSegmentCharset && !SAFE_SEGMENT.test(segment)) return null;
    if (!allowSensitiveText && SENSITIVE_SEGMENT.test(segment)) return null;
  }
  if (!allowSensitiveText && containsSensitiveText(normalized)) return null;
  return normalized;
}

export function normalizeCwd(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || CONTROL_CHAR.test(value)) return null;
  if (!value.startsWith("/")) return null;
  return value.length > 1 && value.endsWith("/") ? value.slice(0, -1) : value;
}
