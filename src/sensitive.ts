import type { ContentBlock } from "./types.ts";

const SENSITIVE_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\b(?:AKIA|ASIA|AIDA|AROA)[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bsk_(?:live|test)_[A-Za-z0-9]{10,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/i,
  /\b(?:postgres(?:ql)?|mysql|mongodb|redis|amqp):\/\/[^:\s/]+:[^@\s/]+@/i,
  /(?:^|[^A-Za-z0-9_])(?:api[_-]?key|api[_-]?secret|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|secret|token|passwd|password)\s*[:=]\s*['"]?[A-Za-z0-9_\-./+]{16,}['"]?/i,
];

const REDACTION_MARKER = /\[REDACTED\]|<redacted>|\[redacted\]|\*\*\*REDACTED\*\*\*/i;

export function containsSensitiveText(text: string): boolean {
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(text));
}

export function isSafeContentBlocks(blocks: ContentBlock[]): boolean {
  if (!Array.isArray(blocks) || blocks.length === 0) return false;
  for (const block of blocks) {
    if (block.type !== "text" || typeof block.text !== "string") return false;
    if (containsSensitiveText(block.text) || REDACTION_MARKER.test(block.text)) return false;
  }
  return true;
}
