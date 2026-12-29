import { parseSimpleCommand, safeExecutablePath } from "./shell-command.ts";

export type MigrationFamily = "prisma" | "django" | "rails";

export interface MigrationInvocation {
  family: MigrationFamily;
  subcommand: string;
  tokens: string[];
}

// A fixed set of package-manager prefixes keeps a "direct execution" narrow.
// Unknown wrappers or script names cannot establish which program actually ran.
const PRISMA_PREFIXES: readonly (readonly string[])[] = [
  [],
  ["npx"],
  ["npx", "--no-install"],
  ["pnpm", "exec"],
  ["pnpm", "exec", "--"],
  ["pnpm", "dlx"],
  ["pnpm"],
  ["yarn"],
  ["yarn", "exec"],
  ["bunx"],
  ["bun", "x"],
  ["npm", "exec"],
  ["npm", "exec", "--"],
];

const PRISMA_SUBCOMMANDS = new Set(["dev", "deploy", "status"]);
const DJANGO_SUBCOMMANDS = new Set(["migrate", "makemigrations"]);
const RAILS_SUBCOMMANDS = new Set(["test", "test:system", "db:rollback", "db:migrate:down", "db:migrate:redo"]);
const RUN_LAUNCHERS = new Set(["uv", "poetry", "pdm", "pipenv"]);
const PYTHON_BINARY = /^python(?:\d+(?:\.\d+)?)?$/;

function commandBasename(token: string): string | null {
  let normalized = token;
  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  if (normalized.startsWith("/")) return null;
  return safeExecutablePath(normalized);
}

function stripRunLaunchers(tokens: string[]): string[] {
  let current = tokens;
  for (;;) {
    const head = current[0];
    const next = current[1];
    if (head !== undefined && RUN_LAUNCHERS.has(head) && next === "run") {
      current = current.slice(2);
      continue;
    }
    if (head === "bundle" && next === "exec") {
      current = current.slice(2);
      continue;
    }
    return current;
  }
}

function matchPrisma(tokens: string[]): MigrationInvocation | null {
  for (const prefix of PRISMA_PREFIXES) {
    if (!prefix.every((part, index) => tokens[index] === part)) continue;
    if (commandBasename(tokens[prefix.length] ?? "") !== "prisma") continue;
    if (tokens[prefix.length + 1] !== "migrate") return null;
    const subcommand = tokens[prefix.length + 2];
    if (subcommand === undefined || !PRISMA_SUBCOMMANDS.has(subcommand)) return null;
    return { family: "prisma", subcommand, tokens };
  }
  return null;
}

function matchDjango(tokens: string[]): MigrationInvocation | null {
  const words = stripRunLaunchers(tokens);
  let subcommand: string | undefined;
  const head = commandBasename(words[0] ?? "");
  if (head === "django-admin" || head === "manage.py") {
    subcommand = words[1];
  } else if (head !== null && PYTHON_BINARY.test(head)) {
    if (commandBasename(words[1] ?? "") === "manage.py") {
      subcommand = words[2];
    } else if (words[1] === "-m" && commandBasename(words[2] ?? "") === "django") {
      subcommand = words[3];
    }
  }
  if (subcommand === undefined || !DJANGO_SUBCOMMANDS.has(subcommand)) return null;
  return { family: "django", subcommand, tokens };
}

function matchRails(tokens: string[]): MigrationInvocation | null {
  const words = stripRunLaunchers(tokens);
  const head = commandBasename(words[0] ?? "");
  if (head !== "rails" && head !== "rake") return null;
  const subcommand = words[1];
  if (subcommand === undefined || !RAILS_SUBCOMMANDS.has(subcommand)) return null;
  return { family: "rails", subcommand, tokens };
}

export function parseMigrationCommand(command: unknown): MigrationInvocation | null {
  const tokens = parseSimpleCommand(command);
  if (!tokens) return null;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) return null;
  if (tokens.some((token) => ["-h", "--help", "--version", "-V"].includes(token))) return null;
  return matchPrisma(tokens) ?? matchDjango(tokens) ?? matchRails(tokens);
}
