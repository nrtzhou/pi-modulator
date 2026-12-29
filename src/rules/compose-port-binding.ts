import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { isHintWithinLimit } from "../limits.ts";
import { containsSensitiveText } from "../sensitive.ts";
import { STACK_EDIT_PRIORITY } from "../stack-edit-evidence.ts";
import { verifiedToolingEdit } from "../tooling-config-evidence.ts";

// Upstream ID: docker-compose / compose-port-binding (independent implementation).
export const E35_RULE_ID = "E35";
export const E35_UPSTREAM_ID = "compose-port-binding";
export const E35_PRIORITY = STACK_EDIT_PRIORITY;

const COMPOSE_PATH = /(?:^|\/)(?:docker-)?compose\.ya?ml$/;
const SERVICE_KEY = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
const SHORT_PORT = /^(?:(127\.0\.0\.1|0\.0\.0\.0):)?(\d{1,5}):(\d{1,5})(?:\/(tcp|udp))?$/;

type HostAddress = "127.0.0.1" | "0.0.0.0" | "omitted";

interface ComposePortBinding {
  service: string;
  hostPort: number;
  containerPort: number;
  protocol: "tcp" | "udp";
  loopback: boolean | null;
  hostAddress: HostAddress;
}

interface ParentEntry {
  indent: number;
  key: string | undefined;
}

function normalizeCompose(text: string): string {
  const withoutBom = text.startsWith("\uFEFF") ? text.slice(1) : text;
  return withoutBom.replace(/\r\n?/g, "\n");
}

function stripYamlComment(line: string): string {
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote === "'") {
      if (char === "'") {
        if (line[index + 1] === "'") index += 1;
        else quote = null;
      }
      continue;
    }
    if (quote === '"') {
      if (char === "\\") index += 1;
      else if (char === '"') quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "#" && (index === 0 || /\s/.test(line[index - 1]))) return line.slice(0, index);
  }
  return line;
}

function composeLines(text: string): string[] {
  return normalizeCompose(text)
    .split("\n")
    .map((line) => stripYamlComment(line).trimEnd())
    .filter((line) => line.trim().length > 0);
}

function hasComposeStructure(text: string): boolean {
  const lines = composeLines(text);
  const start = lines.findIndex((line) => line === "services:");
  if (start < 0) return false;
  const serviceLine = lines[start + 1];
  if (!serviceLine) return false;
  const service = /^( +)([A-Za-z0-9_.-]+):[ \t]*(?:&[A-Za-z0-9_.-]+[ \t]*)?(\{.*\})?[ \t]*$/.exec(serviceLine);
  if (!service) return false;
  const indent = service[1].length;
  if (service[3]) return /^\{\s*[A-Za-z0-9_.-]+:/.test(service[3]);
  const nextLine = lines[start + 2];
  if (!nextLine) return false;
  const property = /^( +)(?:[A-Za-z0-9_.-]+|<<):(?:[ \t]|$)/.exec(nextLine);
  return Boolean(property && property[1].length > indent);
}

function isSafeService(value: string): boolean {
  if (!SERVICE_KEY.test(value) || value.includes("..") || containsSensitiveText(value)) return false;
  return true;
}

function parsePortBindings(text: string): Map<string, ComposePortBinding> {
  const bindings = new Map<string, ComposePortBinding>();
  const parents: ParentEntry[] = [];
  for (const line of composeLines(text)) {
    const value = line.trimStart();
    const indent = line.length - value.length;
    while (parents.length > 0 && parents[parents.length - 1].indent >= indent) {
      const parent = parents[parents.length - 1];
      if (parent.indent === indent && parent.key === "ports" && value.startsWith("- ")) break;
      parents.pop();
    }
    const serviceParent = parents[0];
    const serviceEntry = parents[1];
    const portsEntry = parents[2];
    if (
      parents.length === 3 &&
      serviceParent.indent === 0 &&
      serviceParent.key === "services" &&
      serviceEntry.key !== undefined &&
      portsEntry.key === "ports" &&
      isSafeService(serviceEntry.key)
    ) {
      const item = /^- +(?:"([^"]*)"|'([^']*)'|([^\s"'#]+))[ \t]*$/.exec(value);
      if (item) {
        const token = item[1] ?? item[2] ?? item[3];
        const mapping = SHORT_PORT.exec(token);
        if (mapping) {
          const hostPort = Number(mapping[2]);
          const containerPort = Number(mapping[3]);
          if (hostPort >= 1 && hostPort <= 65535 && containerPort >= 1 && containerPort <= 65535) {
            const service = serviceEntry.key;
            const protocol = mapping[4] === "udp" ? "udp" : "tcp";
            const host = mapping[1];
            const hostAddress: HostAddress = host === "127.0.0.1" || host === "0.0.0.0" ? host : "omitted";
            const key = `${service}/${hostPort}:${containerPort}/${protocol}`;
            if (bindings.has(key)) {
              const existing = bindings.get(key)!;
              bindings.set(key, { ...existing, loopback: null });
            } else {
              bindings.set(key, {
                service,
                hostPort,
                containerPort,
                protocol,
                loopback: host === "127.0.0.1",
                hostAddress,
              });
            }
          }
        }
      }
    }
    const keyMatch = /^([A-Za-z0-9_.-]+):(?:[ \t]+&[A-Za-z0-9_.-]+)?[ \t]*$/.exec(value);
    parents.push({ indent, key: keyMatch ? keyMatch[1] : undefined });
  }
  return bindings;
}

export function evaluateComposePortBinding(result: VerifiedTurn): Candidate | null {
  const edit = verifiedToolingEdit(result);
  if (!edit || !COMPOSE_PATH.test(edit.path)) return null;
  if (!hasComposeStructure(edit.before) || !hasComposeStructure(edit.after)) return null;

  const prior = parsePortBindings(edit.before);
  for (const [key, binding] of parsePortBindings(edit.after)) {
    if (binding.loopback !== false) continue;
    if (prior.get(key)?.loopback !== true) continue;
    const mapping = `${binding.hostPort}:${binding.containerPort}/${binding.protocol}`;
    const currentAddress = binding.hostAddress === "0.0.0.0" ? " 0.0.0.0" : "省略地址";
    const hint = `${SOURCE_LABEL} ${edit.path} 中服务 ${binding.service} 的 ${mapping} 短映射丢失显式 127.0.0.1 绑定（现为${currentAddress}）；仅比较配置，不表示已对外可达，请核对绑定地址。`;
    if (!isHintWithinLimit(hint)) return null;
    return {
      ruleId: E35_RULE_ID,
      upstreamId: E35_UPSTREAM_ID,
      priority: E35_PRIORITY,
      factKey: `${E35_RULE_ID}:${E35_UPSTREAM_ID}:${JSON.stringify([
        edit.path,
        binding.service,
        mapping,
        edit.change.firstChangedLine,
      ])}`,
      hint,
    };
  }
  return null;
}
