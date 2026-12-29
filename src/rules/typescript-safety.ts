import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { scanJsSource } from "../js-source-scan.ts";
import { collectSeenFiles } from "../esm-import-evidence.ts";
import {
  STACK_EDIT_PRIORITY,
  hasPackageDependency,
  isScopedStackPath,
  nearestSeenOwner,
  readPackageManifest,
  readTsConfig,
  verifyStackEdit,
} from "../stack-edit-evidence.ts";

// Upstream ID: typescript-node / typescript-safety (independent implementation).
// All T15 stack edit rules share STACK_EDIT_PRIORITY; pipeline ties resolve by
// stable ruleId (E08 < E09 < E10 < E11 < E12).
export const E08_RULE_ID = "E08";
export const E08_UPSTREAM_ID = "typescript-safety";
export const E08_PRIORITY = STACK_EDIT_PRIORITY;

const TYPESCRIPT_PATH = /\.(?:[cm]?tsx?)$/i;
const TS_DIRECTIVE = /^\/\/\/?\s*@ts-(?:ignore|nocheck)\b/;
const TS_ESCAPE = /\bas\s+(?:any\b|unknown\s+as\b)/g;

interface TypeScriptRisks {
  directives: number;
  casts: number;
}

function countTypeScriptRisks(text: string): TypeScriptRisks {
  const scan = scanJsSource(text);
  const directives = scan.lineComments.filter((comment) => TS_DIRECTIVE.test(comment)).length;
  const casts = [...scan.code.matchAll(TS_ESCAPE)].length;
  return { directives, casts };
}

function hasTypeScriptProject(result: VerifiedTurn, path: string): boolean {
  const owner = nearestSeenOwner(collectSeenFiles(result), path, ["tsconfig.json", "package.json"]);
  if (!owner || !owner.file.complete) return false;
  if (owner.name === "package.json") {
    const manifest = readPackageManifest(owner.file);
    return manifest !== null && hasPackageDependency(manifest, "typescript");
  }
  return readTsConfig(owner.file);
}

export function evaluateTypeScriptSafety(result: VerifiedTurn): Candidate | null {
  const edit = verifyStackEdit(result);
  if (!edit) return null;
  if (!TYPESCRIPT_PATH.test(edit.path) || !isScopedStackPath(edit.path)) return null;
  if (!hasTypeScriptProject(result, edit.path)) return null;

  const before = countTypeScriptRisks(edit.before);
  const after = countTypeScriptRisks(edit.after);
  const beforeTotal = before.directives + before.casts;
  const afterTotal = after.directives + after.casts;
  if (afterTotal === 0 || afterTotal <= beforeTotal) return null;

  const hint = `${SOURCE_LABEL} 本次编辑在 ${edit.path} 新增 TypeScript 抑制指令或逃逸类型断言；请核对能否用类型收窄、边界校验或修正类型替代，并说明确有必要的例外。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E08_RULE_ID,
    upstreamId: E08_UPSTREAM_ID,
    priority: E08_PRIORITY,
    factKey: `${E08_RULE_ID}:${E08_UPSTREAM_ID}:${JSON.stringify([edit.path, after.directives, after.casts])}`,
    hint,
  };
}
