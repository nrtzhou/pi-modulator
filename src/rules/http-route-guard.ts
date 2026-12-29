import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  collectContractConsumers,
  isJsContractPath,
  isSafeHintPath,
  isSafeIdentifier,
  isSafeRouteText,
  verifyContractFileChange,
} from "../contract-guard-evidence.ts";
import {
  detectHttpRouteDeltas,
  extractClientCalls,
  routeTemplateMatches,
  type HttpRouteDelta,
} from "../http-route-contract.ts";
import { findHttpRouteDependency, type HttpRouteDependency } from "../http-route-dependency.ts";
import type { CompleteRead } from "../generated-code.ts";

// Upstream ID: guard / http-route-guard (independent implementation).
// Cross-file evidence only: the server route changed in this verified edit and
// a previously read, still-visible client depends on the old contract.
export const E37_RULE_ID = "E37";
export const E37_UPSTREAM_ID = "http-route-guard";
export const E37_PRIORITY = 55;

interface RouteFinding {
  delta: HttpRouteDelta;
  consumer: CompleteRead;
  dependency: HttpRouteDependency;
}

function buildHint(finding: RouteFinding): string | null {
  const { delta, consumer, dependency } = finding;
  if (!isSafeRouteText(delta.displayPath) || !isSafeHintPath(consumer.path)) return null;
  const location = `${consumer.path}:${dependency.line}`;
  if (dependency.kind === "field") {
    if (!dependency.field || !isSafeIdentifier(dependency.field)) return null;
    return `${SOURCE_LABEL} 此次 ${delta.method} ${delta.displayPath} 响应移除 ${dependency.field}；此前读取的 ${location} 仍取该字段，未重新检查。`;
  }
  if (dependency.kind === "status") {
    if (dependency.oldStatus === undefined || dependency.newStatus === undefined) return null;
    return `${SOURCE_LABEL} 此次 ${delta.method} ${delta.displayPath} 响应状态由 ${dependency.oldStatus} 改为 ${dependency.newStatus}；此前读取的 ${location} 仍检查 ${dependency.oldStatus}，未重新检查。`;
  }
  if (!dependency.field || !isSafeIdentifier(dependency.field)) return null;
  const sourceKind = dependency.kind === "request-query" ? "查询参数" : "请求体字段";
  return `${SOURCE_LABEL} 此次 ${delta.method} ${delta.displayPath} 新增必填${sourceKind} ${dependency.field}；此前读取的 ${location} 未提供该字段，未重新检查。`;
}

function dependencyKey(dependency: HttpRouteDependency): string {
  if (dependency.kind === "status") return `status:${dependency.oldStatus}->${dependency.newStatus}`;
  return `${dependency.kind}:${dependency.field}`;
}

export function evaluateHttpRouteGuard(result: VerifiedTurn): Candidate | null {
  const change = verifyContractFileChange(result);
  if (!change || !isJsContractPath(change.path)) return null;
  const deltas = detectHttpRouteDeltas(change.before, change.after);
  if (deltas.length === 0) return null;
  const findings: RouteFinding[] = [];
  for (const consumer of collectContractConsumers(result, change.path)) {
    if (!isJsContractPath(consumer.path)) continue;
    for (const call of extractClientCalls(consumer.text)) {
      for (const delta of deltas) {
        if (call.method !== delta.method || !routeTemplateMatches(delta.template, call.template)) continue;
        const dependency = findHttpRouteDependency(consumer.text, call, delta);
        if (dependency) findings.push({ delta, consumer, dependency });
      }
    }
  }
  if (findings.length === 0) return null;
  findings.sort(
    (left, right) =>
      left.consumer.path.localeCompare(right.consumer.path) ||
      left.dependency.line - right.dependency.line ||
      left.delta.method.localeCompare(right.delta.method) ||
      left.delta.template.localeCompare(right.delta.template) ||
      dependencyKey(left.dependency).localeCompare(dependencyKey(right.dependency)),
  );
  const chosen = findings[0];
  const hint = buildHint(chosen);
  if (!hint || !isHintWithinLimit(hint)) return null;
  return {
    ruleId: E37_RULE_ID,
    upstreamId: E37_UPSTREAM_ID,
    priority: E37_PRIORITY,
    factKey: `${E37_RULE_ID}:${E37_UPSTREAM_ID}:${JSON.stringify([
      change.path,
      chosen.delta.method,
      chosen.delta.template,
      dependencyKey(chosen.dependency),
      chosen.consumer.path,
      chosen.dependency.line,
    ])}`,
    hint,
  };
}
