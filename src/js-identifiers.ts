import { containsSensitiveText } from "./sensitive.ts";

// Hint templates may only interpolate validated, non-sensitive identifiers.
const SAFE_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
const SAFE_DOTTED_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/;

export function safeIdentifier(value: unknown): string | null {
  if (typeof value !== "string" || !SAFE_IDENTIFIER.test(value)) return null;
  if (containsSensitiveText(value)) return null;
  return value;
}

export function safeDottedIdentifier(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return null;
  if (!SAFE_DOTTED_IDENTIFIER.test(value)) return null;
  if (containsSensitiveText(value)) return null;
  return value;
}

export function safeReceiver(value: string): string | null {
  if (value.length === 0 || value.length > 64) return null;
  const parts = value.split(".");
  if (parts.length === 0 || parts.length > 4) return null;
  const safe: string[] = [];
  for (const part of parts) {
    const token = safeIdentifier(part);
    if (token === null) return null;
    safe.push(token);
  }
  return safe.join(".");
}
