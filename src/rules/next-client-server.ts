import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { blankJsText, scanJsSegments } from "../js-source-scan.ts";
import { collectSeenFiles } from "../esm-import-evidence.ts";
import {
  STACK_EDIT_PRIORITY,
  hasPackageDependency,
  isScopedStackPath,
  nearestSeenOwner,
  readPackageManifest,
  verifyStackEdit,
} from "../stack-edit-evidence.ts";

// Upstream ID: nextjs / next-client-server (independent implementation).
export const E12_RULE_ID = "E12";
export const E12_UPSTREAM_ID = "next-client-server";
export const E12_PRIORITY = STACK_EDIT_PRIORITY;

const APP_ROUTER_PAGE = /^(?:src\/)?app\/(?:.*\/)?(?:page|layout)\.[jt]sx?$/;
const KEPT_BOUNDARY_STRING = /^["'](?:use client|server-only|next\/(?:headers|server))["']$/;
const LEADING_CLIENT_DIRECTIVE = /^\s*["']use client["'][ \t]*(?:;|\r?\n|$)/;
const SERVER_ONLY_IMPORT = /(?:^|;)[ \t]*import\s*["']server-only["']/m;
const NEXT_HEADERS_IMPORT = /(?:^|;)[ \t]*import\b([^;"']{1,240})\bfrom\s*["']next\/headers["']/gm;

function nextBoundaryCode(text: string): string {
  let result = "";
  for (const segment of scanJsSegments(text)) {
    if (segment.kind === "lineComment" || segment.kind === "blockComment") {
      result += blankJsText(segment.text);
    } else if (segment.kind === "string" && KEPT_BOUNDARY_STRING.test(segment.text)) {
      result += segment.text;
    } else if (segment.kind === "string" || segment.kind === "template") {
      result += '""';
    } else {
      result += segment.text;
    }
  }
  return result;
}

function hasRuntimeNextHeadersImport(code: string): boolean {
  for (const match of code.matchAll(NEXT_HEADERS_IMPORT)) {
    const clause = match[1].trim();
    if (/^type\b/.test(clause)) continue;
    const named = /^\{([^{}]*)\}$/.exec(clause);
    if (!named || named[1].split(",").some((part) => part.trim() && !/^type\s/.test(part.trim()))) return true;
  }
  return false;
}

function hasClientServerConflict(code: string): boolean {
  if (!LEADING_CLIENT_DIRECTIVE.test(code)) return false;
  return SERVER_ONLY_IMPORT.test(code) || hasRuntimeNextHeadersImport(code);
}

function hasNextAppRouterOwner(result: VerifiedTurn, path: string): boolean {
  const owner = nearestSeenOwner(collectSeenFiles(result), path, ["package.json"]);
  if (!owner || !owner.file.complete) return false;
  if (!APP_ROUTER_PAGE.test(owner.relative)) return false;
  const manifest = readPackageManifest(owner.file);
  if (!manifest) return false;
  return hasPackageDependency(manifest, "next") && !hasPackageDependency(manifest, "expo");
}

export function evaluateNextClientServer(result: VerifiedTurn): Candidate | null {
  const edit = verifyStackEdit(result);
  if (!edit) return null;
  if (!isScopedStackPath(edit.path)) return null;
  if (!hasNextAppRouterOwner(result, edit.path)) return null;

  const before = hasClientServerConflict(nextBoundaryCode(edit.before));
  const after = hasClientServerConflict(nextBoundaryCode(edit.after));
  if (!after || before) return null;

  const hint = `${SOURCE_LABEL} 本次编辑在 ${edit.path} 的 App Router 页面/布局同时使用客户端指令和服务端运行时导入；请将交互移入最小客户端组件，服务端只留数据与密钥。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E12_RULE_ID,
    upstreamId: E12_UPSTREAM_ID,
    priority: E12_PRIORITY,
    factKey: `${E12_RULE_ID}:${E12_UPSTREAM_ID}:${JSON.stringify([edit.path])}`,
    hint,
  };
}
