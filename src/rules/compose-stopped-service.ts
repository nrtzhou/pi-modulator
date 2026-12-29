import type { Candidate, VerifiedTurn } from "../types.ts";
import { SOURCE_LABEL } from "../budget.ts";
import { bashDiagnosticEvidence } from "../diagnostic-evidence.ts";

// Upstream ID: docker-compose / compose-stopped-service (independent implementation).
export const F21_RULE_ID = "F21";
export const F21_UPSTREAM_ID = "compose-stopped-service";
export const F21_PRIORITY = 50;

const COMPOSE_GLOBAL_VALUE_OPTIONS = [
  "-f",
  "--file",
  "-p",
  "--project-name",
  "--profile",
  "--project-directory",
  "--env-file",
];
const COMPOSE_EXEC_VALUE_OPTIONS = ["--index", "-u", "--user", "-w", "--workdir", "-e", "--env"];
const COMPOSE_EXEC_FLAG_OPTIONS = ["-T", "--no-tty"];
const SAFE_SERVICE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,47}$/;

// Skip leading options bound to their own command so option values such as a
// profile named "exec" or a user named like a service are never mistaken for
// the Compose action or service.
function skipOptions(words: string[], valueOptions: string[], flagOptions: string[] = []): string[] | null {
  let index = 0;
  while (index < words.length && words[index].startsWith("-")) {
    const token = words[index];
    index += 1;
    const equals = token.indexOf("=");
    const name = equals === -1 ? token : token.slice(0, equals);
    const value = equals === -1 ? undefined : token.slice(equals + 1);
    if (valueOptions.includes(name)) {
      if (value === "") return null;
      if (value === undefined) {
        const next = words[index];
        if (next === undefined || next.startsWith("-")) return null;
        index += 1;
      }
      continue;
    }
    if (value === undefined && flagOptions.includes(name)) continue;
    return null;
  }
  return words.slice(index);
}

function composeExecTarget(words: string[]): string | null {
  const [binary, ...rest] = words;
  let args: string[];
  if (binary === "docker" && rest[0] === "compose") args = rest.slice(1);
  else if (binary === "docker-compose") args = rest;
  else return null;
  const globalArgs = skipOptions(args, COMPOSE_GLOBAL_VALUE_OPTIONS);
  if (!globalArgs) return null;
  const [action, ...execOptions] = globalArgs;
  if (action !== "exec") return null;
  const execArgs = skipOptions(execOptions, COMPOSE_EXEC_VALUE_OPTIONS, COMPOSE_EXEC_FLAG_OPTIONS);
  if (!execArgs) return null;
  const [service, ...command] = execArgs;
  if (!service || command.length === 0) return null;
  return service;
}

export function composeStoppedHint(service: string): string {
  return `${SOURCE_LABEL} Compose 目标服务「${service}」当前未运行，exec 未进入原容器；新建的或一次性的容器不是原容器，不据此启动或重建服务。`;
}

export function evaluateComposeStoppedService(result: VerifiedTurn): Candidate | null {
  const evidence = bashDiagnosticEvidence(result);
  if (!evidence) return null;
  const service = composeExecTarget(evidence.words);
  if (!service || !SAFE_SERVICE_NAME.test(service)) return null;
  const stopped = [...evidence.output.matchAll(/^service "([\w.-]+)" is not running\b/gm)];
  if (stopped.length === 0) return null;
  if (stopped.some((match) => match[1] !== service)) return null;
  return {
    ruleId: F21_RULE_ID,
    upstreamId: F21_UPSTREAM_ID,
    priority: F21_PRIORITY,
    factKey: `${F21_RULE_ID}:${F21_UPSTREAM_ID}:${JSON.stringify(evidence.words)}`,
    hint: composeStoppedHint(service),
  };
}
