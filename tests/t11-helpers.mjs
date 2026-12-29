import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runPi, SOURCE_LABEL } from "./harness.mjs";

export const QUESTION = "WAIT_CONFIRMATION?";
export const SENTINEL = "SENTINEL_SHOULD_NOT_BE_REQUESTED";

export function git(project, cwd, args, options = {}) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: project.home,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      ...(options.env ?? {}),
    },
  });
  if (!options.allowFailure) {
    assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result;
}

export function configureRepo(project, cwd) {
  git(project, cwd, ["config", "user.name", "T11 Test"]);
  git(project, cwd, ["config", "user.email", "t11@example.invalid"]);
  git(project, cwd, ["config", "commit.gpgsign", "false"]);
}

export function initRepo(project, cwd = project.projectDir) {
  git(project, cwd, ["init", "-q", "-b", "main"]);
  configureRepo(project, cwd);
}

export function writeProjectFile(project, cwd, path, content) {
  const target = join(cwd, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

export function commitProjectFiles(project, cwd, message, files) {
  for (const [path, content] of Object.entries(files)) {
    writeProjectFile(project, cwd, path, content);
  }
  git(project, cwd, ["add", "-A"]);
  git(project, cwd, ["commit", "-q", "-m", message]);
}

export function createCleanRepo(project) {
  const cwd = project.projectDir;
  initRepo(project, cwd);
  commitProjectFiles(project, cwd, "base", { "tracked.txt": "base\n" });
  return cwd;
}

export function createConflictRepo(project, options = {}) {
  const cwd = project.projectDir;
  initRepo(project, cwd);
  commitProjectFiles(project, cwd, "base", {
    "shared.txt": "line1\nbase line\nline3\n",
    "tracked.txt": "tracked base\n",
  });
  git(project, cwd, ["config", "merge.conflictStyle", options.diff3 === false ? "merge" : "diff3"]);
  git(project, cwd, ["checkout", "-q", "-b", "side"]);
  writeProjectFile(project, cwd, "shared.txt", "line1\nside line\nline3\n");
  git(project, cwd, ["commit", "-q", "-am", "side"]);
  git(project, cwd, ["checkout", "-q", "main"]);
  writeProjectFile(project, cwd, "shared.txt", "line1\nmain line\nline3\n");
  git(project, cwd, ["commit", "-q", "-am", "main"]);
  git(project, cwd, ["merge", "side"], { allowFailure: true });
  if (options.mixed !== false) {
    writeProjectFile(project, cwd, "tracked.txt", "staged change\n");
    git(project, cwd, ["add", "tracked.txt"]);
    writeProjectFile(project, cwd, "note.txt", "untracked note\n");
  }
  return cwd;
}

export function resetProjectRepo(project) {
  for (const entry of readdirSync(project.projectDir)) {
    if (entry === "bin") continue;
    rmSync(join(project.projectDir, entry), { recursive: true, force: true });
  }
}

export function runPairedWithReset(project, setup, options = {}) {
  resetProjectRepo(project);
  setup(project);
  const baseline = runPi(project, { ...options, product: false });
  resetProjectRepo(project);
  setup(project);
  const loaded = runPi(project, { ...options, product: true });
  return { baseline, loaded };
}

export function e03BaseHint(path, count = 1) {
  if (path && count === 1) {
    return `${SOURCE_LABEL} git status 显示未合并路径 ${path}；请先解决冲突标记，不要直接暂存或提交。`;
  }
  if (path && count > 1) {
    return `${SOURCE_LABEL} git status 显示 ${count} 个未合并路径（含 ${path}）；请先解决冲突标记，不要直接暂存或提交。`;
  }
  return `${SOURCE_LABEL} git status 显示 ${count} 个未合并路径；请先解决冲突标记，不要直接暂存或提交。`;
}

export function e07Hint(path, base, ours, theirs, options = {}) {
  const count = options.count ?? 1;
  const hunkCount = options.hunkCount ?? 1;
  const multi = hunkCount > 1 ? `（首处共 ${hunkCount} 处）` : "";
  const phrase = count === 1 ? `未合并路径 ${path}` : `未合并路径 ${path}（共 ${count} 个）`;
  return `${SOURCE_LABEL} git status ${phrase}；此前完整三方标记区间：基线 ${base}、当前侧 ${ours}、传入侧 ${theirs}${multi}。请先解决冲突标记，不要直接暂存或提交。`;
}

export function e04Hint(staged, unstagedOrUntracked) {
  return `${SOURCE_LABEL} git status 同时显示已暂存 ${staged} 项与未暂存/未跟踪 ${unstagedOrUntracked} 项；两类改动可能来源不同，请分别核对暂存区与工作区，不要一并提交。`;
}

export const E05_HINT =
  `${SOURCE_LABEL} 此前可见工作区存在改动；本次 git add -A/--all 为全仓范围暂存，可能包含任务外改动，请核对暂存范围（不推断实际入索引的文件）。`;

export function e06Hint(count) {
  return `${SOURCE_LABEL} 本次 git clean 预览列出 ${count} 个将删除目标；请先核对目标与授权范围，这不授权执行删除。`;
}
