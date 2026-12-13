# 注意力徽章 —— 设计（2026-12-13）

注意力地图三单的第 2 单（热力图 → 徽章 → 果园）。第 1 单 apple-stats 已随 1.5.0 上架，本单复用其数据层

## 1. 意图与背景

用户原话（2026-12-11）：「打开一篇项目笔记，标题旁显示『这篇笔记吃掉过你 3 小时 20 分钟的专注』；任务行尾显示累计 🍎 数。库不再是静态文本，而是一张『注意力去过哪里』的地图」

账本（日志文件里的记录行）已经能变成热力图画面；本单让画面贴回笔记本身：打开笔记即看见这篇笔记/这个任务累计吃掉的专注

## 2. 目标 / 非目标 / 反目标

### 2.1 目标

1. 标题徽章：该笔记名下累计完成专注时长，阅读视图与实时预览都显示
2. 任务行尾徽章：该 `^apple-` 块引用名下累计完成专注颗数；历史 `^pomo-` 引用同样认
3. 零记录的笔记/任务不显示任何装饰
4. 活体刷新：写记录成功、日志文件夹内 vault 变动、设置保存后徽章重算
5. 只读：不修改笔记内容、不碰块引用、不影响光标与编辑
6. 聚合为纯函数（零 obsidian import），vitest TDD
7. 设置总开关一个，默认开

### 2.2 非目标

1. 不做点击交互（v1 仅 hover tooltip）
2. 不数 abandoned 与 break 行（口径 2026-12-13 用户拍板：只数完成的，与热力图同谓词）
3. 不改记录行格式（对外契约不动）
4. 不改面板 todayStats 取数路径（已知边界条目保持 open，另单处置）
5. 不打 tag、不发 release：合入 main 即止
6. 嵌入块（`![[别的笔记]]`）与 hover 弹窗无徽章：v1 只认笔记自身文本（用户 2026-12-13 拍板口径 1），嵌入内容两视图都无徽章，口径一致

### 2.3 反目标（技术跑通也不算合格）

1. 1000+ 行笔记打字出现可感知卡顿
2. 徽章文字混入标题改名（标题是 contenteditable 元素，改名读其文本）
3. 装饰改变块引用的渲染/隐藏行为，或破坏光标、选区、undo
4. 徽章与热力图对同一份数据出两个数字（共用 isOwnDoneFocus 谓词）
5. 代码围栏内的假任务行出现徽章

## 3. 约束

1. 品牌规则（仓库 CLAUDE.md 最高优先）：用户可见字符串禁 pomodoro
2. vitest 钉 `TZ=Asia/Shanghai`；CI 前 `TZ=UTC npm test` 复跑
3. 样式进 styles.css，类名前缀 `at-badge-`；深浅主题用 Obsidian CSS 变量
4. minAppVersion 与 versions.json 不动：`registerEditorExtension` / `registerMarkdownPostProcessor` 都是老 API；CodeMirror 包由 Obsidian 运行时提供（esbuild externals 已列全），仅需补 devDependencies `@codemirror/state` 与 `@codemirror/view`（钉 ^6，只用 6.0 时代核心 API；不需要 @codemirror/language——跳围栏走 collectTaskLines 而非 syntaxTree）
5. DOM 契约风险：`.inline-title`、`li.task-list-item[data-line]`、`getSectionInfo` 是 Obsidian 内部 DOM/API 约定，spike 实测于 1.15.1；缺失时优雅降级（见 §8）

## 4. 方案取舍

### 4.1 总体（2026-12-11 用户已委托实现方式）

1. **选中 A——三路渲染共享一个纯聚合模型**：实时预览任务行尾走 CM6 行尾 widget；标题两视图统一走 `.inline-title` 的 `::after` 伪元素 + CSS 变量；阅读视图任务走 post-processor 首渲 + 注册表 DOM 巡检活体刷新
2. 弃选 B——两视图纯 DOM 注入：实时预览 DOM 归 CM 管，打字/滚动重渲染会抹掉注入节点，需 MutationObserver 反复补，与编辑器打架，反目标 3 直接受威胁
3. 弃选 C——只做实时预览：阅读视图打开看不到地图，功能缺半边

### 4.2 标题挂点（spike 2026-12-13 实测定案）

1. 实测：标题在两视图都是独立的 contenteditable div（实时预览在 `.cm-sizer` 下、阅读视图在视图头部），**不是 CM 文档行**，CM 装饰挂不上
2. 弃选子 span 注入：对照实验实锤——子 span 的文本进入标题 textContent，提交改名后文件名真的变成 `Spike Read Test 🍎 span-badge.md`
3. 弃选兄弟节点注入：实时预览侧 `.cm-sizer` 归 CM 几何管理，插兄弟节点影响滚动测量；阅读视图侧头部布局 likewise 不可控
4. **选中 `::after` + CSS 变量**：伪元素内容不进 textContent/innerText（实测改名无损），不留 DOM 子节点（无清理残留），一条机制覆盖两视图。代价：伪元素挂不了 title 属性 → 标题的 hover tooltip 挂 `.inline-title` 元素本身

### 4.3 阅读视图任务匹配键（spike 实测定案）

1. 弃选块引用 DOM 匹配：阅读视图根本不渲染 `^block-id`（实测 li 内无标记元素）
2. **选中 `li[data-line]` + section 起始行**：`data-line` 是 section 内相对行号；实测坑——`ctx.getSectionInfo(el).text` 返回**全文**而非 section 片段，故源行 = `lineStart + data-line`（spike 已验证错行零容忍）
3. post-processor 只在渲染时跑，记录变化不重跑 → 活体刷新靠注册表自己的 DOM 巡检（§6.4）

## 5. 统计口径

1. 谓词：`isOwnDoneFocus(r, settings.author)`（stats.ts 共享，与热力图/面板同一函数）
2. 笔记总量：`taskPath === 文件路径` 的全部自有 done focus 行——笔记级锚点（taskBlockId 为 null）与任务级锚点都计入；minutes 求和、count 计数
3. 任务计数：`taskPath === 路径 && taskBlockId === id` 的自有 done focus 行；按 (路径, blockId) 二元组匹配（blockId 仅文件内唯一）
4. 去重与 provenance 由 RecordIndex 免费提供（跨文件去重键 startMs|endMs|kind|author）
5. 展示：标题 `🍎 {formatHeatmapTotal(minutes)}`（复用 heatmap.ts 的 `17h 30m` / `45m` 格式）；任务 `🍎 {count}`；minutes 为 0 但 count>0 时标题显示 `🍎 0m`（真实值，5 秒会话就是 0 分钟）
6. tooltip：标题 `{count} focus sessions · {total}`；任务 `{count} sessions · {minutes}m`
7. 笔记改名的锚点跟随依赖 Obsidian「自动更新内部链接」设置（日志里的 wikilink 被自动改写）；用户关掉该设置时锚点失效、徽章消失——与既有锚点功能同一已知限制，README 披露

## 6. 架构

### 6.1 纯模型 `src/records/badges.ts`（零 obsidian import）

```ts
export interface TaskBadge { count: number; minutes: number }
export interface NoteBadge { minutes: number; count: number; tasks: Map<string, TaskBadge> }
export type BadgeModel = Map<string, NoteBadge> // key = 含 .md 的 vault 路径
export function buildBadgeModel(records: SessionRecord[], ownAuthor: string): BadgeModel
```

taskPath 为 null 的行忽略；零记录的路径不出现在 map 里

### 6.2 CM 侧 `src/ui/badgeEditor.ts`

1. `StateField<BadgeModel | null>` + `StateEffect` 刷新事件；ViewPlugin 从 field 取模型
2. 装饰构建：`collectTaskLines(doc 全行)`（taskLine.ts 现成纯函数，O(n) 单遍、跳围栏，已有单测）→ 过滤落在 `view.visibleRanges` 内的行 → 有 blockId 且模型计数 >0 的行在 `line.to` 加 `Decoration.widget({ side: 1 })`；widget `ignoreEvent() = true`、`eq` 按文本比较
3. 全行扫描成本实测可接受：spike 可见范围扫描 1200 行 0–0.8ms；collectTaskLines 全行单遍同量级，验收预算 <5ms
4. ViewPlugin 构造时向注册表登记 EditorView、destroy 时移除；注册表 flush 时对每个活 view `dispatch` 刷新 effect
5. `registerEditorExtension([stateField, viewPlugin])` 随插件卸载自动清理

### 6.3 标题侧（注册表内的 title pass）

1. styles.css：`body.at-badges-on .inline-title::after { content: var(--at-badge-content, ""); … }`；body 类由注册表按设置开关与插件生命周期维护
2. title pass：遍历徽章 leaf（`badgeLeafViews`，两视图、含 popout/侧边栏、仅排除 hover 悬浮面），取 `containerEl.querySelector('.inline-title')`；有徽章 → `style.setProperty('--at-badge-content', JSON.stringify(文本))` + title 属性 tooltip；无徽章 → 移除变量与 title 属性
3. 触发时机：flush、`active-leaf-change`、`file-open`、`layout-change`、`window-open`（事件 pass 延迟 300ms + 1200ms 双 tap，spike/GUI 实测阅读视图标题与块挂载有滞后；**同 leaf 换文件只发 file-open，不发 active-leaf-change**——漏挂会串笔记旧值）

### 6.4 阅读视图任务侧

1. **种子来源 = metadataCache（GUI 2026-12-13 实测改案）**：`app.metadataCache.getFileCache(file).sections` 给出每个顶层块的起始行；阅读视图的块包装（el-ul/el-p 等）是 `.markdown-preview-sizer` 的直接子节点、与顶层块一一同序。二者 zip 即得每包装的源范围——**不依赖 post-processor**：Obsidian 的预览渲染缓存跨插件重载存活，缓存 DOM 不会重跑 post-processor，基于它的 WeakMap 种子会饿死（实测）；`previewMode.rerender(true)` 亦不可靠（留下空壳 sizer，实测弃用）
2. 注册表 flush 与 leaf 事件 pass 的 reading pass：遍历 preview 模式的徽章 leaf（`badgeLeafViews`：全部窗口与分屏，仅排除 hover 悬浮面），`vault.cachedRead(file)` 取源文；对每个非嵌入内层（`sizer.closest('.markdown-embed') === null`）的 sizer，块包装数与 sections 数（剔除 yaml/comment）**不等即优雅跳过该视图**（防错配计数）；逐包装：含 `.markdown-embed` 的包装跳过（嵌入块），否则以 `sections[i].position.start.line + li[data-line]` 取源行 → `parseTaskLine` → blockId → 模型计数 → 幂等 upsert/移除徽章 span（有嵌套 `:scope > ul` 时插其前否则 append）
3. 首渲时机：sizer 的 childList MutationObserver（块包装挂载/替换即触发一次延迟 pass）；徽章 span 插在更深层，不会自触发循环
4. 嵌入块（`![[别的笔记]]`）：reading pass 跳过嵌入内层 sizer 与含 `.markdown-embed` 的块包装，嵌入内容两视图都无徽章（用户 2026-12-13 拍板）。leaf 范围 = 全部窗口与分屏（popout、侧边栏在内），**仅排除 hover 悬浮面**（`containerEl.closest('.hover-popover')`；transient 悬浮面徽章只会闪烁）——终审 Important 1 改案：CM 扩展全局生效，若按 rootSplit 同一性过滤会把 popout/侧边栏排除成「行尾有徽章、标题/阅读无」的半缺窗口
5. 首渲与模型投递（施工方评审后我拍板，仿 StatsBlockRegistry attach→render 先例）：注册表缓存 lastModel；layout-ready 时初次 markDirty；ViewPlugin 向注册表登记时立即 dispatch 一次 lastModel（新 leaf/新编辑器不等下一轮弄脏）

### 6.5 注册表 `src/ui/badgeRegistry.ts` 与 main.ts 接线

1. `BadgeRegistry` 形状仿 StatsBlockRegistry：deps {app, index, getSettings}；`markDirty()` 500ms debounce；flush = `index.getAllRecords()` → `buildBadgeModel` → CM dispatch + reading pass + title pass
2. main.ts 弄脏点与 apple-stats 完全同址：三处写记录成功、vault create/modify/delete/rename（inRecordFolder 谓词）、saveSettings。**跨日心跳不接**——徽章是全时段累计，跨午夜不变（与热力图的「今天」语义不同，明文记录）
3. onload：构造注册表、registerEditorExtension、registerMarkdownPostProcessor；onunload：dispose + 移除 body 类、CSS 变量、徽章 span、向活 view dispatch null 模型
4. 设置 `showAttentionBadges: boolean`（默认 true，Appearance 组）；saveSettings 后注册表按新值维护 body 类并 flush

### 6.6 RecordIndex single-flight 加固（apple-stats 终审 minor ④，简报指定随本单落地）

`getAllRecords()` 并发调用共享同一个 in-flight promise（finally 清空）；补一条并发单测（两次并发调用 io.list 只跑一次）

## 7. 测试与验证

1. TDD `tests/badges.test.ts`：peer 行排除、abandoned/break 排除、笔记级+任务级锚点合入笔记总量、按 (路径, blockId) 计数与分钟、legacy `pomo-` id、taskPath null 忽略、零记录无 entry、同路径多文件求和
2. `tests/recordIndex.test.ts` 增 single-flight 并发用例
3. 围栏跳过由 collectTaskLines 既有单测守着；CM 侧复用该函数故免费获得
4. GUI（dev-vault + /tmp/at-gui/cdp.mjs）：
   - 对账：独立 node 脚本自行解析 dev-vault/Apple/*.md 聚合（不许只信插件输出），与两视图徽章 DOM 文本比对；脚本必须复刻 RecordIndex 的跨文件去重规则（键 startMs|endMs|kind|author、路径序保留首个——dev-vault 真实存在 iCloud 冲突副本 `2026-12 2.md`，不去重必对不上）
   - 任务徽章数与该 blockId 记录行数一致；无记录任务无装饰；围栏内假任务无装饰
   - 行尾真打字光标/undo/块引用可见性 A/B；1200 行笔记打字无感知卡顿
   - 活体刷新：secondsMode 完成一次 5 秒会话后徽章 +1
   - 改名安全回归：编辑标题提交后文件名不变
   - 开关关闭后全部装饰消失；分屏双 leaf 同时更新；深浅主题截图
   - 嵌入用例：宿主笔记嵌入含任务行的别笔记、且宿主文件同偏移恰有带 blockId 的任务行——嵌入任务两视图无徽章、宿主自身任务徽章正确
   - **验证规程：dev-vault 窗口必须置前台**（多 vault 窗口时 `activate` 只提应用、dev-vault 仍被 Note 窗口遮挡 → rAF 节流致预览停滞；用 System Events AXRaise 指名提起，截图强制产帧兜底）；用户可能同时在 dev-vault 跑自己的会话——不得触碰其引擎/设置，写路径验证改 store.write 直驱
5. `npm test` 全绿、`TZ=UTC npm test` 复跑、`npm run build`、`npm run lint` 0 error 且 warning 不超基线 2 条
6. 验证完用户以普通方式重启 Obsidian 关闭调试端口
7. GUI logistics（施工方评审发现）：dev-vault 只在主仓工作区、其插件符号链接指向主仓根目录；GUI 验证阶段临时把链接指向本 worktree（build 产物），验证后还原指向主仓

## 8. 已知限制与优雅降级

1. 锚点盲区：无锚点会话没有归属（用户 2026-12-11 已接受）
2. `li[data-line]` 或 section 信息缺失（旧版 Obsidian）→ 阅读视图任务徽章静默缺席，不报错；标题 `::after` 与实时预览不受影响
3. 阅读视图活体刷新依赖 WeakMap 中 section 映射；post-processor 未跑到的 section 跳过，下次渲染补
4. 标题 tooltip 占用 `.inline-title` 的 title 属性：无徽章时移除（理论上可能覆盖其他插件设的同属性，概率极低，记录在案）
5. 嵌入块与 hover 弹窗无徽章（用户 2026-12-13 拍板口径 1）：阅读视图会把 `![[项目 B]]` 的任务行渲染进宿主笔记，其行号属于被嵌入文件；v1 跳过 sourcePath ≠ leaf 文件的 section，杜绝「宿主文件同偏移恰有带 blockId 任务行时嵌入任务挂上别人家计数」的错配；嵌入内容两视图都无徽章，口径一致

## 9. 留给施工方的裁量

徽章字号/间距/透明度具体值、tooltip 措辞微调、debounce 微调、body 类名、reading pass 的 section 遍历实现细节

## 10. 已拍板决策记录

1. 用户（2026-12-11）：三单顺序 1→2→3、逐单完整流程、实现方式委托
2. 用户（2026-12-13 brainstorm）：口径选「只数完成的」（选项 1）；批准 spike 先行实测
3. 我拍板（spike 实测支撑，随本文档请用户确认）：标题 `::after` + CSS 变量机制；阅读视图 data-line 匹配键；CM 行尾 widget + collectTaskLines 跳围栏；总开关默认开；英文文案；v1 无点击交互；single-flight 随本单加固；跨日心跳不接徽章
4. 我拍板（施工方评审 2026-12-13 后追加，属施工方可自决项）：首渲与模型投递走 lastModel 缓存 + layout-ready 初次 markDirty + 登记即 dispatch；CM devDeps 钉 ^6（state/view 两个）；hover popover 排除；对账脚本复刻跨文件去重；dev-vault 符号链接 GUI 阶段临时指向 worktree、验证后还原
5. 用户拍板（2026-12-13，施工方评审唯一范围级问题）：嵌入块口径 1——v1 只认笔记自身文本，嵌入内容与 hover 弹窗两视图都无徽章
6. 我拍板（Task 7 GUI 实测后追加）：WeakMap 挂块包装而非 section（sizer-section 全文件单一、行号按块）；leaf 事件延迟 pass 双 tap 300/1200ms 且顺带跑 readingPass（阅读渲染挂载滞后于 300ms）；GUI 验证期间 Obsidian 置前台消除遮挡 rAF 节流
7. 我拍板（Task 7 GUI 实测后改案）：阅读侧种子改走 metadataCache sections 与块包装同序 zip（post-processor 被预览缓存饿死、rerender(true) 留空壳 sizer，两路实测弃用）；zip 数量不等优雅跳过；CM 注册表 add() 的 dispatch 改 queueMicrotask（ViewPlugin 构造期重入 dispatch 会炸实例）；onload 直接 markDirty（onLayoutReady 不随插件重载二次触发）；leaf 事件补 file-open（同 leaf 换文件不发 active-leaf-change，漏挂串笔记旧值）
8. 我拍板（Task 7 验证手段）：写路径活体刷新以 `store.write` 直驱验证（用户正于 dev-vault 跑自己的会话，start-task 被引擎拒绝且不得触碰用户引擎）；store.write 会插任务子行，清理时须连子行一并移除