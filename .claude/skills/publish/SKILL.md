---
name: publish
description: 发布一个新版本到 Obsidian 社区插件市场：抬三处版本号、本地验证、推 main、打裸版本号 tag、盯 CI 产出 Release 并汇报。仅限用户手动输入 /publish 触发；输入即视为对当次发版推送（main＋tag）的授权
argument-hint: [minor|major|x.y.z]
disable-model-invocation: true
---

# /publish —— 发布新版本到 Obsidian 社区插件市场

参数：`$ARGUMENTS`（可选：`patch` / `minor` / `major` / 显式版本号如 `1.4.0`；为空则按提交推断并请用户确认）。

授权声明：用户输入 `/publish` 本身即构成对**当次**发版推送（推 main＋推 tag）的授权，测试通过后直接推送，不再二次确认。此授权仅限当次调用，不扩散到其他任何推送场景。

第 1、2 步检查与第 4 步的合并/推送都在主仓库工作目录执行。若当前会话已在 git 工作树中：先跑 `git log main..HEAD --oneline`，输出为空才允许就地完成抬版本号步骤（不嵌套 EnterWorktree）；非空说明分支带着与本发版无关的提交，停下向用户说明，禁止把无关工作一并发布。

## 1. 前置检查（任一不满足即停，向用户说明）

```bash
git status --porcelain      # 必须为空；非空说明有其他会话的未提交改动，禁止删除/回滚/覆盖
git branch --show-current   # 主仓库必须是 main（工作树就地路径见开头条件）
git pull origin main        # 先跟上远程，冲突在这一步暴露并当场解决
gh auth status              # 必须已登录，否则无法盯 CI 与验证 Release
```

## 2. 定版本号

```bash
git describe --tags --abbrev=0                 # 上个 tag
git log <上个tag>..HEAD --format='%h %s%n%b'   # 本次要发的提交；必须带 body——BREAKING CHANGE 常写在 footer，--oneline 会漏判 major
node -p "require('./manifest.json').version"   # 当前版本
```

- `$ARGUMENTS` 为空 → 推断：提交含 `BREAKING CHANGE` 或 `!`（如 `feat!:`）→ major；含 `feat` → minor；否则 → patch。把提交清单与推断结果列给用户，用 AskUserQuestion 确认（选项：确认推断值／改 patch／改 minor／改 major）
- 参数为 `patch`/`minor`/`major` → 基于 manifest.version 对应位递增
- 参数为显式 `x.y.z` → 直接采用，但必须**大于** manifest 当前版本，否则停

无论哪条路径，定出 `<version>` 后统一做 tag 存在性检查（撞上的往往是上次失败发版遗留的 tag）：

```bash
git rev-parse <version>                  # 应报错：本地 tag 不存在
git ls-remote --tags origin <version>    # 输出应为空：远端 tag 不存在（只查本地会漏掉远端独有的 tag）
```

任一命中即停，向用户说明。

## 3. 抬版本号＋本地验证

EnterWorktree（名字如 `release-<version>`）→ 同步改三处：

1. `manifest.json` 的 version
2. `package.json` 的 version
3. `versions.json` 补一行 `"<version>": "<minAppVersion>"` —— minAppVersion 读 manifest 现值，不要硬编码；`tests/versionMeta.test.ts` 守着这一处，漏改会测试失败

```bash
npm ci                    # 新工作树没有 node_modules，必须先装依赖
npm test && npm run build
TZ=UTC npm test   # 复跑确认确定性（env.TZ 已钉死，外部变量不生效；多 TZ 实证需临时 config 覆盖 env.TZ）
```

全绿后提交 `chore(release): <version>`（只挑这三个文件）。本地测试通过 ≠ CI 通过；ci.yml 虽在每次 push main 时把关，但它在推送之后才跑，所以这一步不能省。

## 4. 合回 main＋推送＋打 tag

先 ExitWorktree（**keep**）回到主仓库工作目录再执行下面的命令——harness 禁止工作树会话对主仓库执行 git 命令；且 remove 会连分支带未合并的发版提交一起删，清理必须放在合并验证之后：

```bash
git pull origin main
git merge <分支>   # 冲突当场解决，禁止甩给用户
npm test && npm run build   # 合并后复验（主仓库有 node_modules）；解决过冲突时尤其不可省
```

全绿才继续推送——ci.yml 在 push main 之后才跑，冲突解决结果未经本地验证不得进入公开发布。

清理工作树（此时分支已合并，可安全删除）→ 推送 → 打 tag：

```bash
git worktree remove .claude/worktrees/release-<version>
git branch -d worktree-release-<version>
git push origin main
git tag <version>        # 裸版本号！禁止 v 前缀
git push origin <version>
```

**为什么禁止 v 前缀**：目录按 manifest.version 的字面值找同名 Release，`v1.3.2` 永远匹配不上 `1.3.2`，自动审查会报「No release matches your manifest version」挡住上架；release.yml 的 verify 步骤也会显式拒绝带 v 的 tag。

## 5. 盯 CI

```bash
gh run list --workflow=release.yml --limit 5   # 找到本次 tag 触发的 run
gh run watch <run-id> --exit-status
```

CI 依次：npm ci → build → test → 校验 tag 与 manifest 一致且无 v 前缀 → Sigstore 产物溯源签名 → 创建 Release（挂 main.js / manifest.json / styles.css 三附件，自动生成 release notes）。

## 6. 失败处理

- run 失败且 `gh release view <version>` 报 Release 不存在 → 修复问题后可重打同版本 tag：

```bash
git tag -d <version>
git push origin :refs/tags/<version>
# 修复提交合入 main 后重新 git tag <version> && git push origin <version>，回到第 5 步
```

- Release **已存在**（或上架后目录自动审查报错）→ 必须**抬更高版本号**走新一轮发版，禁止修改已发布的 tag

## 7. 收尾汇报

```bash
gh release view <version> --json url,assets
```

验证 main.js / manifest.json / styles.css 三附件齐全 → 向用户汇报：版本号、Release 链接、目录几小时内自动抓取（已安装用户会收到更新提示）、无需再碰 community.obsidian.md。顺带提醒：README 改动不需要发版，目录渲染的是默认分支 HEAD 的 README.md，推送即生效。