# /publish 发版 skill 设计（短设计，已获用户批准）

日期：2026-12-11
状态：用户已在对话中批准（三个决策见下）

## 1. 意图

把本仓库已验证的社区插件发版流程固化成项目级 skill：用户在仓库下输入 `/publish` 即完成一次发版（抬版本号 → 验证 → 推 main → 打裸版本 tag → CI 产出 Release → 盯守汇报），不再依赖对话里临时梳理流程。

## 2. 目标与非目标

- 目标：一条命令走完发版；防住已知坑（v 前缀 tag、三处版本号漏改、CI 无把关的窗口期、已发布 tag 不可改）
- 非目标：不做首次上架提交（community.obsidian.md 手动流程，仅一次）；不管 README 更新（推默认分支即生效，无需发版）；不自动改 minAppVersion
- 反目标：模型自作主张触发发版；把发版授权扩散到当次以外的推送

## 3. 路线选择

- 选定：项目级 skill `.claude/skills/publish/SKILL.md`，随仓库提交，任何会话可用
- 弃选：全局 skill（发版规则是本仓库特有的）；`.claude/commands/publish.md` 旧式命令（用户点名要 skill，且 skill 支持 disable-model-invocation）

## 4. 用户已定的三个决策

1. 推送授权：输入 `/publish` 本身即视为对当次发版的推送授权（推 main＋推 tag），测试通过后直接推，不再二次确认；授权仅限当次
2. 版本号：无参数时按上个 tag 以来的提交推断（fix→patch、feat→minor、破坏性变更→major），推断结果给用户确认；带参数（`minor`／`major`／`2.0.0`）直接采用
3. CI 盯守：盯到 Release 产出，验证三附件齐全并报告链接；失败按规则处理

## 5. 行为设计（七步）

1. 前置检查：main 分支、工作区干净（有其他会话未提交改动即停）、`git pull origin main`、目标 tag 不存在、gh 已登录
2. 定版本号：见决策 2；显式版本号必须大于 manifest 当前版本
3. 抬版本号＋验证：按全局约定开工作树，同步改 manifest.json／package.json／versions.json（新行沿用 manifest 现有 minAppVersion），跑 `npm test && npm run build`（涉时区断言按项目约定 `TZ=UTC npm test` 复跑），提交 `chore(release): <version>`
4. 合回 main＋推送：主仓库 `git pull origin main` → merge → 推 main → 打裸版本号 tag（禁止 v 前缀，原因写进 skill）→ 推 tag
5. 盯 CI：`gh run watch` 盯 release workflow 至结束
6. 失败处理：CI 失败且 Release 未产出 → 修复后删 tag 重打同版本；Release 已产出 → 必须抬更高版本号发新 Release，禁止改已发布 tag
7. 收尾汇报：版本号、Release 链接、目录几小时内自动抓取、无需再碰 community.obsidian.md

## 6. 实现要点（builder 可自行定的细节除外）

- frontmatter：`name: publish`、中文 description、`argument-hint: [minor|major|x.y.z]`、`disable-model-invocation: true`（官方文档已核实字段存在）；参数经 `$ARGUMENTS` 注入
- 不设 allowed-tools 预授权（推送授权由用户输入行为赋予，权限模式照常把关）
- skill 正文用中文，面向执行 agent，命令与路径精确可复制
- 已在工作树中的会话执行时不再嵌套 EnterWorktree，就地完成抬版本号步骤

## 7. 验证口径

skill 是 prose 不是代码，无 vitest 可跑；验证 = frontmatter YAML 可解析＋正文覆盖七步与全部防坑规则＋引用的命令/文件与仓库事实一致（npm scripts、release.yml、versionMeta.test.ts）