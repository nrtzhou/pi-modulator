import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import {
  collectContractConsumers,
  isSafeHintPath,
  isSafeSqlIdentifier,
  isJsContractPath,
  isSqlContractPath,
  verifyContractFileChange,
} from "../contract-guard-evidence.ts";
import {
  diffSchemaTables,
  findQueryDependencies,
  type QueryDependency,
  type SqlSchemaDelta,
} from "../sql-schema-contract.ts";
import type { CompleteRead } from "../generated-code.ts";

// Upstream ID: guard / schema-query-guard (independent implementation).
// Concrete DDL changes pair only with previously read static queries that
// reference the same qualified table; migrations never act as live queries.
export const E39_RULE_ID = "E39";
export const E39_UPSTREAM_ID = "schema-query-guard";
export const E39_PRIORITY = 55;

const MIGRATION_PATH = /(?:^|\/)(?:migrations?|migrate)\//i;

interface SchemaFinding {
  delta: SqlSchemaDelta;
  consumer: CompleteRead;
  dependency: QueryDependency;
}

function buildHint(finding: SchemaFinding): string | null {
  const { delta, consumer, dependency } = finding;
  if (!isSafeHintPath(consumer.path)) return null;
  const table = delta.displayName;
  if (dependency.line < 1 || consumer.path.length > 120) return null;
  const location = `${consumer.path}:${dependency.line}`;
  if (dependency.kind === "dropped-table") {
    return `${SOURCE_LABEL} 本次移除表 ${table}；此前读取的 ${location} 仍查询该表，未重新检查。`;
  }
  if (!dependency.field || !isSafeSqlIdentifier(dependency.field)) return null;
  if (dependency.kind === "removed-column") {
    return `${SOURCE_LABEL} 本次修改表 ${table} 移除列 ${dependency.field}；此前读取的 ${location} 仍引用该列，未重新检查。`;
  }
  return `${SOURCE_LABEL} 本次修改表 ${table} 新增必填列 ${dependency.field}；此前读取的 ${location} 的写入未提供该列，未重新检查。`;
}

export function evaluateSchemaQueryGuard(result: VerifiedTurn): Candidate | null {
  const change = verifyContractFileChange(result);
  if (!change || (!isSqlContractPath(change.path) && !isJsContractPath(change.path))) return null;
  if (!/\.sql$/i.test(change.path) && !/\b(?:CREATE|ALTER|DROP)\s+TABLE\b/i.test(change.before + change.after)) {
    return null;
  }
  const deltas = diffSchemaTables(change.path, change.before, change.after);
  if (!deltas || deltas.length === 0) return null;
  const consumers = collectContractConsumers(result, change.path);
  const findings: SchemaFinding[] = [];
  for (const consumer of consumers) {
    if (MIGRATION_PATH.test(consumer.path)) continue;
    if (!isSqlContractPath(consumer.path) && !isJsContractPath(consumer.path)) continue;
    for (const dependency of findQueryDependencies(consumer.path, consumer.text, deltas)) {
      const delta =
        deltas.find(
          (item) =>
            item.displayName === dependency.table &&
            (dependency.kind === "dropped-table" ? item.tableRemoved : !item.tableRemoved),
        ) ?? deltas.find((item) => item.displayName === dependency.table);
      if (delta) findings.push({ delta, consumer, dependency });
    }
  }
  if (findings.length === 0) return null;
  findings.sort(
    (left, right) =>
      left.consumer.path.localeCompare(right.consumer.path) ||
      left.dependency.line - right.dependency.line ||
      left.dependency.kind.localeCompare(right.dependency.kind) ||
      (left.dependency.field ?? "").localeCompare(right.dependency.field ?? ""),
  );
  const chosen = findings[0];
  const hint = buildHint(chosen);
  if (!hint || !isHintWithinLimit(hint)) return null;
  return {
    ruleId: E39_RULE_ID,
    upstreamId: E39_UPSTREAM_ID,
    priority: E39_PRIORITY,
    factKey: `${E39_RULE_ID}:${E39_UPSTREAM_ID}:${JSON.stringify([
      change.path,
      chosen.delta.displayName,
      chosen.dependency.kind,
      chosen.dependency.field ?? "",
      chosen.consumer.path,
      chosen.dependency.line,
    ])}`,
    hint,
  };
}
