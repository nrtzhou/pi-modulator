import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const LABEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const GIT_ENV = {
  PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
  HOME: os.tmpdir(),
  TMPDIR: os.tmpdir(),
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_SYSTEM: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  LC_ALL: "C",
  LANG: "C",
  TZ: "UTC",
  GIT_AUTHOR_NAME: "eval-fixture",
  GIT_AUTHOR_EMAIL: "eval@example.invalid",
  GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
  GIT_COMMITTER_NAME: "eval-fixture",
  GIT_COMMITTER_EMAIL: "eval@example.invalid",
  GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
};

function runGit(args, cwd) {
  try {
    return execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    const detail = error.stderr ? String(error.stderr).trim() : error.message;
    throw new Error(`git ${args[0]} failed in ${cwd}: ${detail}`);
  }
}

function assertValidLabel(label) {
  if (typeof label !== "string" || !LABEL_PATTERN.test(label)) {
    throw new Error(`Invalid workspace label: ${String(label)}`);
  }
}

function listFiles(rootDir, relativeDir = "") {
  const entries = fs.readdirSync(path.join(rootDir, relativeDir), { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const files = [];
  for (const entry of entries) {
    if (entry.name === ".git") continue;
    const relativePath = relativeDir ? path.join(relativeDir, entry.name) : entry.name;
    if (entry.isDirectory()) {
      files.push(...listFiles(rootDir, relativePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
  }
  return files;
}

export function computeFixtureDigest(task) {
  const baseDir = path.resolve(task.baseDir);
  if (!fs.statSync(baseDir).isDirectory()) {
    throw new Error(`Fixture base directory is not a directory: ${baseDir}`);
  }
  const hash = createHash("sha256");
  for (const relativePath of listFiles(baseDir)) {
    hash.update(relativePath);
    hash.update("\0");
    hash.update(fs.readFileSync(path.join(baseDir, relativePath)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function resolveVariantDir(task, variant) {
  if (variant === "base") return null;
  const variantsDir = path.resolve(task.variantsDir);
  const variantDir = path.join(variantsDir, variant);
  if (!fs.existsSync(variantDir) || !fs.statSync(variantDir).isDirectory()) {
    throw new Error(`Unknown variant "${variant}" for task ${task.id}`);
  }
  return variantDir;
}

function initWorkspaceRepo(workspaceDir) {
  runGit(["init", "-q", "-b", "main"], workspaceDir);
  runGit(["add", "-A"], workspaceDir);
  runGit(
    [
      "-c",
      "user.name=eval-fixture",
      "-c",
      "user.email=eval@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-q",
      "-m",
      "fixture base",
      "--no-gpg-sign",
    ],
    workspaceDir,
  );
  return runGit(["rev-parse", "HEAD"], workspaceDir);
}

function createIsolatedMetaDirs(rootDir, label) {
  const metaDir = path.join(rootDir, ".eval", label);
  const homeDir = path.join(metaDir, "home");
  const sessionDir = path.join(metaDir, "session");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(sessionDir, { recursive: true });
  return { homeDir, sessionDir };
}

export function materializeWorkspace({ task, rootDir, label, variant = "base" }) {
  assertValidLabel(label);
  const resolvedRoot = path.resolve(rootDir);
  const workspaceDir = path.join(resolvedRoot, label);
  if (fs.existsSync(workspaceDir)) {
    throw new Error(`Workspace already exists: ${workspaceDir}`);
  }
  const variantDir = resolveVariantDir(task, variant);
  const baseDir = path.resolve(task.baseDir);
  const fixtureDigest = computeFixtureDigest(task);

  fs.mkdirSync(resolvedRoot, { recursive: true });
  fs.cpSync(baseDir, workspaceDir, { recursive: true });
  const startingCommit = initWorkspaceRepo(workspaceDir);
  if (variantDir) {
    fs.cpSync(variantDir, workspaceDir, { recursive: true });
  }
  const { homeDir, sessionDir } = createIsolatedMetaDirs(resolvedRoot, label);

  return {
    taskId: task.id,
    label,
    variant,
    workspaceDir,
    gitDir: path.join(workspaceDir, ".git"),
    homeDir,
    sessionDir,
    startingCommit,
    fixtureDigest,
    startingPoint: {
      taskId: task.id,
      baseCommit: startingCommit,
      fixtureDigest,
    },
  };
}

export function createIsolatedWorkspaces({ task, rootDir, labels, variants = {} }) {
  if (!Array.isArray(labels) || labels.length === 0) {
    throw new Error("labels must be a non-empty array");
  }
  if (new Set(labels).size !== labels.length) {
    throw new Error("labels must be unique");
  }
  const result = {};
  for (const label of labels) {
    result[label] = materializeWorkspace({
      task,
      rootDir,
      label,
      variant: variants[label] ?? "base",
    });
  }
  const first = result[labels[0]];
  for (const label of labels.slice(1)) {
    const workspace = result[label];
    if (
      workspace.startingCommit !== first.startingCommit ||
      workspace.fixtureDigest !== first.fixtureDigest
    ) {
      throw new Error(`Workspaces for task ${task.id} do not share the same starting point`);
    }
  }
  return result;
}
