import type { ContentBlock } from "./types.ts";

// Pi host success messages are the only proof that a built-in edit/write
// actually succeeded. Keep the exact wording in one place so every rule
// shares the same contract.

export function firstTextBlock(contentBlocks: readonly ContentBlock[]): string | null {
  const first = contentBlocks[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  return first.text;
}

export function isSuccessfulEditText(text: string | null, editCount: number, rawPath: string): boolean {
  return text === `Successfully replaced ${editCount} block(s) in ${rawPath}.`;
}

export function isSuccessfulWriteText(text: string | null, rawPath: string): boolean {
  return text === `Successfully wrote to ${rawPath}`;
}
