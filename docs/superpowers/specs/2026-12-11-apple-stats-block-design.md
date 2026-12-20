# apple-stats 原生统计代码块 —— 设计（2026-12-11）

三单「注意力地图」计划的第 1 单（热力图 → 注意力徽章 → 果园年视图），本单建的数据层为后两单复用

## 1. 意图与背景

现状：想看统计，用户得在笔记里贴 dataviewjs 片段，还要一次性配置 Dataview 的日期格式，否则渲染成乱样式——这是 README 里明写的门槛；没装 Dataview 的用户则完全没有统计入口

目标：插件自己注册 `apple-stats` 代码块处理器，在任意笔记贴一行就能看到 GitHub 贡献墙风格的 🍎 热力图，零第三方依赖。这是市场差异化的实一步，也把「账本」第一次变成看得见的画面

用户动机（2026-12-11 对话）：对另一会话提出的前瞻功能列表感兴趣，要求按 1→2→3 顺序逐单实现，每单走完整 spec → plan → TDD 流程

## 2. 目标 / 非目标 / 反目标

### 2.1 目标

1. `apple-stats` 块在阅读视图与实时预览都正确渲染
2. v1 提供 `view: heatmap`（缺省即它）：按本地天聚合的近 N 天专注热力图
3. 不依赖 Dataview，数据全部来自本地日志文件
4. 对 rotation 设置中途变更造成的混合文件布局健壮（不漏读历史）
5. 统计口径与面板今日统计（todayStats）共用同一谓词——正常路径下同一份数据不许出两个数字；极端场景的来源差异作为已知边界明文写出（§6 第 7 条）
6. 聚合与网格模型为纯函数（零 obsidian import），vitest TDD 覆盖
7. 文件夹索引做成可复用服务，第 2 单（徽章）、第 3 单（果园）直接接着用

### 2.2 非目标

1. 不做 `view: summary` / `view: orchard`（果园是第 3 单）
2. 不做范围切换、缩放等交互控件——range 写在块参数里
3. 不改记录行格式（本功能只读，对外契约不动）
4. 不聚合 peer 复制来的记录行（作者过滤规则 A，与 todayStats 一致）
5. 不打 tag、不发 release：合入 main 即止，发版另行安排

### 2.3 反目标（技术跑通也不算合格）

1. 打开带块的笔记出现可感知卡顿——冷启动必须异步 + 缓存，不阻塞渲染
2. 热力图与面板今日统计在谓词层面漂移；或极端场景的已知边界没写出来，留给用户自己撞见两个数字
3. 插件升级后用户笔记里已有的块报错炸块——参数解析必须宽容：未知键提示不报错，非法值回退默认

## 3. 约束

1. 品牌规则（仓库 CLAUDE.md 最高优先）：一切用户可见字符串禁止出现 pomodoro
2. vitest 已钉 `TZ=Asia/Shanghai`，CI runner 是 UTC：涉及时区的断言须 `TZ=UTC npm test` 复跑
3. 样式进 styles.css，类名前缀 `at-stats-`，深浅主题用 Obsidian CSS 变量适配
4. `registerMarkdownCodeBlockProcessor` / `MarkdownRenderChild` 都是老 API，不动 minAppVersion 与 versions.json

## 4. 方案取舍（数据层）

1. 弃选 A——按 rotation 路径定点读：根据当前轮换设置推算范围对应的日志文件路径，只读这些。读取量最小，但用户中途改过 rotation（如 daily → monthly）时旧布局文件被漏读，热力图出现假空白，真实场景不可接受
2. **选中 B——整文件夹索引 + mtime 缓存**：列出 recordFolder 下全部 .md，解析后在内存按时间范围过滤；每文件按 mtime 缓存，未变化不重读。天然免疫混合布局、文件改名、手动编辑；冷启动成本被缓存与异步兜住；索引服务为后两单复用。B 是我的选择（用户已把实现方式交给我，2026-12-11 对话）
3. 弃选 C——借用 Dataview API：违背「不装 Dataview 也能用」的初衷

## 5. 块语法与参数解析

````markdown
```apple-stats
view: heatmap
range: 90d
```
````

1. 逐行宽容解析 `key: value`：键大小写不敏感，空行忽略，行内首尾空白容忍
2. `view`：v1 只认 `heatmap`；缺省 = heatmap；未知值 → 仍渲染 heatmap，块内加一行小字提示
3. `range`：接受 `Nd`、`Nw`、裸数字（= 天）；缺省 `90d`；上限 730 天，超出截断为 730 并提示；非法值（如 `abc`、`-5d`）回退缺省并提示
4. 未知键 → 块内一行小字提示，不抛错、不炸块
5. 所有提示用弱化小字样式，永不遮挡热力图本体

## 6. 统计口径

1. 只计 `kind=focus` 且 `status=done` 的行；🍏 break 行与 abandoned 行不计
2. 作者过滤规则 A（与 todayStats 同一谓词）：`author` 非空且 ≠ `settings.author` 的行不计——peer 复制进来的行不进我的地图
3. 归日：按 `startMs` 的本地日历天（复用 dayKey），与 todayStats 一致
4. 防漂移：把「是我自己的 done focus 行」抽成 stats.ts 导出的共享谓词 `isOwnDoneFocus(r, ownAuthor)`，todayStats 与热力图聚合同用这一个函数，口径一致性由编译期保证而非约定
5. 格子色阶：`level = clamp(ceil(当日分钟数 / settings.focusMinutes), 0, 4)`，0 分钟 = 空格；即 1 颗🍎一档、4 颗及以上封顶档。focusMinutes 取当前设置——历史会话时长不同的也按当前值折算，README 写明
6. 头部摘要：`Last {N} days · {count} 🍎 · {total}`；total 格式：≥1h → `17h 30m`，<1h → `45m`
7. 已知边界（面板与热力图的数据**来源**差异，用户 2026-12-11 确认采纳）：面板基线只读当前 rotation 的单个文件（readToday），热力图索引整个文件夹。两个极端场景下「今天」的数字会短暂不一致——① 当天中途改过 rotation，当日记录分裂在新旧两种布局的文件里，面板重启后只见新文件，热力图全都看得见；② 某次写入失败（IO 错误，已弹 Notice），面板内存计数仍会加一，热力图不会。两者都是面板的既有行为；修复要把同步的 getTodayStats 改走异步索引，牵动 TimerView 与 presence 取数路径，超出本单范围。处置：登记 followups 另起单，热力图侧不为迁就面板而漏数据（热力图的数字是更正确的那个）
   - **已修复（2026-12-20，P4 polish-p4-perf-ux）**：面板基线改走 RecordIndex 全量索引（同步 getTodayStats 形状与 M2 gen＋有界重读保留）——①混合布局同源同数；②M1 写入失败不计数已随 P1（2026-12-19）修复。边缘口径：recordFolder 未配置（空/纯空白）时索引短路 []，面板与热力图一致归零

## 7. 数据层设计

1. VaultIO seam（store.ts）扩展两个方法：`list(folder): Promise<string[]>`（递归列出全部后代 .md 路径）与 `stat(path): Promise<{ mtimeMs: number } | null>`（null = 不存在）；`obsidianVaultIO` 用 `vault.adapter.list` / `vault.adapter.stat` 实现；测试 fake 同步补齐
2. 新建 `src/records/index.ts`：`RecordIndex` 类
   - 构造：`(io: VaultIO, getSettings: () => Settings)`
   - `getAllRecords(): Promise<IndexedRecord[]>`：list(recordFolder) → 文件路径排序（确定性次序）→ 每文件 stat 对照缓存 `Map<path, { mtimeMs, records }>` → 未命中才 read + parseRecordLines → 汇总返回；`IndexedRecord = SessionRecord & { sourcePath: string }`——来源路径（provenance）不丢弃，格子点击回退（§8.3）与第 2/3 单都建在这个返回值上，API 现在定形避免日后返工；文件已消失则从缓存剔除；单文件读失败跳过该文件不炸整体（console.warn）
   - 跨文件去重：按 `startMs|endMs|kind|author` 键去重，保留首个出现（文件路径已排序，结果确定）。iCloud 同步冲突副本（如 `2026-12-11 2.md`）与手动复制不再让当天数字翻倍；两次真实会话撞出同一毫秒级 startMs 的概率可忽略，误杀风险近零。去重语义固化进共享索引 API，第 2/3 单免费获得；面板读单文件不经过索引，行为不变
   - `invalidateAll()`：清空缓存（设置变更、外部大改时用）
   - 冷启动量级：daily 轮换 3 年 ≈ 1000 文件 × 数十行，正则解析毫秒级每文件，总计 <1s，异步不阻塞；此后每次渲染只 stat，命中缓存零重读
3. 刷新链路（谁弄脏、谁重渲染）：
   - 插件自身写记录成功（store.write 后）→ 弄脏
   - vault 的 create/modify/delete/rename 事件路径落在 recordFolder 内 → 弄脏（同步、手改、外部写入都覆盖；与上一条重叠无害）
   - saveSettings 成功 → invalidateAll + 弄脏（recordFolder / rotation / author / focusMinutes 都可能变了）
   - 跨日：现成的 1 秒心跳顺带比对 dayKey，变化即弄脏——否则笔记开着跨午夜后，热力图的「今天」格与头部摘要停在昨天，而面板会在同一时刻自动清零重算，又是一处可见的不一致
   - 弄脏 → 500ms debounce → 重渲染所有已挂载且仍连接的块
4. 块生命周期：`MarkdownRenderChild` 子类挂进 `ctx.addChild`，onload 注册到活动块集合、onunload 移除；重渲染时对 `el.isConnected === false` 的条目顺手清理

## 8. 渲染层设计

1. 纯模型（`src/records/heatmap.ts`，零 obsidian import）：
   - `parseStatsBlockParams(source: string): { view, rangeDays, warnings[] }`
   - `buildHeatmapModel(params, records: IndexedRecord[], settings, nowMs): { weeks: Cell[][], monthLabels, summary, warnings }`；`Cell = { dateMs: number | null, dayKey, count, minutes, level, inRange, sourcePath: string | null }`（sourcePath = 该日记录 provenance 的首个文件路径，供点击回退）
   - 周一起始；首周头部补 out 格对齐；尾周补 out 格凑满矩形（今天恒为最后一个 in-range 格）；out 格无 hover 无点击
   - `monthLabels`：每列周首次进入新月份时给出月名（渲染在网格下方，GitHub 风格）
2. DOM 构建（`src/ui/statsBlock.ts`，obsidian 胶水最薄）：
   - 容器 `.at-stats`，横向 overflow-x auto（730d ≈ 105 列时手机/窄面板可滚动）
   - 头部 `.at-stats-head`：摘要文本 + 警示小字
   - 网格 `.at-stats-grid`：CSS grid 7 行 × N 列；格子 `.at-stats-cell` + `.at-stats-level-{0..4}` + `.at-stats-out`
   - 左侧星期标签（一/三/五稀疏标注，GitHub 风格）
3. 交互：
   - hover：原生 `title` 属性 tooltip——有记录 `2026-12-11 · 🍎 3 · 75 min`，无记录 `2026-12-11 · no sessions`；自定义 tooltip 不在 v1
   - 点击：先按当前 rotation 用 rotationFilePath 算规范路径，存在则 `workspace.openFile` 打开；不存在则回退到该日 provenance 的首个来源文件打开——混合布局下（daily 改 monthly 后点 7 月的格子）有数据的格子绝不静默无反应；out 格与无来源的空格不响应
4. 配色：CSS 变量 `--at-stats-level-1..4`（苹果红色阶 4 档），level 0 与 out 格用 Obsidian 既有背景/边框变量；`.theme-dark` / `.theme-light` 各一组默认值；最终色值以 GUI 实测截图校准（dev-vault + CDP 工具链）
5. 空态：范围内零记录 → 网格照常渲染全空格，头部下方一行小字 `No focus sessions in this range`

## 9. main.ts 接线

1. onload：构造 `RecordIndex`；`registerMarkdownCodeBlockProcessor('apple-stats', handler)`
2. 活动块注册表与 debounce 重渲染由一个小型 glue 类持有（main 只持有实例并转发弄脏事件）
3. 现有面板、todayStats、statusBar 路径零改动（仅 stats.ts 内部抽出共享谓词，行为不变，既有测试守着）
4. vault 事件用 `this.registerEvent` 注册，随插件卸载自动清理

## 10. 测试与验证

1. TDD 纯逻辑（新 `tests/heatmap.test.ts`）：
   - parseStatsBlockParams：缺省值、大小写、`Nd`/`Nw`/裸数字、上限截断、非法回退、未知键与未知 view 的 warnings
   - buildHeatmapModel：作者过滤（peer 行不计）、abandoned/break 不计、周一对齐与首尾补齐、色阶边界（恰 1 颗与恰 4 颗🍎）、摘要格式、月标签、每格 sourcePath（provenance 首个）
   - 时区：跨日边界记录归日正确；CI 前 `TZ=UTC npm test` 复跑
2. RecordIndex（新 `tests/recordIndex.test.ts`，fake VaultIO）：mtime 未变不重读、变化重读、文件删除剔缓存、单文件读失败不炸整体、list 为空、跨文件重复行去重（保留路径序首个）、IndexedRecord 的 sourcePath 正确
3. 共享谓词抽取后 tests/stats.test.ts 原样通过（行为不变的证明）
4. GUI 验证（dev-vault + /tmp/at-gui/cdp.mjs）：阅读视图与实时预览各渲染一次；完成一次 focus 后格子自动刷新；点击格子跳日志；深浅主题截图校准色阶；验证完让用户以普通方式重启 Obsidian 关闭调试端口
5. README 三语各加「Stats code block」一节：块语法、口径（只计完成的专注、按当前 focusMinutes 折算色阶）、零 Dataview 依赖；不涉及相对链接

## 11. 留给施工方的裁量

色阶具体色值与格子尺寸间距、星期/月份标签样式、tooltip 与警示文案措辞、debounce 时长微调、空态文案措辞

## 12. 已拍板决策记录

1. 用户（2026-12-11 对话）：三单顺序 1→2→3，逐单完整流程；实现方式委托给我
2. 我拍板、随本文档一并请用户确认的口径：数据层方案 B；热力图只计自己的 done focus 行；缺省 90d、封顶 730d；周一起始；色阶按当前 focusMinutes 折算；点击格子跳当日日志；v1 只有 heatmap 一种 view
3. 施工方评审（builder check，2026-12-11）后我追加拍板：索引跨文件去重（键 startMs|endMs|kind|author）；getAllRecords 返回带 sourcePath provenance；点击格子在规范路径不存在时回退来源文件；1 秒心跳顺带查跨日弄脏重渲染
4. 用户拍板（评审问题 1，唯一范围级决策，2026-12-11 确认）：面板与热力图在极端场景（当日改 rotation、写入失败）下的数字差异，采「接受为已知边界（§6 第 7 条）＋登记 followups 另起单修面板基线」，本单不改面板与 presence 取数路径
