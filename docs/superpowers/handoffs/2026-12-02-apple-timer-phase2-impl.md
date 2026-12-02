# Apple Timer 二期实施交接简报：presence 计划与实现（phase-2 impl handoff）

> 面向：接手二期实施的新会话（用户更换模型 key 后开工）。本简报自包含。
> 任务名（clw 用）：`implement-presence-phase2`
> 前置状态：分析与设计已在前一会话完成，**设计文档已获用户批准**（2026-12-02，「先这么定」，无修改要求）；计划与实现尚未开始

## 1. 【背景】

1. 项目：`obsidian-apple-timer`——Obsidian 番茄钟插件，品牌「苹果钟 / Apple Timer」，**用户可见字符串禁用 pomodoro**（仓库根 CLAUDE.md 最高优先规则，例外仅 manifest description 与 README 首句检索词）
2. v1 已定稿：tag `v1.0.0`（main=`57115d4`），179 个 vitest 测试全绿，`npm run lint` 0 error；架构为严格分层——纯逻辑零 obsidian import（`src/timer/engine.ts` 状态机、`src/records/format.ts|stats.ts` 等）+ Obsidian 胶水层（注入接缝模式，范本见 `src/records/store.ts` 的 VaultIO）；esbuild 单文件 main.js，运行时零第三方依赖，`isDesktopOnly: false`
3. 二期目标：多人各自在自己的 vault 中工作，实时互看专注状态（阶段/倒计时/今日数；标题与任务摘要逐对 opt-in）。红线：端点全部用户显式配置且默认关、绝不内置官方/公共中继、无遥测
4. 已批准的设计（本简报的唯一实施依据）：`docs/superpowers/specs/2026-12-02-apple-timer-presence-design.md`，核心决策：
   - 传输形态 = 方案 B：用户自托管零依赖 Node relay 脚本（仓库 `relay/` 目录，不进 bundle 不进 release 工件）+ 插件纯 outbound 客户端
   - 客户端 HTTP 用 **Obsidian `requestUrl`**（不是 plain fetch——webview CORS 预检会打破 relay 的「未认证一律 404 沉默」，且移动端 `http://` 有 ATS 拦截风险；`requestUrl` 属 Obsidian API，v1「零 Node 模块」约束一字不改）
   - 两级身份：`personId`（data.json，随 vault iCloud 同步 = 人级）+ `deviceSuffix`（localStorage = 设备级）→ relay 主键 `memberSlotId = personId.suffix`；UI 按 personId 合并一人一卡
   - 倒计时传 `remainingMs`（发送瞬间值）+ 接收方本地插值，不传绝对时刻（时钟偏移免疫）；stale 用 relay 时钟差判定
   - wire 协议：POST `/apple-presence/v1/presence` + GET `/apple-presence/v1/room?me=<personId>`（`me` 用于 private/title 逐对过滤）；房间 token 认证，常数时间比较
   - 引擎零改动：PresenceClient 纯订阅 `engine.on(...)` + 3s 轮询兜底
5. **已知最大风险（builder 评审发现，未实测）**：移动端 `requestUrl` 对 `http://` 局域网地址的可达性只有推断、没有实证。设计 §13.0 已规定：**实现期第一个任务 = 开工冒烟**（桌面 + 移动真机各对本地 relay 跑通一次 GET/POST）；不通过 → 停止实现、回设计文档修订，禁止带病硬写
6. 仓库状态：origin = `git@github.com:KURANADO2/obsidian-apple-timer-.git`，main 已推送（设计文档合并后的最新 commit 以 `git log` 为准）；`.github/workflows/release.yml` 与 `versions.json` 就位（tag 触发构建，校验 tag 与 manifest 版本一致）；合并纪律 = 主目录 `git pull origin main` → merge → **永不自动 push**
7. 登记簿 `~/.claude/followups/obsidian-apple-timer.md` 另有 4 条与二期无关的 [open] 债务（GUI 感官项 / C1 毫秒双记录 / M6 补记口径 / deferred minors），本任务不要求顺手修，勿混淆

## 2. 【要做什么】（按优先级）

1. 通读设计文档 `docs/superpowers/specs/2026-12-02-apple-timer-presence-design.md`——重点 §8（八问逐条回答）、§9.2（身份模型 + wire 协议）、§9.4（模块分层）、§13（测试策略含 §13.0 冒烟）、§15（全部决策记录）；辅以 `docs/superpowers/handoffs/2026-12-01-apple-timer-phase2.md` §4（工程约定）与 §4.6（GUI CDP 验证配方）
2. 走 `superpowers:writing-plans` 产出实施计划，落 `docs/superpowers/plans/2026-12-02-apple-timer-presence-plan.md` 并 git 提交；**计划的第一个任务必须是设计 §13.0 开工冒烟**；计划交用户选执行方式（executing-plans 或 subagent-driven）
3. 实现期纪律：EnterWorktree（baseRef=head，目录名唯一）；纯逻辑 TDD（`src/presence/protocol.ts`、`peerStore.ts`、`relay/relay-core.mjs`、注入式 `client.ts` 全部先红后绿）；新增文件按设计 §9.4 分层表；品牌词禁 pomodoro；记录行格式与 v1 引擎零改动
4. 完成后：合并入 main（先 `git pull origin main`，冲突当场解决并按项目约定验证，永不 push）；manifest 版本升 `1.1.0`（设计 §15.5 提案）；ExitWorktree
5. GUI 活体验证按设计 §13.3 + phase2 简报 §4.6 配方（Obsidian `--remote-debugging-port=9222` + 自写 CDP 驱动）；验证完提醒用户以普通方式重启 Obsidian 关闭调试端口

## 3. 【关键文件】

| 路径 | 作用 |
|------|------|
| `docs/superpowers/specs/2026-12-02-apple-timer-presence-design.md` | **已批准设计，实施唯一依据** |
| `docs/superpowers/handoffs/2026-12-01-apple-timer-phase2.md` | v1 现状快照、工程约定 §4、GUI CDP 配方 §4.6 |
| `docs/superpowers/specs/2026-12-01-apple-timer-design.md` | v1 设计（§5 约束、§10 二期预留与红线原文） |
| `CLAUDE.md`（仓库根） | 品牌词规则、记录格式变更须知、开发流程约定 |
| `src/timer/engine.ts` | `engine.on` 事件总线——只订阅，禁止改动 |
| `src/main.ts` | 接线层：PresenceClient 实例化点、`getTodayStats()`、1s 主心跳 |
| `src/records/store.ts` | VaultIO 注入接缝范本（`client.ts` 照此模式） |
| `src/ui/timerView.ts` | 面板：peer 区追加在「今日小结」之下 |
| `src/settings.ts` | 设置：新增 Presence 组（设计 §10 清单） |
| `tests/`（含 `obsidian-stub.ts`） | vitest 基线 179 个测试；stub 经 alias 顶替 obsidian 包（`requestUrl` 需在 stub 中补充） |
| 新增 `src/presence/{protocol,peerStore,client}.ts` | 客户端三层（设计 §9.4） |
| 新增 `relay/{relay-core.mjs,apple-presence-relay.mjs,README.md}` | 自托管 relay（设计 §9.3） |

## 4. 【验收标准】

1. `npm test` 全绿：v1 的 179 个测试零改动通过 + 新增用例全绿；`npm run lint` 0 error
2. 开工冒烟有记录：桌面 + 移动真机 `requestUrl` 对本地 relay 的 GET/POST 各一次成功（含移动端 `http://` 地址）；失败则实施中止并回设计修订
3. relay 集成测试覆盖设计 §13.2：404 沉默（未知路径/错 token/缺 token）、private 按 `?me=` 过滤（命中/缺省剥除/冒充场景记录）、413/400 边界、24h 驱逐
4. GUI 活体验证通过设计 §13.3 清单：同机双 vault 双窗口互见且 slotId 唯一（两卡并存）、状态翻转秒级到达、杀 relay 后 stale 灰显与恢复、title 逐对 opt-in、看/被看双开关四组合矩阵、桌面窗口最小化 10 分钟轮询连续性（不连续 → 触发 §9.4 Web Worker 预案）
5. 反目标自证：主开关关闭时零网络包、零定时器（机制见设计 §8.6，验证方法实施者定）；relay 进程无任何磁盘写入
6. `grep -ri pomodoro` 对 src/ 与 relay/ 的新增用户可见字符串零命中（manifest/README 首句既有例外不算）；`tests/recordFormat.test.ts` round-trip 与 legacy 用例原样通过（记录格式零改动）
7. 分支已合入本地 main（未 push）；manifest version = 1.1.0；登记簿销单完成

修复完成并验证通过后，把 ~/.claude/followups/obsidian-apple-timer.md 中对应条目的状态改为 [done] 销单；条目格式与登记规则见 ~/.dotfiles/claude/CLAUDE.tmux.md「待办登记簿」一节。
