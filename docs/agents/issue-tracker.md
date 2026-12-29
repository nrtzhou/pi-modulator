# Issue tracker: GitHub

规格与任务统一使用 GitHub Issues，通过 `gh` CLI 操作。

- 目标仓库：`nrtzhou/pi-modulator`。操作前用 `git remote -v` 和 `gh repo view --json nameWithOwner` 核对目标，避免发布到上游项目。
- 发布规格或任务：用 `gh issue create` 创建 GitHub Issue。
- 读取任务：用 `gh issue view <number> --json number,title,body,labels,comments,blockedBy` 获取正文、标签、评论和依赖。
- 父子任务：使用 GitHub 原生 Sub-issues，创建子任务时指定 `--parent <parent>`。
- 阻塞关系：使用 GitHub 原生 Issue Dependencies，创建任务时指定 `--blocked-by <n>,<n>`。所有阻塞任务关闭后，任务才可开始。
- 关闭任务：先用 `gh issue comment` 记录实施结果及验证情况，再用 `gh issue close` 关闭。

**PRs as a request surface: no.**
