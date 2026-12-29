import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { collectEditTransition, hasPackageDependency, parseModuleImports } from "../framework-edit-evidence.ts";

// Upstream ID: vue / vue-prop-mutation (independent implementation).
export const E14_RULE_ID = "E14";
export const E14_UPSTREAM_ID = "vue-prop-mutation";
export const E14_PRIORITY = 55;

const PROPS_MUTATION =
  /(?<![\w$.])(\w+)\s*\.\s*(\w+)\s*(?:(?:\*\*|<<|>>|>>>|&&|\|\||\?\?|[+\-*/%&|^])?=(?![=>])|\+\+|--|\.\s*(sort|reverse|splice|push|pop|shift|unshift)\s*\()/g;
const ELEMENT_MUTATION =
  /(?<![\w$.])(\w+)\s*\.\s*(\w+)\s*\[[^\]\n]{1,128}\]\s*(?:=(?![=>])|\+\+|--|[+\-*/%&|^]=)/g;

function setupScriptBodies(text: string): string[] {
  const sfc = text.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const bodies: string[] = [];
  for (const section of sfc.split(/<script\b/).slice(1)) {
    const block = /^([^>]{0,512})>([\s\S]*?)<\/script\s*>/.exec(section);
    if (!block) continue;
    const [, attrs, body] = block;
    if (/(?:^|\s)setup(?:\s|$)/.test(attrs)) bodies.push(parseModuleImports(body).code);
  }
  return bodies;
}

function collectPropAliases(code: string): Map<string, Set<string>> {
  const aliases = new Map<string, Set<string>>();
  for (const match of code.matchAll(/\bconst\s+(\w+)\s*=\s*defineProps\s*[<(]\s*(?:\{([^{}]{0,4096})\})?/g)) {
    const arrays = new Set<string>();
    for (const field of (match[2] ?? "").matchAll(/(?:^|[,;\n])\s*(\w+)\??\s*:\s*(?:Array\b|[\w.]+\s*\[\s*\])/g)) {
      arrays.add(field[1]);
    }
    aliases.set(match[1], arrays);
  }
  return aliases;
}

function countPropMutations(text: string): number {
  let count = 0;
  for (const code of setupScriptBodies(text)) {
    const aliases = collectPropAliases(code);
    if (aliases.size === 0) continue;
    for (const match of code.matchAll(PROPS_MUTATION)) {
      const name = match[1];
      const field = match[2];
      const method = match[3];
      const arrayFields = aliases.get(name);
      if (!arrayFields) continue;
      if ((method === "push" || method === "pop") && !arrayFields.has(field)) continue;
      count += 1;
    }
    for (const match of code.matchAll(ELEMENT_MUTATION)) {
      const arrayFields = aliases.get(match[1]);
      if (!arrayFields || !arrayFields.has(match[2])) continue;
      count += 1;
    }
  }
  return count;
}

export function evaluateVuePropMutation(result: VerifiedTurn): Candidate | null {
  const transition = collectEditTransition(result);
  if (!transition) return null;
  if (!transition.path.endsWith(".vue")) return null;
  if (!hasPackageDependency(result, transition.path, "vue")) return null;
  const beforeCount = countPropMutations(transition.before);
  const afterCount = countPropMutations(transition.after);
  if (afterCount === 0 || afterCount <= beforeCount) return null;
  const hint = `${SOURCE_LABEL} 本次修改在 ${transition.path} 直接修改了 defineProps 绑定或其数组；props 为只读输入，请核对是否应改用局部副本或向父组件发出事件。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E14_RULE_ID,
    upstreamId: E14_UPSTREAM_ID,
    priority: E14_PRIORITY,
    factKey: `${E14_RULE_ID}:${E14_UPSTREAM_ID}:${JSON.stringify([transition.path, afterCount])}`,
    hint,
  };
}
