import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { containsSensitiveText } from "../sensitive.ts";
import { STACK_EDIT_PRIORITY } from "../stack-edit-evidence.ts";
import { collectSeenFiles, findSeenFile } from "../esm-import-evidence.ts";
import { directoryOf, pathInDirectory } from "../generated-code.ts";
import { verifiedToolingEdit } from "../tooling-config-evidence.ts";

// Upstream ID: terraform / terraform-address (independent implementation).
export const E36_RULE_ID = "E36";
export const E36_UPSTREAM_ID = "terraform-address";
export const E36_PRIORITY = STACK_EDIT_PRIORITY;

const TERRAFORM_PATH = /\.tf$/;
const HCL_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const TERRAFORM_LEADING_BLOCK =
  /^(?:terraform|locals|moved|removed|import|(?:module|provider|variable|output)\s+"[A-Za-z0-9_-]+"|(?:resource|data)\s+"[A-Za-z0-9_-]+"\s+"[A-Za-z0-9_-]+")\s*\{/;

function normalizeHcl(text: string): string {
  const withoutBom = text.startsWith("\uFEFF") ? text.slice(1) : text;
  return withoutBom.replace(/\r\n?/g, "\n");
}

// Mask comments while preserving newlines and quoted strings so line-anchored
// declarations are not confused by comments or heredocs.
function maskHclComments(text: string): string | null {
  const source = normalizeHcl(text);
  let output = "";
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '"') {
      output += char;
      index += 1;
      let closed = false;
      while (index < source.length) {
        const current = source[index];
        if (current === "\\") {
          output += current;
          index += 1;
          if (index < source.length) {
            output += source[index];
            index += 1;
          }
          continue;
        }
        if (current === '"') {
          output += current;
          index += 1;
          closed = true;
          break;
        }
        if (current === "\n") return null;
        output += current;
        index += 1;
      }
      if (!closed) return null;
      continue;
    }
    if (char === "#" || (char === "/" && next === "/")) {
      while (index < source.length && source[index] !== "\n") {
        output += " ";
        index += 1;
      }
      continue;
    }
    if (char === "/" && next === "*") {
      output += "  ";
      index += 2;
      let closed = false;
      while (index < source.length) {
        if (source[index] === "*" && source[index + 1] === "/") {
          output += "  ";
          index += 2;
          closed = true;
          break;
        }
        output += source[index] === "\n" ? "\n" : " ";
        index += 1;
      }
      if (!closed) return null;
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

function isTerraformConfiguration(masked: string): boolean {
  return TERRAFORM_LEADING_BLOCK.test(masked.trimStart());
}

function extractResources(masked: string): Set<string> {
  const addresses = new Set<string>();
  const pattern = /^[ \t]*resource[ \t]+"([A-Za-z0-9_-]+)"[ \t]+"([A-Za-z0-9_-]+)"[ \t]*\{/gm;
  for (const match of masked.matchAll(pattern)) {
    const type = match[1];
    const name = match[2];
    if (!HCL_IDENTIFIER.test(type) || !HCL_IDENTIFIER.test(name)) continue;
    if (containsSensitiveText(type) || containsSensitiveText(name)) continue;
    addresses.add(`${type}.${name}`);
  }
  return addresses;
}

function findClosingBrace(text: string, openIndex: number): number {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      index += 1;
      while (index < text.length) {
        if (text[index] === "\\") {
          index += 2;
          continue;
        }
        if (text[index] === '"') break;
        if (text[index] === "\n") return -1;
        index += 1;
      }
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function blankHclStrings(masked: string): string {
  let output = "";
  let index = 0;
  while (index < masked.length) {
    const char = masked[index];
    if (char !== '"') {
      output += char;
      index += 1;
      continue;
    }
    output += " ";
    index += 1;
    while (index < masked.length) {
      const current = masked[index];
      if (current === "\\") {
        output += "  ";
        index += 2;
        continue;
      }
      if (current === '"') {
        output += " ";
        index += 1;
        break;
      }
      output += current === "\n" ? "\n" : " ";
      index += 1;
    }
  }
  return output;
}

function extractAccountedAddresses(masked: string): Set<string> {
  const accounted = new Set<string>();
  const blocks = /^[ \t]*(?:moved|removed)[ \t]*\{/gm;
  const bodyText = blankHclStrings(masked);
  for (const match of bodyText.matchAll(blocks)) {
    const openIndex = match.index + match[0].length - 1;
    const closeIndex = findClosingBrace(bodyText, openIndex);
    if (closeIndex < 0) continue;
    const body = bodyText.slice(openIndex + 1, closeIndex);
    const fromPattern =
      /(?:^|[\s{])from[ \t]*=[ \t]*([A-Za-z_][A-Za-z0-9_-]{0,63}\.[A-Za-z_][A-Za-z0-9_-]{0,63})(?=[\s}]|$)/g;
    for (const fromMatch of body.matchAll(fromPattern)) accounted.add(fromMatch[1]);
  }
  return accounted;
}

export function evaluateTerraformAddress(result: VerifiedTurn): Candidate | null {
  const edit = verifiedToolingEdit(result);
  if (!edit || !TERRAFORM_PATH.test(edit.path)) return null;

  const rawBefore = normalizeHcl(edit.before);
  const rawAfter = normalizeHcl(edit.after);
  if (rawBefore.includes("<<") || rawAfter.includes("<<")) return null;
  const maskedBefore = maskHclComments(rawBefore);
  const maskedAfter = maskHclComments(rawAfter);
  if (maskedBefore === null || maskedAfter === null) return null;
  if (!isTerraformConfiguration(maskedBefore)) return null;
  if (maskedAfter.trim().length > 0 && !isTerraformConfiguration(maskedAfter)) return null;

  const directory = directoryOf(edit.path);
  if (findSeenFile(collectSeenFiles(result), pathInDirectory("terragrunt.hcl", directory))) return null;

  const priorAddresses = extractResources(maskedBefore);
  if (priorAddresses.size === 0) return null;
  const currentAddresses = extractResources(maskedAfter);
  const accounted = extractAccountedAddresses(maskedAfter);
  const disappeared = [...priorAddresses]
    .filter((address) => !currentAddresses.has(address) && !accounted.has(address))
    .sort();
  if (disappeared.length === 0) return null;

  const first = disappeared[0];
  const extra = disappeared.length > 1 ? ` 等 ${disappeared.length} 个` : "";
  const hint = `${SOURCE_LABEL} 本次编辑后 ${edit.path} 不再出现资源地址 ${first}${extra}，且该文件未见匹配的 moved/removed 声明；请核对模块内迁移声明与计划，不推断必然销毁。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E36_RULE_ID,
    upstreamId: E36_UPSTREAM_ID,
    priority: E36_PRIORITY,
    factKey: `${E36_RULE_ID}:${E36_UPSTREAM_ID}:${JSON.stringify([
      edit.path,
      first,
      disappeared.length,
      edit.change.firstChangedLine,
    ])}`,
    hint,
  };
}
