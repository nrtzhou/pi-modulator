// Shared React edit evidence: project ownership and named imports from
// "react" establish framework identity before hook-specific checks run.

import type { VerifiedTurn } from "./types.ts";
import { scanJsSource, namedImportsFrom, type JsSourceScan } from "./js-source-scan.ts";
import { collectSeenFiles } from "./esm-import-evidence.ts";
import {
  hasPackageDependency,
  isScopedStackPath,
  nearestSeenOwner,
  readPackageManifest,
  verifyStackEdit,
  type StackEdit,
} from "./stack-edit-evidence.ts";

const REACT_PATH = /\.(?:js|jsx|ts|tsx)$/i;
const HOOK_CALL = /(use(?:Effect|LayoutEffect|State|Reducer|Memo|Callback|Ref|Context))\s*(?:<[^;()]{1,128}>\s*)?\(/g;

export interface ReactEditContext {
  edit: StackEdit;
  beforeScan: JsSourceScan;
  afterScan: JsSourceScan;
}

export interface ReactHookCall {
  name: string;
  index: number;
  end: number;
}

export function verifyReactEdit(result: VerifiedTurn): ReactEditContext | null {
  const edit = verifyStackEdit(result);
  if (!edit) return null;
  if (!REACT_PATH.test(edit.path) || !isScopedStackPath(edit.path)) return null;
  const owner = nearestSeenOwner(collectSeenFiles(result), edit.path, ["package.json"]);
  if (!owner || !owner.file.complete) return null;
  const manifest = readPackageManifest(owner.file);
  if (!manifest || !hasPackageDependency(manifest, "react")) return null;
  return { edit, beforeScan: scanJsSource(edit.before), afterScan: scanJsSource(edit.after) };
}

export function reactHookCalls(scan: JsSourceScan): ReactHookCall[] {
  const bindings = namedImportsFrom(scan, "react");
  if (bindings.size === 0) return [];
  const calls: ReactHookCall[] = [];
  for (const match of scan.code.matchAll(HOOK_CALL)) {
    const name = match[1];
    if (!bindings.has(name)) continue;
    const index = match.index ?? 0;
    const previous = index > 0 ? scan.code[index - 1] : "";
    if (previous !== "" && /[\w$.]/.test(previous)) continue;
    calls.push({ name, index, end: index + match[0].length });
  }
  return calls;
}
