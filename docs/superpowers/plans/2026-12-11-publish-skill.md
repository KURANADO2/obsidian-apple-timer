# /publish 发版 skill 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新建项目级 skill `.claude/skills/publish/SKILL.md`，用户输入 `/publish` 即按已批准设计走完一次社区插件发版。

**Architecture:** 单文件 prose skill（YAML frontmatter＋中文七步流程正文），无运行时代码；正确性靠「与仓库事实核对＋防坑规则齐备」验证，而非单测。

**Tech Stack:** Claude Code skills（frontmatter 字段已对照 code.claude.com/docs/en/skills 核实）、git、gh CLI、npm scripts。

**Spec:** `docs/superpowers/specs/2026-12-11-publish-skill-design.md`

## Global Constraints

- 一切用户可见字符串禁止 pomodoro（项目 CLAUDE.md 品牌规则）；skill 正文中文叙述用全角标点，代码/命令/路径内保持半角
- tag 必须裸版本号（`1.3.2`），禁止 `v` 前缀；原因：目录按 manifest.version 字面值匹配 Release
- 三处版本号同步：manifest.json、package.json、versions.json 补 `"<version>": "<minAppVersion>"`（minAppVersion 读 manifest 现值，不硬编码）
- 推送授权仅限当次 `/publish` 调用；skill 不得声明对其他场景的推送授权
- 永远不 force-push、不改已发布 tag；Release 已产出后修复必须抬更高版本号
- 工作流文件 `.github/workflows/release.yml` 只在 tag push 触发；合并入 main 无 CI 把关，故推 tag 前必须本地 `npm test && npm run build` 通过

## Review Focus

 prose skill 没有可执行测试，以下失败模式各由 Task 1 的核对步骤钉死：

1. v 前缀 tag 溜进流程 → 正文必须含「禁止 v 前缀」及字面匹配原因（核对项 G1）
2. versions.json 漏改 → 正文必须点名三处文件与 versionMeta.test.ts 守护（G2）
3. 工作区脏/落后远程时照推 → 前置检查必须含 clean＋pull＋tag 不存在＋gh 登录（G3）
4. 推断版本重复或倒退 → 显式版本必须大于 manifest 现值、tag 已存在即停（G4）
5. Release 已产出却重打同版本 tag → 失败处理必须区分「未产出可重打／已产出必须抬版本」（G5）

---

### Task 1: 编写 SKILL.md

**Files:**
- Create: `.claude/skills/publish/SKILL.md`

**Interfaces:**
- Consumes: spec 七步流程；仓库事实（`npm test`＝vitest run、`npm run build`＝tsc＋esbuild、release workflow 文件名 release.yml、Release 三附件 main.js/manifest.json/styles.css）
- Produces: 用户可输入的 `/publish` 命令；正文即执行 agent 的操作规程，无下游代码依赖

- [ ] **Step 1: 写 frontmatter（字段与值钉死）**

```yaml
---
name: publish
description: 发布一个新版本到 Obsidian 社区插件市场：抬三处版本号、本地验证、推 main、打裸版本号 tag、盯 CI 产出 Release 并汇报。仅限用户手动输入 /publish 触发；输入即视为对当次发版推送（main＋tag）的授权
argument-hint: [minor|major|x.y.z]
disable-model-invocation: true
---
```

不设 allowed-tools。

- [ ] **Step 2: 写正文七节（结构与钉死内容如下，行文由实现者组织）**

开头一段：参数为 `$ARGUMENTS`；声明授权仅限当次；已在工作树中则就地执行、不嵌套 EnterWorktree。

1. 前置检查：`git status --porcelain` 非空即停（其他会话改动，禁止删/滚/盖）；当前分支必须 main；`git pull origin main`；`gh auth status` 失败即停
2. 定版本号：`git describe --tags --abbrev=0` 取上个 tag，`git log <tag>..HEAD --oneline` 列提交；`$ARGUMENTS` 为空→推断（含 BREAKING CHANGE 或 `!`→major；有 feat→minor；否则 patch），用 AskUserQuestion 给确认（选项：确认推断值／改 patch／改 minor／改 major）；为 minor/major/patch→基于 manifest.version 递增；为 x.y.z→直接采用但必须大于 manifest.version 且同名 tag 不存在，否则停
3. 抬版本号＋验证：EnterWorktree→改三处（versions.json 新行的 minAppVersion 读 manifest 现值）→`npm test && npm run build`→`TZ=UTC npm test` 复跑→提交 `chore(release): <version>`
4. 合回＋推送：主仓库 `git pull origin main`→`git merge <分支>`（冲突当场解决）→ExitWorktree remove→`git push origin main`→`git tag <version>`（裸版本号，写明禁止 v 前缀及字面匹配原因）→`git push origin <version>`
5. 盯 CI：`gh run list --workflow=release.yml --limit 5` 找到该 tag 的 run→`gh run watch <run-id> --exit-status`
6. 失败处理：run 失败且 `gh release view <version>` 不存在→修复后 `git tag -d <version>`＋`git push origin :refs/tags/<version>` 再重打重推；Release 已存在→必须抬更高版本号走新一轮，禁止改已发布 tag
7. 收尾：`gh release view <version> --json url,assets` 验证三附件齐全→汇报版本号、Release 链接、目录几小时内自动抓取、无需再碰 community.obsidian.md；README 改动不需发版

- [ ] **Step 3: 核对防坑规则齐备（G1–G5）**

Run: `grep -n 'v 前缀\|versions.json\|versionMeta\|porcelain\|大于\|已存在\|抬更高版本' .claude/skills/publish/SKILL.md`
Expected: Review Focus 五条各有命中；缺哪条补哪条

- [ ] **Step 4: 验证 frontmatter 可解析**

Run: `node -e "const s=require('fs').readFileSync('.claude/skills/publish/SKILL.md','utf8');const m=s.match(/^---\n([\s\S]*?)\n---/);if(!m)throw Error('no frontmatter');for(const k of ['name','description','argument-hint','disable-model-invocation'])if(!m[1].includes(k))throw Error('missing '+k);console.log('frontmatter OK')"`
Expected: `frontmatter OK`

- [ ] **Step 5: Commit**

```bash
git add .claude/skills/publish/SKILL.md docs/superpowers/specs/2026-12-11-publish-skill-design.md docs/superpowers/plans/2026-12-11-publish-skill.md
git commit -m "feat(skills): add /publish to run the marketplace release flow end to end"
```

### Task 2: 与仓库事实交叉核对＋合入 main

**Files:**
- Modify（仅当核对发现不一致）: `.claude/skills/publish/SKILL.md`

**Interfaces:**
- Consumes: Task 1 的 SKILL.md；仓库现状（package.json scripts、release.yml、tests/versionMeta.test.ts）
- Produces: 合入本地 main 的成品；不推送（推送需用户另行允许）

- [ ] **Step 1: 逐项核对正文引用与仓库事实**

核对清单：`npm test`/`npm run build` 存在于 package.json scripts；workflow 文件名 release.yml；三附件名与 release.yml 的 files 一致；versions.json 守护测试名 versionMeta.test.ts；manifest 现值 1.3.1（skill 不得硬编码版本号，一律运行时读取）。发现不一致即改 SKILL.md 并 amend 进 Task 1 提交

- [ ] **Step 2: 合入本地 main（全局约定顺序）**

主仓库工作目录：`git pull origin main`→`git merge worktree-publish-skill`→`npm test && npm run build` 验证无断裂→ExitWorktree remove。禁止 push；完成后告知用户 skill 已可用（新会话或 / 菜单可见 /publish），推送与否由用户定