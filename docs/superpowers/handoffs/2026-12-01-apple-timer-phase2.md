# Apple Timer 二期交接简报：多人在线互看（phase 2 handoff）

> 面向：接手二期的新会话。本简报自包含；配合 `docs/superpowers/specs/2026-12-01-apple-timer-design.md` §10 与仓库根 `CLAUDE.md` 阅读。
> 你的任务流程：分析 → 设计（走 superpowers:brainstorming，产出设计文档交用户批准）→ 计划（writing-plans）→ 实现（executing-plans 或 subagent-driven）。不要跳过设计直接写代码。

## 1. 二期目标（用户原始需求，spec §10 已确认场景）

两人（或多人在内）各自在**自己的 vault** 中工作，能**实时**看到对方的番茄状态：

1. 是否在专注（phase / running）
2. 剩余时间
3. 今日完成数
4. 当前标题 / 任务摘要（**可选**，隐私敏感，必须逐对 opt-in）

合规红线（spec §10，不可谈判）：

1. 所有网络端点必须由用户**显式配置**，默认关闭，README 明示
2. **绝不内置任何官方/公共中继服务器**
3. v1 的「无遥测」承诺延续：除用户配置的点对点/自建端点外无任何外发

## 2. v1 现状快照（接手时的地面真相）

1. 仓库：`obsidian-apple-timer`，main = `57115d4`（tag `v1.0.0` 指于此）。**无 remote、未 push**——GitHub 建仓、push、向 obsidianmd/obsidian-releases 提 PR 均未做，等用户指令；二期开工前是否需要先 push 由用户定
2. 架构（严格分层，二期必须延续）：
   - 纯逻辑零 obsidian import：`src/timer/engine.ts`（状态机）、`src/format/time.ts`、`src/records/format.ts|stats.ts`、`src/anchor/taskLine.ts`、`src/ui/viewHelpers.ts`
   - Obsidian 胶水：`src/records/store.ts`（VaultIO 接缝 + fake 可测）、`src/sound/sound.ts`、`src/ui/*`、`src/settings.ts`、`src/main.ts`（只接线）
   - 测试：vitest，`tests/obsidian-stub.ts` 经 vitest alias 顶替 obsidian 包（npm 包无运行时代码）；当前 179/179 绿；`npm run lint` 0 error（18± warning 为文案取舍）
   - 构建：esbuild 单文件 main.js，format cjs，external obsidian/electron/node 内建；**运行时零第三方依赖**（只用 Obsidian API + Web API；移动端可用，isDesktopOnly: false）
3. **为二期预留的三个钩子（spec §10 明确要求）**：
   - `TimerEngine.on(cb): () => void` 事件总线：`TimerEvent { type, snapshot, record? }`，type 含 focus-started/completed/abandoned、break-started/completed/skipped、paused/resumed/interruption。**二期传输层订阅它即可，不要改引擎**
   - 记录行 `author` 字段 + 设置项 author（多人归属预留）
   - `todayStats` 内存计数 + `getTodayStats()`（面板今日小结数据源）
4. 设置/持久化：data.json = `{ settings, snapshot }`；`SnapshotPersistence`（main.ts）负责节流+备忘+rulingPending 门闩；设置读写走 `getSettings()/saveSettings()`
5. UI：侧边面板 `TimerView`（环/阶段/锚点/标题/按钮/苹果串/今日小结）、状态栏 `StatusBarDisplay`、重启裁定弹框 `ExpiredSessionModal`、任务选择器 `TaskSuggestModal`。二期「互看」UI 大概率是面板新增 peer 区 + 命令/设置入口
6. dev-vault 手动/自动化验证环境已在主仓库目录建好：`dev-vault/.obsidian/plugins/apple-timer` 符号链接回仓库根；dataview 已复制入 dev-vault 且 enableDataviewJs=true；夹具 `Tasks Test.md`、`DV Test.md`、`test-sound.wav` 在 dev-vault 根

## 3. 数据格式契约（对外稳定，改动需兼容层）

记录行（focus 🍎 / break 🍏，字段空格分隔、圆括号内联字段）：

```
- 🍎 (title:: 标题) (start:: 2026-12-01 10:00) (end:: 2026-12-01 10:25) (dur:: 25) (status:: done) (kind:: focus) (interruptions:: 1) (anchor:: [[Note#^apple-a1b2c3]]) (author:: jing)
```

dataview 实测结论（2026-12-01 活体验证，**改格式前必读**）：

1. 字段必须空格分隔：相邻圆括号会让 dataview 丢隔位字段
2. 时间值必须 `YYYY-MM-DD HH:mm` 空格格式：T 格式被解析为 DateTime 后阅读视图被本地化渲染出秒/区域格式，很丑；空格格式是字符串、原样显示、字典序即时间序
3. `task` 键名被 dataview 列表内建属性占用 → 用 `anchor`
4. 方括号 `[key:: v]` 阅读视图显示键名、圆括号不显示（标题字段化就是为了阅读视图芯片间距统一）
5. 解析层兼容全部历史形态（无 kind、纯文本标题、T 格式、相邻括号、旧 task:: 键）——`parseRecordLines` 是兼容层入口，新增格式改动必须加 legacy 用例

## 4. 工程约定（硬性）

1. 仓库根 `CLAUDE.md`：**品牌词规则**——用户可见字符串禁止 pomodoro（替换词 session / focus session / apple）；例外仅 manifest description 与 README 首句的 "Pomodoro Technique" 检索词、README 免责声明原文；内部标识符新代码避开 pomo/pomodoro
2. TDD：纯逻辑先写失败测试；obsidian 胶水层手动/自动化验证；每次修复 RED→GREEN→全量绿
3. 工作树：写代码任务先 EnterWorktree（baseRef=head）；完成合并入 main（先 pull——当前无 remote 则跳过）、**永不自动 push**
4. 跨会话待办登记簿：`~/.claude/followups/obsidian-apple-timer.md`（SessionStart hook 会注入未闭条目）；结论里写「建议另起单」必须同步登记
5. README 规范：`~/.dotfiles/claude/rules/readme.md`；README 正文英文为主、≤150 行目标、Known limitations 独立节
6. GUI 自动化验证配方（v1 活体验证用过，/tmp/at-gui 可能已清空，按此重建）：
   - `open -a Obsidian --args --remote-debugging-port=9222`；`curl 127.0.0.1:9222/json` 列窗口 target（**每个 Obsidian 窗口是独立 CDP target**，设置页是独立窗口、且其上下文没有 `app` 全局——UI 点击在设置窗口发、状态断言回 vault 窗口读）
   - 自写 ~100 行 Node CDP 驱动（Runtime.evaluate / Input.dispatchMouseEvent / Page.captureScreenshot；Node 22 自带 WebSocket+fetch 零依赖）
   - 坑：osascript 控 Obsidian 会被 macOS TCC 权限卡住 → 用 `pkill -TERM -x Obsidian`；强杀后 obsidian.json 的窗口 open 标志丢失 → 重启前往 `~/Library/Application Support/obsidian/obsidian.json` 补 `"open":true`；合成 click 对 Obsidian 建议列表无效时用 CDP Input 域可信事件
   - 验证完提醒用户以普通方式重启 Obsidian 关闭调试端口（端口=该 Obsidian 实例的完整控制权）

## 5. 未闭债务（接手时已知，勿重复排查）

登记簿 `~/.claude/followups/obsidian-apple-timer.md` 四条 [open]：

1. GUI 剩余感官项：内置音听感、桌面通知肉眼、Minimal 主题、移动端抽查、跨日归零、skip-break 命令活体
2. C1 残留毫秒级双记录窗口（裁定写入后、快照清除前崩溃 → 重弹框可重复补记；加固方案：按 (startMs,endMs) 去重）
3. M6 过期补记时长用当前 config 而非快照差值
4. deferred minors 包：M1 写失败仍计数 / M2 跨午夜竞态 / M3 onunload 丢 trailing 写 / M5 appendBlockIdViaVault 死代码 / M7 recordFolder 无校验（实测 / 开头被 Obsidian 规范化，行为安全）

另：dev-vault 历史日志行缺 `(kind:: …)` 字段（阅读视图比新行少一个芯片），用户未裁决是否批量补

## 6. 二期设计输入（spec §10 候选 + v1 实战教训，供 brainstorming 起点）

传输候选（spec 列过，取舍待二期设计评审）：

1. **Tailscale/局域网直连 + 插件内置轻量 HTTP 服务**：桌面 Node 可监听；**移动端无法监听 → 只能做查看方单向拉取**（角色不对称要在设计里明确）
2. **复用 obsidian-local-rest-api**：用户已装，但要求对方也装且暴露面大
3. **用户自建 WebSocket 中继**：浏览器原生 WebSocket 零依赖可行，但运维负担转嫁用户

设计时必须回答的问题（v1 教训推导）：

1. **时钟偏移**：v1 引擎用绝对 endsAtMs 抗本机休眠；跨机器广播剩余时间时，传 endsAt（接收方用自己时钟算，偏移容忍）还是传 remaining（免偏移但暂停语义复杂）？二选一并写明
2. **presence 语义**：掉线/休眠/关 app 的_peer 状态如何显示（last-seen 过期灰显？）；心跳间隔与 vault 同步冲突无关（不走 vault）
3. **配对与认证**：端点 URL 手填？配对码？共享 token？防陌生人扫端口
4. **隐私粒度**：标题/任务摘要逐对 opt-in（spec 要求）；默认只广播 phase/剩余/今日数
5. **多人扩展**：两人起步但协议别写死 2 人（spec 说「多人」）
6. **市场合规**：网络行为默认关 + README 明示（红线）；审核对监听端口的态度预研
7. **零第三方依赖约束**：fetch/WebSocket 用浏览器原生；若选 HTTP 服务端，Node http 模块在桌面可用但**违反 v1「不用 Node 专属模块」约束**——该约束是为移动端可用而设，二期需要正式修订约束表述（桌面监听、移动只读），写进 spec 修订并由用户批准
8. **与 v1 事件总线对接**：传输层 = `engine.on(...)` 的订阅者 + 快照 periodic 广播；收到 peer 状态渲染到面板 peer 区；今日数可直接传 v1 的 todayStats

## 7. 建议的第一批动作

1. 读：本简报、spec §10、CLAUDE.md、`src/main.ts`（接线全貌）、`src/timer/engine.ts`（事件总线）
2. superpowers:brainstorming 与用户过候选传输与隐私模型 → 设计文档落 `docs/superpowers/specs/` 交用户批准
3. writing-plans 出实施计划 → 用户选执行方式
4. 实现期延续 v1 纪律：TDD、worktree、合并入 main 不 push、品牌词、登记簿
