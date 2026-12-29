import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { collectEditTransition } from "../framework-edit-evidence.ts";
import { isHintWithinLimit } from "../limits.ts";
import { normalizeSafeRelativePath } from "../path-safety.ts";
import { containsSensitiveText } from "../sensitive.ts";
import {
  buildTokenStream,
  collectConsumerBindings,
  collectVisibleContractFiles,
  isContractSourcePath,
  isSafeIdentifier,
  parseClassDefinitions,
  parseExportedFunctions,
  type JsTokenStream,
} from "../js-module-evidence.ts";
import {
  analyzeClassCodes,
  analyzeFunctionFailure,
  collectClassCodes,
  isSafeErrorCode,
} from "../js-contract-analysis.ts";
import {
  callSitesOutsideTry,
  collectResultReferences,
  findHandlerLines,
  hasNullableBranch,
} from "../js-consumer-evidence.ts";

// Upstream ID: guard / exception-contract-guard (independent implementation).
// All T23 contract guards share priority 56; pipeline ties resolve by stable
// ruleId (E40 < E41 < E42).
export const E40_RULE_ID = "E40";
export const E40_UPSTREAM_ID = "exception-contract-guard";
export const E40_PRIORITY = 56;

type UnitMode = "function-discriminant" | "function-nullable-throw" | "class-discriminant";

interface DiscriminantUnit {
  mode: UnitMode;
  name: string;
  droppedClasses: string[];
  addedClasses: string[];
  droppedCodes: string[];
  addedCodes: string[];
}

interface ConsumerSite {
  path: string;
  line: number;
}

function sortedDifference(left: Set<string>, right: Set<string>): string[] {
  return [...left].filter((item) => !right.has(item)).sort((a, b) => a.localeCompare(b));
}

function functionUnits(
  beforeText: string,
  afterText: string,
  beforeCodes: ReadonlyMap<string, Set<string>>,
  afterCodes: ReadonlyMap<string, Set<string>>,
): DiscriminantUnit[] {
  const beforeFunctions = parseExportedFunctions(beforeText);
  const afterFunctions = parseExportedFunctions(afterText);
  const units: DiscriminantUnit[] = [];
  for (const name of [...beforeFunctions.keys()].sort((a, b) => a.localeCompare(b))) {
    const beforeFunction = beforeFunctions.get(name);
    const afterFunction = afterFunctions.get(name);
    if (!beforeFunction || !afterFunction) continue;
    const before = analyzeFunctionFailure(beforeFunction.body, beforeFunction.expressionBody, beforeCodes);
    const after = analyzeFunctionFailure(afterFunction.body, afterFunction.expressionBody, afterCodes);
    const droppedClasses = sortedDifference(before.thrownClasses, after.thrownClasses);
    const addedClasses = sortedDifference(after.thrownClasses, before.thrownClasses);
    const droppedCodes = sortedDifference(before.thrownCodes, after.thrownCodes);
    const addedCodes = sortedDifference(after.thrownCodes, before.thrownCodes);
    const classChanged = droppedClasses.length > 0 && addedClasses.length > 0;
    const codeChanged = droppedCodes.length > 0 && addedCodes.length > 0;
    if (classChanged || codeChanged) {
      units.push({
        mode: "function-discriminant",
        name,
        droppedClasses: classChanged ? droppedClasses : [],
        addedClasses: classChanged ? addedClasses : [],
        droppedCodes: codeChanged ? droppedCodes : [],
        addedCodes: codeChanged ? addedCodes : [],
      });
    } else if (before.returnsNullable && !after.returnsNullable && after.thrownClasses.size > 0 && before.thrownClasses.size === 0) {
      units.push({ mode: "function-nullable-throw", name, droppedClasses: [], addedClasses: [], droppedCodes: [], addedCodes: [] });
    }
  }
  return units;
}

function classUnits(beforeText: string, afterText: string): DiscriminantUnit[] {
  const afterClasses = new Map(
    parseClassDefinitions(afterText)
      .filter((cls) => cls.exported)
      .map((cls) => [cls.name, cls]),
  );
  const beforeClasses = parseClassDefinitions(beforeText)
    .filter((cls) => cls.exported)
    .sort((left, right) => left.name.localeCompare(right.name));
  const units: DiscriminantUnit[] = [];
  for (const beforeClass of beforeClasses) {
    const afterClass = afterClasses.get(beforeClass.name);
    if (!afterClass) continue;
    const droppedCodes = sortedDifference(analyzeClassCodes(beforeClass.body), analyzeClassCodes(afterClass.body));
    const addedCodes = sortedDifference(analyzeClassCodes(afterClass.body), analyzeClassCodes(beforeClass.body));
    if (droppedCodes.length === 0 || addedCodes.length === 0) continue;
    units.push({
      mode: "class-discriminant",
      name: beforeClass.name,
      droppedClasses: [],
      addedClasses: [],
      droppedCodes,
      addedCodes,
    });
  }
  return units;
}

function buildUnits(beforeText: string, afterText: string, otherTexts: readonly string[]): DiscriminantUnit[] {
  const beforeCodes = collectClassCodes([...otherTexts, beforeText]);
  const afterCodes = collectClassCodes([...otherTexts, afterText]);
  return [...functionUnits(beforeText, afterText, beforeCodes, afterCodes), ...classUnits(beforeText, afterText)];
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

function handlerSites(
  targetPath: string,
  unit: DiscriminantUnit,
  visible: ReadonlyMap<string, string>,
  cache: Map<string, JsTokenStream>,
): ConsumerSite[] {
  const bindings = collectConsumerBindings(targetPath, unit.name, visible);
  const sites: ConsumerSite[] = [];
  for (const binding of bindings) {
    const stream = getStream(visible, binding.path, cache);
    if (!stream) continue;
    const stale = findHandlerLines(stream, {
      classes: unit.mode === "class-discriminant" ? [] : unit.droppedClasses,
      codes: unit.droppedCodes,
    });
    if (stale.length === 0) continue;
    const synced = findHandlerLines(stream, {
      classes: unit.mode === "class-discriminant" ? [] : unit.addedClasses,
      codes: unit.addedCodes,
    });
    if (synced.length > 0) continue;
    sites.push({ path: binding.path, line: stale[0] });
  }
  return sites;
}

function nullableThrowSites(
  targetPath: string,
  unit: DiscriminantUnit,
  visible: ReadonlyMap<string, string>,
  cache: Map<string, JsTokenStream>,
): ConsumerSite[] {
  const bindings = collectConsumerBindings(targetPath, unit.name, visible);
  const sites: ConsumerSite[] = [];
  for (const binding of bindings) {
    const stream = getStream(visible, binding.path, cache);
    if (!stream) continue;
    const references = collectResultReferences(stream, binding.localName);
    if (references.callSites.length === 0) continue;
    if (!hasNullableBranch(stream, references)) continue;
    const outside = callSitesOutsideTry(stream, binding.localName)[0];
    if (outside) sites.push({ path: binding.path, line: outside.line });
  }
  return sites;
}

function collectSites(
  targetPath: string,
  unit: DiscriminantUnit,
  visible: ReadonlyMap<string, string>,
  cache: Map<string, JsTokenStream>,
): ConsumerSite[] {
  const raw =
    unit.mode === "function-nullable-throw"
      ? nullableThrowSites(targetPath, unit, visible, cache)
      : handlerSites(targetPath, unit, visible, cache);
  const unique = new Map<string, ConsumerSite>();
  for (const site of raw) {
    const path = normalizeSafeRelativePath(site.path);
    if (!path || !Number.isInteger(site.line) || site.line < 1) continue;
    unique.set(`${path}:${site.line}`, { path, line: site.line });
  }
  return [...unique.values()].sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line);
}

function safeDiscriminant(value: string | undefined): string | null {
  if (!value || value.length > 48) return null;
  if (!isSafeIdentifier(value) && !isSafeErrorCode(value)) return null;
  return containsSensitiveText(value) ? null : value;
}

function validHint(hint: string): boolean {
  return isHintWithinLimit(hint) && !containsSensitiveText(hint);
}

function buildHint(path: string, unit: DiscriminantUnit, site: ConsumerSite): string | null {
  if (!isSafeIdentifier(unit.name) || containsSensitiveText(unit.name)) return null;
  const siteLabel = `${site.path}:${site.line}`;
  if (unit.mode === "function-nullable-throw") {
    const hint = `${SOURCE_LABEL} 本次编辑使 ${path} 导出函数 ${unit.name} 改为抛出异常；此前读取的 ${siteLabel} 仍在 try/catch 外按旧空值分支处理（未重新检查）。`;
    return validHint(hint) ? hint : null;
  }
  const noun = unit.mode === "class-discriminant" ? "导出异常类" : "导出函数";
  const subject = unit.mode === "class-discriminant" ? "判别值" : "失败判别值";
  const oldValue = safeDiscriminant(unit.droppedClasses[0] ?? unit.droppedCodes[0]);
  const newValue = safeDiscriminant(unit.addedClasses[0] ?? unit.addedCodes[0]);
  if (oldValue && newValue) {
    const primary = `${SOURCE_LABEL} 本次编辑改变 ${path} ${noun} ${unit.name} 的${subject}（旧 ${oldValue}，新 ${newValue}）；此前读取的 ${siteLabel} 仍按旧判别值处理（未重新检查）。`;
    if (validHint(primary)) return primary;
  }
  const fallback = `${SOURCE_LABEL} 本次编辑改变 ${path} ${noun} ${unit.name} 的${subject}；此前读取的 ${siteLabel} 仍按旧判别值处理（未重新检查）。`;
  return validHint(fallback) ? fallback : null;
}

export function evaluateExceptionContractGuard(result: VerifiedTurn): Candidate | null {
  const transition = collectEditTransition(result);
  if (!transition) return null;
  if (!isContractSourcePath(transition.path)) return null;
  const visible = collectVisibleContractFiles(result, transition.path, transition.after);
  const otherTexts = [...visible.entries()].filter(([path]) => path !== transition.path).map(([, text]) => text);
  const units = buildUnits(transition.before, transition.after, otherTexts);
  if (units.length === 0) return null;
  const cache = new Map<string, JsTokenStream>();
  for (const unit of units) {
    const sites = collectSites(transition.path, unit, visible, cache);
    if (sites.length === 0) continue;
    const hint = buildHint(transition.path, unit, sites[0]);
    if (!hint) continue;
    const siteKeys = sites.map((site) => `${site.path}:${site.line}`).slice(0, 8);
    return {
      ruleId: E40_RULE_ID,
      upstreamId: E40_UPSTREAM_ID,
      priority: E40_PRIORITY,
      factKey: `${E40_RULE_ID}:${E40_UPSTREAM_ID}:${JSON.stringify([
        transition.path,
        unit.mode,
        unit.name,
        unit.droppedClasses,
        unit.addedClasses,
        unit.droppedCodes,
        unit.addedCodes,
        siteKeys,
      ])}`,
      hint,
    };
  }
  return null;
}
