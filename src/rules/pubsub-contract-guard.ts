import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  collectContractConsumers,
  isJsContractPath,
  isSafeHintPath,
  isSafeIdentifier,
  isSafeTopicName,
  verifyContractFileChange,
} from "../contract-guard-evidence.ts";
import {
  detectPubSubDeltas,
  extractSubscriberSites,
  extractTopicConstants,
  findSubscriberFindings,
  mergeSharedConstants,
  type PubSubDelta,
  type SubscriberFinding,
} from "../pubsub-contract.ts";
import type { CompleteRead } from "../generated-code.ts";

// Upstream ID: guard / pubsub-contract-guard (independent implementation).
// Both publisher and subscriber must have been seen on the current branch;
// unknown topic expressions or unresolved handler shapes stay silent.
export const E38_RULE_ID = "E38";
export const E38_UPSTREAM_ID = "pubsub-contract-guard";
export const E38_PRIORITY = 55;

interface PubSubFinding {
  delta: PubSubDelta;
  consumer: CompleteRead;
  finding: SubscriberFinding;
}

function buildHint(finding: PubSubFinding): string | null {
  const { delta, consumer, finding: hit } = finding;
  if (!isSafeTopicName(delta.topic) || !isSafeHintPath(consumer.path)) return null;
  const location = `${consumer.path}:${hit.line}`;
  if (delta.kind === "topic-dropped") {
    const replacement = delta.replacementTopics[0];
    if (replacement && isSafeTopicName(replacement)) {
      return `${SOURCE_LABEL} 本次事件 ${delta.topic} 改为发布 ${replacement}；此前读取的 ${location} 仍订阅旧事件，未重新检查。`;
    }
    return `${SOURCE_LABEL} 本次不再发布事件 ${delta.topic}；此前读取的 ${location} 仍订阅旧事件，未重新检查。`;
  }
  if (!hit.field || !isSafeIdentifier(hit.field)) return null;
  return `${SOURCE_LABEL} 本次事件 ${delta.topic} 载荷移除 ${hit.field}；此前读取的 ${location} 仍读取该字段，未重新检查。`;
}

function findingKey(finding: PubSubFinding): string {
  return `${finding.delta.kind}:${finding.delta.topic}:${finding.finding.field ?? ""}`;
}

export function evaluatePubSubContractGuard(result: VerifiedTurn): Candidate | null {
  const change = verifyContractFileChange(result);
  if (!change || !isJsContractPath(change.path)) return null;
  const consumers = collectContractConsumers(result, change.path);
  if (consumers.length === 0) return null;
  const shared = mergeSharedConstants(consumers.map((consumer) => consumer.text));
  const beforeConstants = new Map([...shared, ...extractTopicConstants(change.before)]);
  const afterConstants = new Map([...shared, ...extractTopicConstants(change.after)]);
  const deltas = detectPubSubDeltas(change.before, change.after, beforeConstants, afterConstants);
  if (deltas.length === 0) return null;

  const findings: PubSubFinding[] = [];
  for (const consumer of consumers) {
    if (!isJsContractPath(consumer.path)) continue;
    const local = extractTopicConstants(consumer.text);
    const constants = new Map([...shared, ...local]);
    const sites = extractSubscriberSites(consumer.text, constants);
    for (const hit of findSubscriberFindings(consumer.text, sites, deltas)) {
      const delta = deltas.find(
        (item) => item.topic === hit.site.topic && (item.kind === "topic-dropped" ? hit.kind === "topic" : hit.kind === "payload"),
      );
      if (delta) findings.push({ delta, consumer, finding: hit });
    }
  }
  if (findings.length === 0) return null;
  findings.sort(
    (left, right) =>
      left.consumer.path.localeCompare(right.consumer.path) ||
      left.finding.line - right.finding.line ||
      findingKey(left).localeCompare(findingKey(right)),
  );
  const chosen = findings[0];
  const hint = buildHint(chosen);
  if (!hint || !isHintWithinLimit(hint)) return null;
  return {
    ruleId: E38_RULE_ID,
    upstreamId: E38_UPSTREAM_ID,
    priority: E38_PRIORITY,
    factKey: `${E38_RULE_ID}:${E38_UPSTREAM_ID}:${JSON.stringify([
      change.path,
      findingKey(chosen),
      chosen.consumer.path,
      chosen.finding.line,
    ])}`,
    hint,
  };
}
