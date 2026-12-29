import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { collectEditTransition } from "../framework-edit-evidence.ts";
import { isHintWithinLimit } from "../limits.ts";
import { containsSensitiveText } from "../sensitive.ts";
import {
  buildTokenStream,
  collectConsumerBindings,
  collectVisibleContractFiles,
  isContractSourcePath,
  isSafeIdentifier,
  parseExportedFunctions,
  type JsTokenStream,
} from "../js-module-evidence.ts";
import { analyzeWireTypes, collectClassInfo } from "../js-contract-analysis.ts";
import { findJsonSinkLines } from "../js-consumer-evidence.ts";

// Upstream ID: guard / json-wire-guard (independent implementation).
// All T23 contract guards share priority 56; pipeline ties resolve by stable
// ruleId (E40 < E41 < E42).
export const E42_RULE_ID = "E42";
export const E42_UPSTREAM_ID = "json-wire-guard";
export const E42_PRIORITY = 56;

interface ConsumerSite {
  path: string;
  line: number;
}

function getStream(visible: ReadonlyMap<string, string>, path: string, cache: Map<string, JsTokenStream>): JsTokenStream | null {
  const text = visible.get(path);
  if (text === undefined) return null;
  let stream = cache.get(path);
  if (!stream) {
    stream = buildTokenStream(text);
    cache.set(path, stream);
  }
  return stream;
}

function collectSites(
  targetPath: string,
  fnName: string,
  visible: ReadonlyMap<string, string>,
  cache: Map<string, JsTokenStream>,
): ConsumerSite[] {
  const bindings = collectConsumerBindings(targetPath, fnName, visible);
  const unique = new Map<string, ConsumerSite>();
  for (const binding of bindings) {
    const stream = getStream(visible, binding.path, cache);
    if (!stream) continue;
    const lines = findJsonSinkLines(stream, binding.localName);
    if (lines.length === 0) continue;
    unique.set(`${binding.path}:${lines[0]}`, { path: binding.path, line: lines[0] });
  }
  return [...unique.values()].sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line);
}

function validHint(hint: string): boolean {
  return isHintWithinLimit(hint) && !containsSensitiveText(hint);
}

function buildHint(path: string, fnName: string, addedTypes: readonly string[], site: ConsumerSite): string | null {
  if (!isSafeIdentifier(fnName) || containsSensitiveText(fnName)) return null;
  const siteLabel = `${site.path}:${site.line}`;
  const safeTypes = addedTypes.filter((type) => isSafeIdentifier(type) && !containsSensitiveText(type));
  if (safeTypes.length > 0) {
    const typeLabel = safeTypes.slice(0, 3).join("、");
    const primary = `${SOURCE_LABEL} 本次编辑使 ${path} 导出函数 ${fnName} 返回值新增非普通 JSON 值（${typeLabel}）；此前读取的 ${siteLabel} 仍直接 JSON 序列化该结果（未重新检查）。`;
    if (validHint(primary)) return primary;
  }
  const fallback = `${SOURCE_LABEL} 本次编辑使 ${path} 导出函数 ${fnName} 返回值新增非普通 JSON 值；此前读取的 ${siteLabel} 仍直接 JSON 序列化该结果（未重新检查）。`;
  return validHint(fallback) ? fallback : null;
}

export function evaluateJsonWireGuard(result: VerifiedTurn): Candidate | null {
  const transition = collectEditTransition(result);
  if (!transition) return null;
  if (!isContractSourcePath(transition.path)) return null;
  const beforeFunctions = parseExportedFunctions(transition.before);
  const afterFunctions = parseExportedFunctions(transition.after);
  if (beforeFunctions.size === 0 || afterFunctions.size === 0) return null;
  const visible = collectVisibleContractFiles(result, transition.path, transition.after);
  const otherTexts = [...visible.entries()].filter(([path]) => path !== transition.path).map(([, text]) => text);
  const beforeClasses = collectClassInfo([...otherTexts, transition.before]);
  const afterClasses = collectClassInfo([...otherTexts, transition.after]);
  const cache = new Map<string, JsTokenStream>();

  for (const fnName of [...beforeFunctions.keys()].sort((a, b) => a.localeCompare(b))) {
    const beforeFunction = beforeFunctions.get(fnName);
    const afterFunction = afterFunctions.get(fnName);
    if (!beforeFunction || !afterFunction) continue;
    const beforeTypes = analyzeWireTypes(beforeFunction.body, beforeFunction.expressionBody, beforeClasses);
    const afterTypes = analyzeWireTypes(afterFunction.body, afterFunction.expressionBody, afterClasses);
    const addedTypes = [...afterTypes].filter((type) => !beforeTypes.has(type)).sort((a, b) => a.localeCompare(b));
    if (addedTypes.length === 0) continue;
    const sites = collectSites(transition.path, fnName, visible, cache);
    if (sites.length === 0) continue;
    const hint = buildHint(transition.path, fnName, addedTypes, sites[0]);
    if (!hint) continue;
    const siteKeys = sites.map((site) => `${site.path}:${site.line}`).slice(0, 8);
    return {
      ruleId: E42_RULE_ID,
      upstreamId: E42_UPSTREAM_ID,
      priority: E42_PRIORITY,
      factKey: `${E42_RULE_ID}:${E42_UPSTREAM_ID}:${JSON.stringify([transition.path, fnName, addedTypes, siteKeys])}`,
      hint,
    };
  }
  return null;
}
