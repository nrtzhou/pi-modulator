import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { STACK_EDIT_PRIORITY } from "../stack-edit-evidence.ts";
import { verifiedToolingEdit } from "../tooling-config-evidence.ts";

// Upstream ID: gradle / gradle-wrapper-checksum (independent implementation).
export const E34_RULE_ID = "E34";
export const E34_UPSTREAM_ID = "gradle-wrapper-checksum";
export const E34_PRIORITY = STACK_EDIT_PRIORITY;

const WRAPPER_PROPERTIES_PATH = /(?:^|\/)gradle\/wrapper\/gradle-wrapper\.properties$/;
const VERSIONED_ARCHIVE_URL =
  /^https:\/\/[\w.-]+(?::\d+)?\/(?:[\w.-]+\/)*(gradle-\d+\.\d+(?:\.\d+)?-(?:bin|all)\.zip)$/;
const SHA256_HEX = /^[0-9a-f]{64}$/i;

interface GradleDistribution {
  name: string;
  sum: string | undefined;
}

function parseDistribution(text: string): GradleDistribution | null {
  const normalized = (text.startsWith("\uFEFF") ? text.slice(1) : text).replace(/\r\n?/g, "\n");
  const fields = new Map<string, string>();
  for (const line of normalized.split("\n")) {
    if (/^\s*(?:#|!|$)/.test(line)) continue;
    if (line.endsWith("\\")) return null;
    const field = /^\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!field || fields.has(field[1])) return null;
    fields.set(field[1], field[2]);
  }
  const rawUrl = fields.get("distributionUrl");
  if (rawUrl === undefined) return null;
  const url = rawUrl.replaceAll("\\:", ":");
  const pin = VERSIONED_ARCHIVE_URL.exec(url);
  if (!pin) return null;
  const rawSum = fields.get("distributionSha256Sum");
  if (rawSum !== undefined && !SHA256_HEX.test(rawSum)) return null;
  return { name: pin[1], sum: rawSum?.toLowerCase() };
}

export function evaluateGradleWrapperChecksum(result: VerifiedTurn): Candidate | null {
  const edit = verifiedToolingEdit(result);
  if (!edit || !WRAPPER_PROPERTIES_PATH.test(edit.path)) return null;

  const prior = parseDistribution(edit.before);
  const current = parseDistribution(edit.after);
  if (!prior || !current) return null;
  if (prior.sum === undefined) return null;
  if (prior.name === current.name) return null;
  if (current.sum !== undefined && current.sum !== prior.sum) return null;

  const checksumState = current.sum === undefined ? "消失" : "被复用";
  const hint = `${SOURCE_LABEL} ${edit.path} 的 Gradle wrapper 归档改为 ${current.name}，旧校验字段${checksumState}；仅比较配置，未验证下载物，请核对新归档校验。`;
  if (!isHintWithinLimit(hint)) return null;
  return {
    ruleId: E34_RULE_ID,
    upstreamId: E34_UPSTREAM_ID,
    priority: E34_PRIORITY,
    factKey: `${E34_RULE_ID}:${E34_UPSTREAM_ID}:${JSON.stringify([
      edit.path,
      prior.name,
      current.name,
      current.sum === undefined ? "missing" : "reused",
    ])}`,
    hint,
  };
}
