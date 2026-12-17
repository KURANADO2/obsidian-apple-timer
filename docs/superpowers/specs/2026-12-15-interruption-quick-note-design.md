# 中断速记一期（采集 + 落盘）设计

日期：2026-12-15
状态：实现者评审通过（无重要缺口），待用户确认
范围：2.1 中断速记的第一期——把「Interrupted +1」从一个数字升级为可留文字、可分类的中断清单，随记录落盘。统计视图（原因排行、时段分布）是二期，不在本稿范围

## 1. 意图与背景

现状：focus 进行中点面板「Interrupted +1」，引擎只做 `interruptions++`（src/timer/engine.ts），时段结束写成记录行的 `(interruptions:: N)` 字段。当时是什么打断了自己，系统一个字不留，事后无从复盘。

一期目标：点击计数照旧，同时展开一行可选速记框；文字与内部/外部分类随时段记录落盘，为二期统计备好结构化数据。速记发生在时段进行中、结束时一次性写入，不触碰账本「只追加、不回头改」红线（spec §5.2）

## 2. 目标 / 非目标 / 反目标

目标：
1. 点「Interrupted +1」瞬间计数 +1（老手感不变），同时展开速记框
2. 速记可一键跳过：空输入回车 / Esc = 只计数；速记是可选装饰，不是关卡
3. 文字 + 分类（internal/external）+ 时刻随记录落盘，格式为记录行下的缩进子行（方案 C，用户已拍板）
4. 中断清单随引擎快照存活重启；重启补记（expired-focus）路径同样带上清单
5. 旧数据完全兼容：无子行的历史记录照常解析；旧版插件读新行不崩（尾部宽松捕获）

非目标（二期或明确不做）：
1. 统计视图（原因排行、时段分布）——二期
2. 「最近用过的原因」快捷 chips——随二期统计一起做
3. 设置开关——速记本身可跳过，先不加；有人嫌烦再加
4. 时段结束后补写/修改/删除速记——违反 append-only，不做
5. break 时段的中断——引擎本来就只在 focus 接受中断，不变

反目标：
1. 强迫输入：任何路径下「只计数」必须不超过一次按键
2. 重写账本已有行：子行只追加，记录行本身格式不动
3. 中断文字出门：presence 共享照旧只带计数（recordToWire 现状即如此，wire 格式零改动）
4. 用户可见文案出现 pomodoro（品牌规则）

## 3. 方案取舍（存储格式，用户已选 C）

- A 记录行上重复 `(distraction:: …)` 字段：dataview 对同一行多个同名字段行为未实测，时刻/分类只能塞进文字，二期要再拆——否决
- B 合并成单字段字符串：dataview 安全但是一坨不透明字符串，用户没法用 DQL 按原因查询，违背「字段即查询接口」的项目设计——否决
- C（采纳）记录行下挂缩进子行，一次中断一行：子行是独立列表项，dataview 行为已知（自带字段、可 FLATTEN 查询）；账本仍只追加；现有解析器逐行匹配 `- 🍎` 开头，缩进子行天然跳过，热力图/果园/徽章零影响。代价：有中断的时段在阅读视图多几行嵌套子弹，可接受

## 4. 数据契约（对外格式，改动须同步测试与三语 README）

记录行本身**零改动**。新增子行，紧跟在所属记录行之后，一次中断一行：

```markdown
- 🍎 (title:: 写周报) (start:: …) (end:: …) (dur:: 25) (status:: done) (kind:: focus) (interruptions:: 2)
	- (distraction:: Slack 找我) (type:: external) (at:: 14:02)
	- (distraction:: 想起要取快递) (type:: internal) (at:: 14:17)
```

字段规则：
1. `distraction::` 文字，可缺省（只选分类不写字时省略）；写入前走现有 `sanitizeTitle`（`::` 与半角括号拆除）
2. `type:: internal|external`，可缺省（未分类）；internal = 自己想起某事，external = 有人/外部来找
3. `at:: HH:mm` 必写，中断发生时刻（点按钮的瞬间，不是提交瞬间）的本地时间。刻意用 HH:mm 字符串而非完整日期格式：子行挂在有日期的记录行下，时刻字符串足够二期按时段聚合，dataview 按字符串 chip 渲染
4. 字段空格分隔（dataview 实测契约）；前导一个 tab（与 formatTaskChildLine 同惯例，日志记录行都是顶层）
5. 文字与分类都空的跳过不产生子行；`(interruptions:: N)` 计数与子行数可以不等（跳过的那些只有计数）
6. abandoned 记录同样带子行（中断属于时段，不论结局）；break 记录永远没有

解析规则（parseRecordLines 扩展）：
1. 记录行之后、以空白 + `- ` 开头且含 `(at:: HH:mm)` 的行视为中断子行，挂到最近一条记录；提取三个字段，缺省按空处理
2. `atMs` 重建：取所属记录 startMs 的本地日期 + HH:mm；若结果早于 startMs 则加一天（跨午夜时段）
3. 不匹配的子行（用户自己的嵌套子弹等）照旧跳过；无记录行前置的孤儿子行忽略
4. 子行只挂到最近一条**成功解析**的记录：形似记录行但解析失败（如日期非法）会断链，其后的子行按孤儿忽略，不误挂到更早的记录（评审风险 3，AI 拍板）
5. 旧内容（无子行）解析结果与现在逐字节一致

## 5. 引擎与数据层

类型（src/types.ts）：
1. 新增 `InterruptionNote { text: string; type: 'internal' | 'external' | null; atMs: number }`
2. `SessionRecord` 与 `TimerSnapshot` 各加可选字段 `interruptionNotes?: InterruptionNote[]`——可选是为了旧快照/旧记录对象天然合法（沿用 sessionTotalMs 的先例）；快照中空清单不写字段，保持 idle/legacy 快照字节形状不变

引擎（src/timer/engine.ts，纯逻辑 TDD）：
1. 新增私有状态：`interruptionNotes: InterruptionNote[]` 与 `pendingNoteAtMs: number | null`
2. `registerInterruption()`：计数照旧 +1，另记 `pendingNoteAtMs = now()`（点击时刻）
3. 新增 `noteInterruption(text, type)`：仅 focus 且 pendingNoteAtMs 非空时生效——追加 `{ text: text.trim(), type, atMs: pendingNoteAtMs }`，消耗 pendingNoteAtMs，发新事件 `interruption-noted`。pendingNoteAtMs 的一次性语义保证两个面板同时展开速记框时，第二次提交是 no-op，一次中断最多一条速记
4. `startFocus` / `resetToIdle`：清空清单与 pendingNoteAtMs（与 interruptions 归零同处）。`completeFocus` 在 buildRecord 取走清单后、进入 break 前同样清空——否则 break 期间的快照会带着上一个 focus 的清单（评审风险 1，AI 拍板）
5. `getSnapshot` / `loadSnapshot`：清单非空才写字段；loadSnapshot 缺省读 `?? []`。pendingNoteAtMs 不进快照——重启丢弃未提交输入，计数保留
6. `buildRecord` 带上清单副本；restore 的 expired-focus 补记记录同样从快照带清单；completeBreak 的记录无此字段

写入（src/records/store.ts）：
1. `write()` 把记录行与全部子行拼成**一次** append 写入（不是两次）：两次 append 之间可能插进同伴记录复制的写入，把子行挂到别人的记录底下（评审风险 2，AI 拍板）。仅 enableLogging 且清单非空时才有子行部分
2. 任务子行（insertTaskChildLine）逻辑不动

共享（src/presence/protocol.ts）：零改动。recordToWire 只带计数，sanitizeSettledRecord 不变；同伴记录落地本地时无清单、无子行

## 6. 面板交互（obsidian 胶水层，手动/GUI 验证）

速记框放在 buildSkeleton 一次建好的骨架里（与标题输入框同等待遇），绝不放进每秒重建的按钮区——否则输入打到一半被吞：

```
[Pause] [Abandon] [Interrupted +1 (2)]
┌─────────────────────────────────────┐
│ 什么拉走了你？ [____________]        │
│ [Internal]  [External]  （回车=跳过） │
└─────────────────────────────────────┘
```

1. 点「Interrupted +1」→ engine.registerInterruption() + 本视图展开速记框、清空并聚焦输入框
2. 点 Internal/External → engine.noteInterruption(输入文字, 分类)，收起框；空文字点分类 = 只留分类
3. 回车：有文字 = 未分类提交（type null）；空输入 = 跳过。Esc = 跳过。两者都收起框，计数保留
4. render() 发现 phase 离开 focus → 强制收起并清空（未提交文字丢弃，计数已落引擎）
5. 失焦不提交也不收起（避免误触丢输入），框保持展开直到上述动作之一
6. 文案英文（与现有面板一致）：placeholder "What pulled you away? (optional)"，按钮 "Internal" / "External"，tooltip 分别 "I remembered something" / "Someone interrupted me"
7. 样式走 styles.css 的 at- 前缀类，无内联样式（obsidianmd lint 规则）

## 7. 测试与验证

1. 纯逻辑 TDD：引擎（提交/一次性守卫/双面板 no-op/归零时机/快照 round-trip/restore 带清单/expired-focus 补记带清单）、格式（子行各字段组合、sanitize、解析挂载、跨午夜重建、legacy 逐字节不变、round-trip）、store（追加顺序、logging off 零写入、abandoned 带子行、break 无子行）
2. tests/recordFormat.test.ts 按契约补 round-trip 与 legacy 用例；tests/restore.test.ts 补旧快照（无新字段）用例
3. dataview 活体验证（格式改动前置义务）：子行字段 chip 渲染、FLATTEN file.lists 可查 distraction/type/at、现有记录行查询不受影响；GUI 工具链 /tmp/at-gui/cdp.mjs，验证完请用户以普通方式重启 Obsidian 关调试端口
4. 三语 README 的 Data format 节同步子行样例与字段说明
5. `TZ=UTC npm test` 复跑 + `npm run build`，合并前本地全绿

## 8. 留给实现者的细节

1. 速记框在按钮区上方还是下方、输入框宽度、间距等视觉细节（GUI 验证时定，风格与现有面板一致）
2. 新事件类型命名（建议 interruption-noted）与 viewHelpers 是否抽纯函数（如提交动作判定），以实现顺手为准
3. format/time.ts 加 HH:mm 格式化小助手（现有 formatDateTime 的分钟级截短版）
4. 解析子行的正则容错边界（用户手写子行缺字段等），以「不崩、不误挂」为底线

## 9. 已知限制（二期补记 2026-12-17）

双面板竞态（单槽位一次性语义的已知边界，二期统计不改此设计）：两个面板同时展开速记框时——A 点 Interrupted（pendingNoteAtMs=tA）→ B 点 Interrupted（pendingNoteAtMs=tB 覆盖 tA）→ A 提交速记挂到 tB 时刻、B 提交因槽位已消耗而 no-op、B 的文字静默丢弃。计数两次都落账，但至多一条速记且时刻可能挂错。这是 §5 单槽位拍板设计的固有边界（「一次中断最多一条速记」的守卫不变），属罕见边缘场景；per-click id 队列改造留待将来有真实诉求再评估，不在二期范围。二期另在引擎与写入层补了「全空速记不产裸 at 子行」的防御（见二期设计稿 §7），与本限制无关