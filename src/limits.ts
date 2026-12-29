export const MAX_HINT_BYTES = 256;
export const MAX_DRAFT_BYTES = 16 * 1024;

const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

export function isHintWithinLimit(hint: string): boolean {
  return utf8ByteLength(hint) <= MAX_HINT_BYTES;
}

export function serializedByteLength(value: unknown): number | undefined {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return undefined;
  }
  if (typeof serialized !== "string") return undefined;
  return utf8ByteLength(serialized);
}

export function isDraftWithinLimit(draft: unknown): boolean {
  const bytes = serializedByteLength(draft);
  return bytes !== undefined && bytes <= MAX_DRAFT_BYTES;
}
