# 让专注随处可启动（start-anywhere）设计

日期：2026-12-17
状态：待用户批准
分支：worktree-start-anywhere

## 1. 意图与背景

现在启动专注必须人在 Obsidian 里操作面板或命令。本次把插件升级为「系统级专注入口」，三项改动：

1. **URI 入口**：`obsidian://apple-timer` 协议处理器，iOS 快捷指令、Alfred、Stream Deck、日历自动化都能一键拉起专注。纯本地机制，零网络请求
2. **事件广播**：引擎状态变化对外广播 workspace 事件，Templater、dataviewjs、用户脚本可自行订阅，生态自己长出来
3. **全库任务速选**：面板 Pick task 的数据源从「当前笔记」扩为「全库未勾选任务」，模糊搜索，「想专注某件事」与「那篇笔记恰好开着」解耦

用户已拍板的口径：

- URI **只做「开始」**，不做暂停/放弃等控制动作，不支持指定任务锚点（2026-12-17 对话确认）
- 事件广播选**全量镜像**（乙案）：引擎全部状态事件统一映射广播，不只完成类
- 全库速选选**打开时现扫**（甲案）：不建常驻索引，实测慢了再升级
- URI 不带 minutes 时**继承面板的一次性时长预设**（`pendingFocusMs`，随快照存活重启）：URI 启动等同于按面板开始键，面板上看到的时长就是会跑的时长；带 minutes 才覆盖（2026-12-17 对话确认，评审问题 3）
- **2026-12-17 用户实测反馈修订**（推翻两条原口径）：①minutes 始终按分钟空间钳制 1～60（`clampDurationMs(ms, 'focus', false)`），不随面板秒模式——原口径在秒模式库把 45 分钟钳成 10 分钟，用户实测抓出；②休息（待开始或运行中）让位给 URI 新专注（`skipBreak(false)`，与右键启动完全一致），专注运行/暂停仍拒绝；③新增 `pick-task` 命令，命令面板可搜，纯键盘打开全库速选

## 2. 目标 / 非目标 / 反目标

**目标**

1. `obsidian://apple-timer?minutes=45&title=写周报` 从系统任意位置拉起一次专注
2. 订阅者能通过 `workspace.on('apple-timer:focus-completed', …)` 拿到完整记录对象
3. 面板 Pick task 能搜到全库任何笔记里的未勾选任务，选中即锚定

**非目标（本次不做）**

1. URI 控制动作（pause/abandon/skip）与任务锚点参数
2. 常驻任务索引（现扫实测慢再立项）
3. 速选的文件夹排除设置（模板目录的任务噪音先接受）
4. 新增设置项（三项功能均无开关，URI 与广播天然被动）
5. manifest 版本号 bump（发版另行走 release 流程）
6. 自定义 checkbox 状态（`[/]`、`[-]`）的速选支持（共享解析层只认标准 checkbox，见 §5.3）

**反目标（做成这样算失败）**

1. URI 到达时打断正在进行的专注（休息让位是右键同款显式语义，不算打断；2026-12-17 反馈修订）
2. 广播把每秒一次的 `tick` 心跳也发出去（订阅者被秒级事件轰炸）
3. 任何用户可见字符串出现 pomodoro（品牌规则，CLAUDE.md）
4. 记录行格式契约被改动（本次零涉及，🍎/🍏 行原样）

## 3. 约束

1. **品牌**：一切用户可见文案避开 pomodoro；内部新标识符避开 pomo 命名
2. **纯逻辑 TDD**：参数解析、事件映射、任务收集合并必须零 obsidian import，vitest 覆盖；obsidian 胶水层走手动/CDP 验证（/tmp/at-gui/cdp.mjs）
3. **音频解锁降级**：URI 拉起没有用户点击手势，`sound.unlock()` 可能失败，完成提示音可能哑。仍照常调用 unlock（桌面端 URI 常伴随窗口聚焦，有机会成功），失败静默；此降级写入 README，不当 bug 修
4. **事件名即对外契约**：发布后内部改名会破坏订阅者。事件名直接复用已稳定运行多版的 `TimerEventType` 字面量，不另造别名
5. **命令 ID 规则**：新增命令 ID 不带 `apple-timer-` 前缀（本次新增 `pick-task`，2026-12-17 反馈）
6. **API 事实**（本地 obsidian.d.ts 已核对）：`Plugin.registerObsidianProtocolHandler(action, handler)`（7308 行，插件卸载自动注销）；handler 收到的 params 是全字符串字典（ObsidianProtocolData）；`ListItemCache.task?: string`（5617 行，空格 = 未勾选）；`workspace.trigger(name, ...data)`（4297 行）

## 4. 方案与取舍（已选定）

### 4.1 URI 入口

只有一条合理路：自有协议处理器。借 Advanced URI 插件转发会引入外部依赖，否决。时长参数走引擎现成的一次性覆盖 `editPendingDuration`（面板改时长同款机制），不动引擎。

### 4.2 事件广播：全量镜像（乙案，用户选定）

- 甲案（只广播完成类）：对外契约最小，但生态拿不到「开始」钩子（如开始专注自动切勿扰）
- **乙案（全量镜像）**：漏斗一行代码，全部事件统一映射，成本与甲案相同。代价是契约面更宽——接受，事件名已稳定
- **tick 除外**（实现者拍板）：tick 是每秒心跳不是状态变化，镜像它等于让全部订阅者每秒陪跑。`shouldBroadcast` 排除 tick，其余 11 种全广播

### 4.3 全库速选：打开时现扫（甲案，用户选定）

- **甲案（现扫）**：元数据缓存定位有未勾选任务的笔记 → 只读这些文件 → 模糊搜索。永远新鲜、零维护；千篇级库首次打开可能等 1～2 秒
- 乙案（常驻索引）：打开秒出，但多一套一致性维护——RecordIndex 至今有两条竞态待办在册，前车之鉴。现扫实测慢再升级
- 丙案（当前笔记先出＋全库懒加载）：双层 UI 复杂度不值，否决

## 5. 设计细节

### 5.1 URI 入口

**URL 形态**：`obsidian://apple-timer?minutes=45&title=写周报`，两参数均可选。

**纯逻辑**（新模块，建议 `src/uri.ts`）：`parseStartParams(params: Record<string, string>) → { minutes: number | null, title: string }`

1. minutes：正整数才接受；缺失/非法 → null（**不调 editPendingDuration**，引擎自然消费当前待定时长——含面板一次性预设 `pendingFocusMs`，即「继承面板预设」口径，不强制设置默认值、不多发 duration-edited 事件）。范围钳制用 `clampDurationMs(ms, 'focus', false)`——**始终分钟空间 1～60**，不随面板秒模式（2026-12-17 用户实测反馈：秒模式库 minutes=45 被原口径钳成 600 秒）
2. title：先把换行与控制字符压平成空格，再 trim（`title=a%0Ab` → `a b`）；缺失 → 空串。URI 是第一个能带多行 title 的入口（面板输入框单行），而写盘侧 `sanitizeTitle` 不压平换行，记录行是单行契约——必须在解析层挡住，否则一条 URI 就能把日志写成两条物理行、dataview 查询一起坏。presence 的 peerCopy 已有同款边界压平先例。不动 records/format 模块（实现者拍板，评审问题 4）

**胶水行为**（main.ts 注册 handler）：

| 引擎状态 | 行为 |
|---|---|
| idle | `sound.unlock()`（尽力而为）→ minutes 非 null 则 `editPendingDuration(clampDurationMs(minutes * 60_000, 'focus', false))` → `startFocus({ title, anchor: anchorFromActiveFile(app) })` |
| focus（运行/暂停） | 忽略＋Notice「Apple Timer: a focus session is already running — finish or abandon it first」 |
| break（待开始/运行） | `skipBreak(false)` 让位（隐式跳过，无记录无弹框）→ 同 idle 启动（2026-12-17 反馈修订，与右键 startTaskSession 完全一致） |

锚点口径与现有 toggle 命令一致：取活动 markdown 文件为笔记级锚点，没有则 null。URI 不支持任务锚点（非目标 1）。

### 5.1b pick-task 命令（2026-12-17 反馈新增）

命令 ID `pick-task`（Obsidian 自动挂插件前缀），名称「Pick a task for the next session」。callback：`activateTimerView` 打开面板 → 取 TimerView 实例调其 `pickTask()`（由 private 改 public，与面板按钮同一条路：focus 中静默返回、选中设 pendingAnchor 并重渲染）。三语 README 命令表同步加行

### 5.2 事件广播

**纯逻辑**（新模块，建议 `src/broadcast.ts`）：

1. `shouldBroadcast(type: TimerEventType): boolean`——仅排除 `'tick'`
2. `broadcastName(type: TimerEventType): string`——返回 `apple-timer:${type}`

**载荷**：`TimerEvent` 对象原样（`{ type, snapshot, record? }`，types.ts 既有公开形状）。record 仅 focus-completed / focus-abandoned / break-completed 携带，订阅者拿到的就是写进日志的同一份记录（起止时刻、整数分钟、状态、锚点、作者）。

**接线**：onload 里加一个独立纯订阅者（与 presence 订阅者同款模式）：

```typescript
this.engine.on((event) => {
  if (shouldBroadcast(event.type)) {
    this.app.workspace.trigger(broadcastName(event.type), event)
  }
})
```

不塞进 `handleEngineEvent`（那是异步落盘漏斗，广播是同步旁路，互不阻塞）。

**事件名全集**（对外契约，写入 README）：`apple-timer:focus-started`、`focus-completed`、`focus-abandoned`、`break-started`、`break-completed`、`break-skipped`、`paused`、`resumed`、`interruption`、`interruption-noted`、`duration-edited`（均带 `apple-timer:` 前缀）。

### 5.3 全库任务速选

**纯逻辑**（新模块，建议 `src/anchor/vaultTasks.ts`）：`buildVaultTaskItems(files: { path: string, content: string }[]) → VaultTaskItem[]`，其中 `VaultTaskItem = { path, lineNo, parsed: ParsedTaskLine }`。复用 `collectTaskLines`（已跳过代码围栏），过滤 `checked === false`。

**胶水流程**（taskPicker.ts 新函数 `pickTaskAnchorVaultWide(app, settings)`）：

1. `vault.getMarkdownFiles()` 逐篇查 `metadataCache.getFileCache(f)?.listItems`，留下含 `li.task === ' '`（标准未勾选 `[ ]`）的笔记。**只认标准 checkbox**：共享解析层 `TASK_LINE_RE` 只认 `[ ]`/`[x]`/`[X]`，自定义状态（`[/]`、`[-]`）在纯函数层本来就解析不出；放宽正则会波及右键启动、estimate、块引用全部既有调用方，本次不动（提案原文即「`- [ ]` 行」；实现者拍板，评审问题 1）。缓存筛选与解析层口径一致，不会出现「笔记入选却贡献 0 条目」的误报
2. 读内容分两路：**正开在 markdown 编辑器里的文件读活缓冲**（`editor.getValue()`，行号与用户眼前所见一致），其余 `cachedRead`（有缓存，重复打开快）。遍历 markdown leaves 建 path → editor 映射，同文件多开取第一个。喂给纯函数合并
3. 零任务 → Notice「Apple Timer: no open tasks in the vault」；否则开模糊搜索框

**搜索框**：沿用 TaskSuggestModal 的防御性选择拦截（selectSuggestion / onChooseSuggestion 双覆盖，1.15.1 实测教训，注释在册），新增 `renderSuggestion` 覆写：主行任务文本（stripTaskEstimate），副行文件路径小字。排序交给 FuzzySuggestModal 默认评分。

**选中后**（同样分两路，评审问题 2：对带未保存改动的脏缓冲做 `vault.modify` 有冲掉用户刚打的字的风险，旧 picker 走活编辑器正是为此）：

1. 已有块引用 → 直接 `anchorFromTask(path, parsed, blockId)`
2. 无块引用且 `settings.autoBlockId`：
   - 文件开在编辑器里 → `ensureBlockId(editor.getLine(lineNo), …)` ＋ `editor.setLine`（旧 picker 同款活缓冲路径）
   - 文件没开 → 复用现成的 `appendBlockIdViaVault(vault, path, lineNo, newBlockId())`（正是为这场景写的）
3. 补引用失败（文件被外部改动等）→ 降级为不带 blockId 的任务锚点，不报错不打断

**替换点**：main.ts 面板接线 `pickTaskAnchor: () => pickTaskAnchorViaModal(…)` 换成新函数。旧的当前笔记版 picker 若无其他调用方则删除（实现时 grep 确认，含 tests）。右键「Start a focus session for this task」与 start-task 命令不受影响。

**性能口径**：v1 不设扫描上限、不做加载动画；实测用户库明显卡顿再立索引升级单。记录目录的 🍎/🍏 行不是任务行，天然不入选。

## 6. 测试与验证

1. TDD 纯逻辑：parseStartParams（合法/非法/缺失/边界 minutes、title 换行与控制字符压平）、shouldBroadcast（tick 排除、其余全覆盖）、broadcastName、buildVaultTaskItems（多文件合并、围栏跳过、已勾选过滤、空库）
2. 胶水验证：CDP 自动化（URI handler 可直接在页面上下文调 `app.plugins.plugins['apple-timer']` 相关入口或模拟 workspace 事件断言）＋手动清单：快捷指令真机拉起、非 idle 拒绝、广播订阅脚本收到 record、全库速选选中未打开笔记的任务并确认块引用落盘
3. 合并前 `npm test && npm run build`；时区相关断言按项目约定复核（登记簿在册：TZ=UTC 门禁实为同 TZ 复跑，勿据此宣称跨时区已验证）

## 7. 文档同步

1. 三语 README 各加「Automation」节：URI 用法（含参数表、非 idle 拒绝行为、音频降级说明）＋事件订阅示例（dataviewjs/Templater 各一）＋全库速选说明；链接一律绝对 URL
2. README 改动推送即生效，不需要发版（目录渲染默认分支 HEAD）
3. 记录格式契约零改动，Data format 节不动

## 8. 留给实现者的裁量

1. 新模块文件名与函数摆放（建议名已给，可按仓库惯例微调）
2. Notice 与搜索框 placeholder 的具体措辞（英文、避开 pomodoro）
3. 旧 picker 代码的删留（以 grep 引用为准）
4. README「Automation」节的位置与示例细节