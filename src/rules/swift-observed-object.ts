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

// Upstream ID: swiftui / swift-observed-object (independent implementation).
// E20 reports a newly added inline-initialized @ObservedObject property in a
// SwiftUI View after a verified edit; injected instances, StateObject and
// non-production sources stay silent.

export const E20_RULE_ID = "E20";
export const E20_UPSTREAM_ID = "swift-observed-object";
export const E20_PRIORITY = 55;

const SWIFTUI_IMPORT =
  /^[ \t]*(?:@preconcurrency[ \t]+)?(?:(?:public|internal|package|private|fileprivate)[ \t]+)?import[ \t]+SwiftUI[ \t]*(?:;[ \t]*)?$/m;
const SWIFTUI_VIEW_OPEN = /\bstruct\s+[A-Za-z_][A-Za-z0-9_]*\s*:\s*(?:SwiftUI\.)?View(?:\s*,\s*[A-Za-z_][\w.]*)*\s*\{/g;
const OBSERVED_OBJECT_SITE =
  /@(?:SwiftUI\.)?ObservedObject\s+(?:(?:private|internal|fileprivate|public|package|weak|unowned)\s+)?var\s+[A-Za-z_][A-Za-z0-9_]*\s*(?::\s*[A-Za-z_][\w.]*\s*=\s*(?:\.init|[A-Z][A-Za-z0-9_]*(?:\s*<[^<>\n{}]{1,80}>)?)|=\s*[A-Z][A-Za-z0-9_]*(?:\s*<[^<>\n{}]{1,80}>)?)\s*\(/g;
const EXISTING_OBSERVED_DIAGNOSTIC = /ObservedObject|swift-observed-object/i;

export function buildSwiftObservedObjectHint(path: string): string {
  return `${SOURCE_LABEL} ${path} 的 SwiftUI View 本次新增内联初始化的 @ObservedObject；请确认由视图持有还是父级注入。`;
}

function isProductionSwiftPath(path: string): boolean {
  if (!path.endsWith(".swift")) return false;
  if (path === "Package.swift" || path.endsWith("/Package.swift")) return false;
  if (/Tests?\.swift$/.test(path)) return false;
  const directories = path.split("/").slice(0, -1);
  return !directories.some((directory) => /^(?:example|\.build|Pods|build|generated|Tests?|test|tests|androidTest|integration_test)$/i.test(directory));
}

function hasSwiftUIImport(code: string): boolean {
  return SWIFTUI_IMPORT.test(code);
}

function countObservedObjectSites(code: string): number {
  let count = 0;
  const opening = new RegExp(SWIFTUI_VIEW_OPEN.source, "g");
  for (let match = opening.exec(code); match; match = opening.exec(code)) {
    const bodyStart = match.index + match[0].length - 1;
    const bodyEnd = findMatchingBrace(code, bodyStart);
    if (bodyEnd < 0) continue;
    const segments = directBodySegments(code, bodyStart, bodyEnd);
    count += countPatternInSegments(segments, OBSERVED_OBJECT_SITE);
    opening.lastIndex = bodyEnd + 1;
  }
  return count;
}

export function evaluateSwiftObservedObject(result: VerifiedTurn): Candidate | null {
  const evidence = reconstructEditedText(result);
  if (!evidence) return null;
  if (!isProductionSwiftPath(evidence.path)) return null;
  if (hasEquivalentDiagnostic(result, EXISTING_OBSERVED_DIAGNOSTIC)) return null;
  const afterCode = maskMobileCode(evidence.after, "swift");
  if (!hasSwiftUIImport(afterCode)) return null;
  const afterCount = countObservedObjectSites(afterCode);
  if (afterCount <= countObservedObjectSites(maskMobileCode(evidence.before, "swift"))) return null;
  const hint = buildSwiftObservedObjectHint(evidence.path);
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E20_RULE_ID,
    upstreamId: E20_UPSTREAM_ID,
    priority: E20_PRIORITY,
    factKey: `${E20_RULE_ID}:${E20_UPSTREAM_ID}:${JSON.stringify([evidence.path, afterCount])}`,
    hint,
  };
}
