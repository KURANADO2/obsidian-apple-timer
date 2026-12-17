# 中断统计二期（原因排行 / 时段分布 / 内外分类）设计

日期：2026-12-17
状态：待用户确认
范围：2.1 二期——apple-stats 中断统计视图＋采集端「最近原因」chips＋minor 1（裸 at 子行兜底）；minor 2（双面板竞态）补记已知限制。路线图最后一项（用户 2026-12-15 拍板顺序：2.1 一期 → 2.3 → 2.2 → 2.1 二期，前三项已完成）

## 1. 意图与背景

一期把「Interrupted +1」从一个数字升级为可留文字、可分类、带时刻的中断清单（子行落盘，解析层已重建 atMs）。但数据躺在账本里，用户看到的仍只是一个计数。二期把它变成可行动的自我认知：「打断你最多的是 Slack，7 次；下午 3 点是重灾区」——这是番茄工作法文献里最被低估的一步，市面上几乎没有插件做（用户原话）

评估会话（2026-12-15，数据事实 2026-12-17 复核）确认的两个关键点：
1. 自由文本分组很脆：7 次打断写「slack」「Slack」「刷了会儿 Slack」按原文分组变成 3 组各 2 次，榜首永远浮不出来——解法在采集端（chips 让新数据从源头规范）与统计端（轻归一化合并历史变体）两头做
2. 数据底子已全通：`parseRecordLines` 把子行挂到 `SessionRecord.interruptionNotes`（text/type/atMs，跨午夜与 DST 重建一期已做对）；`RecordIndex.getAllRecords()` 直接可用——二期不需要新解析层，纯模型＋视图

## 2. 目标 / 非目标 / 反目标

目标：
1. apple-stats 新视图 `view: interruptions`：原因排行（top 5＋Other）、24 小时分布、internal/external/unclassified 三段分类；窗口内速记 ≥20 条才出排行与结论 headline
2. 采集端「最近原因」chips：速记框展开时显示全历史 top 5 原因，点选填入输入框
3. 统计层轻归一化（trim/小写/空白折叠），合并历史大小写与空白变体
4. minor 1：全空速记（text 经 sanitize 为空且 type null）不再产生裸 `(at:: …)` 子行——补执行一期 spec §4.5 既有契约
5. minor 2：双面板竞态作为已知限制补记进一期 spec
6. 三语 README 同步（apple-stats 节＋速记节）

非目标：
1. 别名表/归一化设置项——维护成本高、收益边际，用户拍板不做
2. 排行/分布的点击下钻（打开对应日志）——calibration 无点击先例，留待将来有诉求
3. minor 2 的 per-click id 改造——单槽位是一期 spec 拍板设计，罕见边缘场景不值当动引擎 API（用户拍板）
4. 发版与版本号 bump——合入 main 为止，发布另行决定
5. break 时段中断、时段结束后补写/修改速记——一期反目标沿用
6. 面板今日统计改走 RecordIndex、注册表 animCache 双挂载等登记簿其他条目——不在本单

反目标：
1. 速记文字出门：presence wire 零改动（recordToWire 只带计数），统计天然只存本地
2. 强迫输入：chips 可无视，空输入回车/Esc 照旧一次按键跳过
3. 重写账本已有行：本单不产生任何对既有记录行/子行的改写
4. 小样本硬给结论：不足 20 条不出排行与「重灾区」断言
5. 用户可见文案出现 pomodoro（品牌规则）
6. 统计视图抛异常拖垮笔记（沿用 registry 的 catch＋quiet warn 行）

## 3. 方案取舍（用户 2026-12-17 拍板）

分组策略：
- A（采纳）chips＋轻归一化：新数据从源头规范（点 chip 落盘的就是规范写法），历史 Slack/slack 也能合并；整句变体（「刷了会儿 Slack」）仍各自成组，接受——不做模糊匹配/别名表，避免误合并
- B 仅统计层归一化：采集端零改动最省工，但整句变体照样碎，核心脆弱性只解决一半——否决
- C 仅 chips：历史自由文本不归一，旧账照样碎——否决

视图形态：
- A（采纳）新 `view: interruptions`：apple-stats 第五个视图，range 可调；calibration 文字视图先例现成（纯模型＋DOM 分离、阈值文案、无动画缓存）；与周果园互不干扰
- B 扩展 week 视图：week 固定本周、无 range，SVG 动画缓存与文字排行渲染要混进一个模型，后续改统计范围就得动果园——否决

样本阈值：
- A（采纳）20 条（与 CALIBRATION_THRESHOLD 对齐）；不足时排行与结论 headline 不显示（换「还差 X 条」提示），小时分布/分类占比是描述数据、≥1 条就画——攒样本期间也有反馈
- B 10 条就出结论：小样本榜首噪声大——否决
- C 不足 20 整个视图只留提示：攒样本期间视图空转，反馈感差——否决

minors：
- A（采纳）修 minor 1（补执行既有契约、改动小），minor 2 记已知限制
- B 两条都修：per-click id 要动引擎 API、双面板接线与测试，工作量明显增大——否决
- C 都不纳入：裸 at 子行继续违反契约落盘——否决

## 4. 统计口径（模型契约）

以下 1–4 为对话中列出的 AI 建议口径（用户未反对，随本稿一并确认）；5–10 为拍板项的展开：

1. 数据源只取速记子行（interruptionNotes），不读 `(interruptions:: N)` 计数字段——跳过速记的计数无原因/时刻，无法归因；headline 措辞用「M notes」而非「M 次中断」，与面板计数（含跳过速记的）明确区分，避免数字对不上的困惑
2. 归属日按 dayKey(atMs)（中断发生时刻的本地日），非记录 startMs——跨午夜时段的中断归到实际发生日；窗口 [today−(rangeDays−1), today]，本地午夜界，日期运算走 Date 分量归一化防 DST（buildHeatmapModel 先例）；记录 startMs 在窗外但 note atMs 在窗内→计入（按中断时刻归属）
3. abandoned 时段的中断照算——一期 spec §4.6 已拍板「中断属于时段，不论结局」；break 记录无子行天然排除
4. 不做 author 过滤：速记子行结构上只存在于本地记录（recordToWire 只带计数，同伴副本落地无子行）；author 改名也不丢历史速记
5. 归一化 `normalizeReason(text)`：trim → toLowerCase → 连续空白（\s，含全角空格）折叠为单空格；只用于分组与 chips 去重，绝不改写落盘文字
6. 排行：归一化后非空文字才成组（无文字只有分类的速记不进排行，但进小时分布与分类）；top 5 按次数降序、并列按最近使用（组内最大 atMs）降序；第 6 名起归「Other」聚合行（rest>0 才显示）；组名显示组内最常用的原文写法（并列取最近使用的变体）
7. 小时分布：24 桶按 atMs 的本地小时（getHours）；窗口内全部速记参与——含无文字只有分类的、含历史遗留裸 at 子行（有时刻就有桶）
8. 内外分类三段：internal / external / unclassified（type null＝未分类，含回车未分类提交与历史裸 at）；显示三段计数＋分段条，三段之和＝totalNotes
9. 阈值门禁：窗口内速记总数 ≥20 → ready，显示排行＋结论 headline（榜首原因＋峰值小时，峰值并列取最早小时）；<20 → 排行与 headline 不显示，换「Ranking needs 20 notes in this range — X to go」（calibration 文案先例）；小时分布与分类 ≥1 条就画；0 条 → empty 文案＋采集引导（「Click Interrupted +1 during a focus and jot what pulled you away」）
   - ready 但排行为空（AI 拍板，评审问题 2）：阈值数的是全部速记（含只点分类不写字的），排行只收非空文字——「每次只点 External 从不打字」攒满 20 条完全现实。此时 headline 只说峰值小时＋一句引导（「Peak hour 15:00 (6×) · no typed reasons yet — jot a few to unlock the ranking」），排行区不渲染空表格、改一行同义引导；分类与小时分布照画。绝不产出「undefined interrupts you most」残句
10. range 参数：沿用 `range: Nd/Nw` 解析与 730 天上限；interruptions 视图未写 range 时默认 30 天（比热力图 90 天更聚焦近期行为，AI 建议口径）；`year:` 忽略并警告（week/calibration 先例）

## 5. 纯模型与视图

模型（src/records/interruptions.ts，零 obsidian import，vitest TDD）：
1. `normalizeReason(text: string): string`
2. `buildInterruptionsModel(params: StatsBlockParams, records: readonly IndexedRecord[], nowMs: number): InterruptionsModel`——字段：empty、ready、remaining、totalNotes、summaryText（「Last 30 days · 23 notes」）、headline（ready 有文字原因→榜首＋峰值小时；ready 但排行为空→峰值小时＋引导；不足→提示句）、ranking（{label, count}[]，≤5 行；ready 但无文字原因时为空，DOM 渲染引导行而非空表）、other（{count} | null）、hours（number[24]）、peakHour（number | null）、split（{internal, external, unclassified}）、warnings
3. `buildRecentReasons(records: readonly IndexedRecord[], limit = 5): ReasonChip[]`——全历史（不受 range 影响）、归一化去重、按次数降序并列按最近使用降序；ReasonChip = {label（组内最常用原文写法）, count, lastUsedMs}；空文字排除

参数（src/records/heatmap.ts 的 parseStatsBlockParams）：
1. view 白名单加 'interruptions'；未知 view 回落 heatmap＋警告的行为不变
2. view==='interruptions' 且未写 range → rangeDays=30（视图感知默认，在解析收尾处赋值，不影响其他视图的 90）
3. interruptions＋yearPresent → 「year ignored for interruptions」警告

视图 DOM（src/ui/interruptionsBlock.ts，calibrationBlock 先例）：
1. `renderInterruptionsDom(el, model, warnings)`：root `at-stats at-int`；警告行 at-stats-warn；summary 行 at-stats-head；结论/提示 headline；排行行（组名＋次数＋条形）；Other 行；24 小时分布（细条＋稀疏小时标签）；三段分类条＋计数
2. 静态渲染，无点击目标、无动画缓存（registry 不加新 Map）；markDirty 重渲即整体重建
3. 条形宽度/高度走 CSS 变量或离散等级类（果园「classes + CSS variables」与热力图 level 类先例），禁内联样式（obsidianmd lint）；视觉全部在 styles.css 的 at-int- 前缀下
4. 全部用户可见文案英文（现有视图惯例），无 pomodoro

分发（src/ui/statsBlock.ts render）：加 `params.view === 'interruptions'` 分支，buildInterruptionsModel → renderInterruptionsDom，warnings 合并方式照 week/calibration

视图文字草图（布局细节 GUI 验证时定）：

```
Last 30 days · 23 notes
Slack interrupts you most (7×) · peak hour 15:00 (6×)
Slack        7 ███████
取快递       4 ████
想起杂事     3 ███
Other        9 █████████
00 ▁ 03 ▁ 06 ▂ 09 ▄ 12 ▃ 15 ██████ 18 ▃ 21 ▂
Internal 9 ██████░░░░░░░░░░ External 14 · Unclassified 0
```

不足 20 条时第 2–6 行（headline＋排行）换成「Ranking needs 20 notes in this range — X to go」，小时分布与分类照画

## 6. 采集端最近原因 chips

接线：
1. TimerViewCtx 与 PanelCtx 各加可选 `getRecentReasons?: () => Promise<ReasonChip[]>`；main.ts 注册视图处接线：recordIndex.getAllRecords() → buildRecentReasons(records, 5)（与 wrap-up 的可选 ctx 成员同先例，旧测试构造的 ctx 天然合法）
2. NoteComponent（src/ui/panel/structure.ts）：chips 行常驻骨架（输入行与 actions 行之间），随 at-note-open 显隐；armed 沿（false→true 且 phase focus）触发异步拉取，resolve 时仍 armed 且节点在 DOM 才填充——phase 已离开则丢弃（disarm 清空 chips）
3. chip 点击＝把 label 填入输入框＋聚焦输入框；不自动提交——分类仍由用户点 Internal/External，或回车未分类提交（chips 是快捷填空，不是快捷提交，避免替用户决定内外分类）
4. 无历史原因（chips 空）不显示 chips 行；速记框其余交互（空回车/Esc 跳过、失焦不收起、IME 守卫）零改动

## 7. minor 1 兜底与 minor 2 已知限制

minor 1（双层防御，各覆盖一条路径）：
1. 引擎层：noteInterruption 开头加守卫——`text.trim() === '' && type === null` → 消耗 pendingNoteAtMs、不入清单、不发事件（与「空输入＝跳过」语义一致；计数已在 registerInterruption 落账）。引擎不引入 sanitizeTitle：已核实 sanitizeTitle 只做 `::`→`: `、半角括号→全角与 trim，绝不把非空白文字清成空串，故空判定只需 trim，引擎与 format 保持解耦
2. 写入层：formatInterruptionChildLines 过滤 `sanitizeTitle(n.text) === '' && n.type === null` 的条目——覆盖旧版本快照 restore 的 expired-focus 补记路径（旧快照可能携带退化速记）
3. 可达性更正（评审子代理实测＋本人复核 sanitizeTitle/noteKeyAction 源码）：当前 UI 到不了退化态——noteKeyAction 回车判定 `text.trim() !== ''` 才 submit（纯空白走 skip），两个分类按钮传的 type 非 null；「:::」经 sanitizeTitle 变「: :」而非空串，会正常落一条 distraction 子行。故 minor 1 不是修一个 UI 可达 bug，而是在引擎与写入边界补执行一期 spec §4.5「文字与分类都空的跳过不产生子行」的防御层，覆盖直接 API 调用、未来新调用点与旧快照；此前对话中「::: 可达」的说法有误，以本条为准
4. 契约影响：合法速记的产出逐字节不变；recordFormat.test.ts 补退化输入的 round-trip（退化速记→无子行）与 legacy 用例；三语 README 的 Data format 节无需改（裸 at 从未是合法产出）

minor 2（记已知限制，不改代码）：
1. 一期 spec（2026-12-15-interruption-quick-note-design.md）追加「已知限制（二期补记）」节：双面板竞态——A 点击 Interrupted（pending=tA）→ B 点击（pending=tB 覆盖）→ A 提交挂 tB 时刻、B 提交 no-op 文字静默丢；单槽位一次性语义是 spec 拍板设计，一次中断最多一条速记的守卫不变
2. per-click id 队列留待将来有真实诉求再评估

## 8. 测试与验证

纯逻辑 TDD：
1. tests/interruptions.test.ts：归一化（大小写/首尾与连续空白/全角空格）、分组与显示名（最常用变体、并列取最近）、top 5＋Other、次数与最近使用双排序、小时桶（含跨午夜 atMs 归次日桶）、三段分类（含 type null 与历史裸 at）、阈值 19 vs 20 行为、empty、range 窗口边界（startKey 当天含、today 含、窗外记录窗内 note 计入）、abandoned 照算、无速记记录零贡献、DST 日（tests/dst 先例模式）
2. buildRecentReasons：top 5、并列最近优先、空文字排除、归一化去重、全历史不受 range 影响
3. engine 守卫（直接 API 构造退化输入，UI 不可达）：noteInterruption('', null) 与 ('   ', null) → 无速记且 pending 消耗；('', 'external') → 速记保留（text 空但有分类）；回归用例 (':::', null) → 速记保留且 text 为 ': :'（锁定 sanitizeTitle 不清空非空白的事实，防将来误改）；正常提交行为不变
4. format：退化速记过滤的 round-trip、legacy 逐字节不变、合法子行产出不变
5. parseStatsBlockParams：新 view 值、interruptions 默认 30、显式 range 覆盖默认、year 忽略警告、未知 view 回落不变、其他视图默认 90 不变
6. 门禁：`npm test` 全绿（含 tests/dst）＋ `TZ=UTC npm test` 复跑同绿；`npm run lint` 0 errors；`npm run build` 绿

GUI/CDP 活体（/tmp/at-gui/cdp.mjs）：
1. 造真实中断数据（含大小写变体、跨午夜、abandoned、未分类、只分类无文字），视图排行/小时分布/三段数字与账本逐条核对一致
2. chips：点选填入→提交落盘正确；无历史时不显示；phase 离开丢弃未提交
3. 阈值不足（<20）不显示排行与结论；≥20 出现
4. 只点分类不写字的速记→子行只有 type＋at、无 distraction 字段（合法产出）；裸 at 守卫由单测覆盖（UI 不可达，不做 GUI 构造）
5. dataview 子行渲染顺带复核（格式未变，一期已活体验证过）
6. 验证完必须请用户以普通方式重启 Obsidian 关闭 9222 调试端口

文档：
1. 三语 README：apple-stats 节补 interruptions 视图（参数、默认 30 天、阈值行为、草图或截图）；速记/面板节补 chips 说明；链接一律绝对 URL
2. 一期 spec 追加已知限制节（§7.2）
3. 登记簿：本单销单；minor 1 修复在销单注记写明，minor 2 以「已补记 spec」口径处理对应描述

## 9. 留给实现者的细节

1. chips 行视觉（间距、chip 圆角/截断、与 actions 行的排布）GUI 验证时定，风格与现有面板一致
2. 小时分布与排行的条形实现机制（CSS 变量 setProperty vs 离散等级类）以 styles.css 现有语汇与 lint 规则为准
3. ReasonChip 类型放 types.ts 还是 interruptions.ts、armed 沿检测放 onStructure 还是 interaction 回调，以实现顺手为准
4. 英文文案微调（峰值小时并列措辞、Other 行、empty 引导句）以现有视图语感为准
5. NoteComponent 异步拉取的竞态守卫具体形态（token/布尔沿）以实现顺手为准，底线是「resolve 时已 disarm 或节点已脱离 DOM 则不渲染」

## 10. 后续调整（2026-12-17 用户反馈，两轮）

第一轮：用户希望「总是显示下方统计」，遂去掉门槛让排行与结论都始终显示。第二轮细化：用户指出小样本（3 条里 2 条同因）不该轻率喊「重灾区」，拍板**排行柱状图始终显示，但结论句（「打断你最多的是 X／重灾区时段」）满 20 条才出现**

最终口径：模型保留 `ready`/`remaining`/`INTERRUPTIONS_THRESHOLD=20`，但只门禁 headline 结论句；不足 20 时 headline 为「Verdict unlocks at 20 notes — X to go」，排行／时段／三段照常渲染。视图 DOM 排行区无条件渲染（不查 ready），结论句取自模型 headline。保留：0 条空态引导、满 20 但无文字原因时的「峰值小时＋邀请写几条」。三语 README 第 6 条同步。校准视图（calibration）自己的 20 时段门槛不受影响