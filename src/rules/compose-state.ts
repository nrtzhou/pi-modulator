import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  countPatternInSegments,
  directBodySegments,
  findMatchingBrace,
  maskMobileCode,
} from "../mobile-source-code.ts";
import { hasEquivalentDiagnostic, reconstructEditedText } from "../mobile-edit-evidence.ts";

// Upstream ID: jetpack-compose / compose-state (independent implementation).
// E19 reports a direct new mutableStateOf inside an imported @Composable
// function after a verified edit; remember-wrapped allocations, callbacks and
// non-production sources stay silent.

export const E19_RULE_ID = "E19";
export const E19_UPSTREAM_ID = "compose-state";
export const E19_PRIORITY = 55;

const COMPOSE_RUNTIME_IMPORT = /^[ \t]*import[ \t]+androidx\.compose\.runtime\.(\w+|\*)[ \t]*;?[ \t]*$/gm;
const COMPOSABLE_ANNOTATION = /@(?:androidx\.compose\.runtime\.)?Composable\b/g;
const COMPOSABLE_FUNCTION_HEAD =
  /^(?:\s|@[A-Za-z_][\w.]*(?:\([^()]*\))?)*(?:(?:private|internal|public|inline|override|protected|actual|expect|suspend|operator|infix|tailrec)\s+)*fun\s+(?:<[^<>{};]{0,120}>\s*)?[A-Za-z_][A-Za-z0-9_]*\s*/;
const MUTABLE_STATE_SITE =
  /(?:\b(?:val|var)\s+[A-Za-z_][A-Za-z0-9_]*\s*(?::\s*[^=;\n{}]{1,120}?)?\s*(?:=|by)\s*)?\bmutableStateOf\s*(?:<[^<>\n;{}]{1,120}>\s*)?\(/g;
const EXISTING_STATE_DIAGNOSTIC = /mutableStateOf|compose[- ]state|compose state/i;

export function buildComposeStateHint(path: string): string {
  return `${SOURCE_LABEL} ${path} 的 @Composable 函数本次直接新建 mutableStateOf；请确认由谁持有及重组时是否应重置。`;
}

function isProductionKotlinPath(path: string): boolean {
  if (!path.endsWith(".kt") || /Tests?\.kt$/.test(path)) return false;
  const match = /(?:^|\/)src\/main\/(?:java|kotlin)\//.exec(path);
  if (!match) return false;
  const prefix = path.slice(0, match.index);
  const segments = prefix.split("/").filter(Boolean);
  return !segments.some((segment) => /^(?:example|\.build|Pods|build|generated|androidTest|integration_test|test|tests)$/i.test(segment));
}

function hasComposeRuntimeImports(code: string): boolean {
  const imports = Array.from(code.matchAll(COMPOSE_RUNTIME_IMPORT), (match) => match[1]);
  return imports.includes("*") || (imports.includes("Composable") && imports.includes("mutableStateOf"));
}

function composableBodyRanges(code: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  const annotation = new RegExp(COMPOSABLE_ANNOTATION.source, "g");
  for (let match = annotation.exec(code); match; match = annotation.exec(code)) {
    const head = COMPOSABLE_FUNCTION_HEAD.exec(code.slice(annotation.lastIndex));
    if (!head) continue;
    let cursor = annotation.lastIndex + head[0].length;
    if (code[cursor] !== "(") continue;
    let depth = 0;
    for (; cursor < code.length; cursor += 1) {
      if (code[cursor] === "(") depth += 1;
      else if (code[cursor] === ")") {
        depth -= 1;
        if (depth === 0) {
          cursor += 1;
          break;
        }
      }
    }
    if (depth !== 0) continue;
    while (cursor < code.length && /\s/.test(code[cursor])) cursor += 1;
    let bodyStart = -1;
    if (code[cursor] === ":") {
      cursor += 1;
      let paren = 0;
      let bracket = 0;
      let angle = 0;
      while (cursor < code.length) {
        const char = code[cursor];
        if (char === "(") paren += 1;
        else if (char === ")") paren = Math.max(0, paren - 1);
        else if (char === "[") bracket += 1;
        else if (char === "]") bracket = Math.max(0, bracket - 1);
        else if (char === "<") angle += 1;
        else if (char === ">") angle = Math.max(0, angle - 1);
        if (paren === 0 && bracket === 0 && angle === 0) {
          if (char === "{") {
            bodyStart = cursor;
            break;
          }
          if ((char === "=" && code[cursor + 1] !== "=") || char === ";") break;
          if (char === "\n") {
            const next = code.slice(cursor).match(/^\s*(?:@|(?:private|internal|public|protected|override|actual|expect|suspend|operator|infix|tailrec|fun|val|var|class|object|interface|})\b)/);
            if (next) break;
          }
        }
        cursor += 1;
      }
    } else if (code[cursor] === "{") {
      bodyStart = cursor;
    }
    if (bodyStart < 0) continue;
    const bodyEnd = findMatchingBrace(code, bodyStart);
    if (bodyEnd < 0) continue;
    ranges.push({ start: bodyStart, end: bodyEnd });
    annotation.lastIndex = bodyEnd + 1;
  }
  return ranges;
}

function countComposeStateSites(code: string): number {
  let count = 0;
  for (const range of composableBodyRanges(code)) {
    const segments = directBodySegments(code, range.start, range.end);
    count += countPatternInSegments(segments, MUTABLE_STATE_SITE);
  }
  return count;
}

export function evaluateComposeState(result: VerifiedTurn): Candidate | null {
  const evidence = reconstructEditedText(result);
  if (!evidence) return null;
  if (!isProductionKotlinPath(evidence.path)) return null;
  if (hasEquivalentDiagnostic(result, EXISTING_STATE_DIAGNOSTIC)) return null;
  const beforeCode = maskMobileCode(evidence.before, "kotlin");
  const afterCode = maskMobileCode(evidence.after, "kotlin");
  if (!hasComposeRuntimeImports(afterCode)) return null;
  const afterCount = countComposeStateSites(afterCode);
  if (afterCount <= countComposeStateSites(beforeCode)) return null;
  const hint = buildComposeStateHint(evidence.path);
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E19_RULE_ID,
    upstreamId: E19_UPSTREAM_ID,
    priority: E19_PRIORITY,
    factKey: `${E19_RULE_ID}:${E19_UPSTREAM_ID}:${JSON.stringify([evidence.path, afterCount])}`,
    hint,
  };
}
