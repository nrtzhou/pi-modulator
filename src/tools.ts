import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { canonicalJson, isPlainObject, type JsonObject } from "./json.ts";
import type { ContentBlock, ToolObservation } from "./types.ts";

export function isBuiltinTool(pi: ExtensionAPI, name: string): boolean {
  const tools = pi.getAllTools();
  if (!Array.isArray(tools)) return false;
  const matches = tools.filter((tool) => tool && tool.name === name);
  if (matches.length !== 1) return false;
  const source = matches[0].sourceInfo;
  return source?.source === "builtin" && source?.path === `builtin:${name}`;
}

export function parseContentBlocks(value: unknown): ContentBlock[] | null {
  if (!Array.isArray(value)) return null;
  const blocks: ContentBlock[] = [];
  for (const block of value) {
    if (!isPlainObject(block) || typeof block.type !== "string") return null;
    blocks.push(block as ContentBlock);
  }
  return blocks;
}

export function parseTextBlocks(value: unknown): ContentBlock[] | null {
  const blocks = parseContentBlocks(value);
  if (!blocks) return null;
  for (const block of blocks) {
    if (block.type !== "text" || typeof block.text !== "string") return null;
  }
  return blocks;
}

export function extractExitCode(structured: unknown): number | undefined {
  if (!isPlainObject(structured)) return undefined;
  const code = structured.exit_code;
  return typeof code === "number" && Number.isInteger(code) ? code : undefined;
}

export function expectedBashText(structured: unknown): { output: string; exitCode: number; text: string } | undefined {
  if (!isPlainObject(structured)) return undefined;
  const output = structured.output;
  const exitCode = structured.exit_code;
  if (typeof output !== "string" || typeof exitCode !== "number" || !Number.isInteger(exitCode)) return undefined;
  if (exitCode === 0) {
    return { output, exitCode, text: output === "" ? "(no output)" : output };
  }
  const base = output === "" ? "(no output)" : output;
  return { output, exitCode, text: `${base}\n\nCommand exited with code ${exitCode}` };
}

function hasUnsafeFlagObject(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  if (
    value.truncated === true ||
    value.redacted === true ||
    value.compressed === true ||
    value.omitted === true ||
    value.cancelled === true ||
    value.canceled === true ||
    value.aborted === true ||
    value.timedOut === true ||
    value.timed_out === true
  ) {
    return true;
  }
  if (isPlainObject(value.truncation) && value.truncation.truncated === true) return true;
  if (typeof value.fullOutputPath === "string" && value.fullOutputPath.length > 0) return true;
  if (value.redaction !== undefined && value.redaction !== null) return true;
  if (value.compression !== undefined && value.compression !== null) return true;
  return false;
}

export function hasUnsafeResultFlags(details: unknown, structured: unknown, extra?: unknown): boolean {
  return hasUnsafeFlagObject(details) || hasUnsafeFlagObject(structured) || hasUnsafeFlagObject(extra);
}

const TRUNCATION_MARKER = /\[Showing (?:lines|last) [^\]]*\]/;
const REDACTION_MARKER = /\[REDACTED\]|<redacted>|\[redacted\]|\*\*\*REDACTED\*\*\*/i;

export function hasUnsafeTextMarkers(text: string): boolean {
  return TRUNCATION_MARKER.test(text) || REDACTION_MARKER.test(text);
}

// Verify the first block is Pi's native bash rendering from structured output.
// Extra text blocks may only be pure appends by other handlers; they are preserved
// unchanged and never analyzed. Any unknown rewrite of the native block is rejected.
export function verifyBashNativeText(
  observation: ToolObservation,
): { output: string; exitCode: number } | null {
  if (observation.toolName !== "bash") return null;
  const expected = expectedBashText(observation.structured);
  if (!expected) return null;
  const first = observation.content[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  if (first.text !== expected.text) return null;
  return { output: expected.output, exitCode: expected.exitCode };
}

// Verify Pi's native rendering of a host-killed timeout: no structured exit code,
// an explicit input timeout, and the matching trailing status line appended by the host.
export function verifyBashTimeoutText(
  observation: ToolObservation,
): { output: string; timeoutSeconds: number } | null {
  if (observation.toolName !== "bash" || observation.isError !== true) return null;
  if (observation.structured !== undefined) return null;
  if (!isPlainObject(observation.input)) return null;
  if (typeof observation.input.command !== "string") return null;
  const timeout = observation.input.timeout;
  if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0) return null;
  const first = observation.content[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") return null;
  const status = `Command timed out after ${timeout} seconds`;
  if (first.text === status) return { output: "", timeoutSeconds: timeout };
  const suffix = `\n\n${status}`;
  if (!first.text.endsWith(suffix)) return null;
  const output = first.text.slice(0, first.text.length - suffix.length);
  if (output.length === 0) return null;
  return { output, timeoutSeconds: timeout };
}

export function verifyObservedPrefix(
  observed: ContentBlock[],
  finalValue: unknown,
): ContentBlock[] | null {
  const final = parseTextBlocks(finalValue);
  if (!final || observed.length === 0 || final.length < observed.length) return null;
  for (const block of observed) {
    if (block.type !== "text" || typeof block.text !== "string") return null;
  }
  for (let index = 0; index < observed.length; index += 1) {
    if (!canonicalBlockEqual(observed[index], final[index])) return null;
  }
  return final;
}

function canonicalBlockEqual(a: JsonObject, b: JsonObject): boolean {
  const left = canonicalJson(a);
  const right = canonicalJson(b);
  return left !== undefined && right !== undefined && left === right;
}
