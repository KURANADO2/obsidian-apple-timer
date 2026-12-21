# 统计笔记开关（Stats note toggles）设计

日期：2026-12-21
状态：待用户批准
分支：worktree-stats-note-toggles

## 1. 背景与意图

插件已有 5 种 `apple-stats` 图（heatmap 热力图、orchard 年度果树、week 周果园、calibration 估算校准、interruptions 中断分析），但发现入口只有 README：用户必须知道关键词与参数，手抄代码块进笔记才能看到图。本功能把入口挪进设置面板：**每种图一个开关，打开即由插件在专属统计笔记里落好对应的块**，零文档门槛

用户拍板的模型：就像打开 logging 会自动新建日志笔记一样，打开图表开关会自动创建一篇统计笔记；目录默认 `Apple`，允许修改

## 2. 目标 / 非目标 / 反目标

- 目标：没读过 README 的用户在设置里拨一个开关，立刻看到对应的图
- 目标：统计笔记创建后归用户所有，可自由编辑、加内容，插件只做最小增删
- 非目标：不做图表参数（range/year）的设置化——块插入后用户想改参数直接改笔记
- 非目标：不做后台对账（用户删块/删笔记后不自动补回，开关状态不跟随笔记内容变化）
- 非目标：不改记录行格式、不动现有 `apple-stats` 解析与渲染层
- 反目标：插件整篇重写统计笔记、冲掉用户编辑；插件删除用户文件；开关状态与笔记内容长期互相追赶

## 3. 方案取舍

1. **选定：开关管理的专属统计笔记**（用户拍板）——设置里 5 个开关 + 目录设置；开 = 确保笔记存在并插入对应块，关 = 删掉对应块。与 logging 的心智模型一致，产物是普通笔记，可同步、可链接、可被 dataview 等生态消费
2. 弃选：一次性「插入图表到当前笔记」命令——无状态最简单，但用户要自己先建笔记、选光标位置，发现性提升有限，且与用户要的「开关」心智不符
3. 弃选：插件内建仪表盘视图（ItemView + 图表开关）——完全不碰笔记正文，但失去「图在笔记里」的可嵌入性，构建量最大，且用户已明确要笔记形态

## 4. 已定决策（对话中确认）

1. 设置新增 **Stats** 分组：`Stats note folder`（文本，默认 `Apple`）+ 5 个开关（Heatmap / Year orchard / Week orchard / Estimate calibration / Interruptions），默认全关
   - **修正案（2026-12-21 用户拍板）**：5 个开关默认改为**全开**；配套首装物化——首次加载（onLayoutReady）时若笔记不存在且有开着的开关，自动创建笔记并按 statsOrder 插入开着的图（不自动打开）；已有笔记绝不触碰，用户删掉的笔记/块不补回（不对账模型不变）
2. 笔记路径固定为 `<folder>/apple-stats.md`（文件名不可改；与日志文件名 `2026-12.md`、`apple-log.md` 等不冲突）
3. 首次创建笔记时写入 H1 `# Apple stats`，并顺手在编辑器打开它；后续拨开关不再自动打开
4. **外科手术式增删**：每次开关只增删对应 view 的那一个块，笔记其余内容（用户标题、感想、其他块）一律不碰
5. 关闭开关 = 删掉笔记里对应 view 的块（对称语义，用户已确认接受「改过参数的块被删」的代价）
6. 全关掉也不删笔记，最多留空壳；插件永不删用户文件
7. 不做后台对账：开关只在拨动那一刻起作用；用户手动删了块想找回，关一下再开即可

## 5. 边缘情形与实现裁量（builder 可按此落地）

1. **块的识别按 view 语义匹配**：用 `parseStatsBlockParams` 解析每个 `apple-stats` 块取 view（空块默认 heatmap，也能被 heatmap 开关命中）；插入前先查同 view 块是否已存在，**存在则不重复插入**（幂等，天然兼容多设备同步与用户手抄的块）
2. 同 view 出现多个块（只可能来自用户手抄）：关闭时只删第一个匹配块
3. 插入的块内容最小化：只写 `view: <name>` 一行，range/year 走解析层默认值（heatmap 90d、interruptions 30d、orchard 当年）；块之间空一行，追加在笔记末尾
4. 改 `Stats note folder` 不搬迁已有笔记（与 Log folder 行为一致）：下次拨开关在新目录找/建笔记
5. 多设备：开关状态随 data.json 同步，笔记内容随 vault 同步；插入幂等保证两台设备先后开同一开关不产生重复块；同时拨动的极端竞态接受（同步层合并，最坏多一个块，用户可手删）
6. 统计笔记落在记录目录内：RecordIndex 扫目录时笔记里只有代码块与标题，无 🍎/🍏 记录行，不产生幻影记录——实现时用测试或 GUI 验证确认
7. 笔记被用户删除后再拨开关：按「确保存在」逻辑重建（H1 + 本次开关的块）；已开着但块被手删的开关不补，见 §4.7
8. 打开笔记用 `workspace.getLeaf(false).openFile`；写笔记用 `vault.process` 原子读改写，避免覆盖并发编辑

## 6. 实现触点

1. **纯逻辑新模块**（建议 `src/records/statsNote.ts`，零 obsidian import，TDD）：`insertStatsBlock(text, view)` / `removeStatsBlock(text, view)` 等纯函数 + `tests/statsNote.test.ts`（插入/删除/幂等/空块匹配/多块只删首/用户内容保全 round-trip）
2. **设置层**：Settings 增 `statsNoteFolder: string` 与 5 个布尔（或嵌套对象，受 ControlKey 机制约束由 builder 定）；Stats 分组用现有 `textDef`/`toggleDef` 声明式定义；开关副作用挂在 `setControlValue` 的按键分支（先例：`systemNotification`），经 host 调到 main 的胶水
3. **胶水层**（main.ts 或就近新文件）：确保目录/笔记存在、`vault.process` 增删块、首建打开笔记；失败（如目录名非法）用 Notice 提示，开关状态照常保存
4. **三语 README**（README.md / README-CN.md / README-JP.md）：新增「Stats note」小节 + Settings 表格补行；链接一律绝对 URL；收尾三语各 grep 一遍关键词
5. 品牌规则：一切用户可见文案不出现 pomodoro；内部标识符避开 pomo 命名

## 7. 验收

1. `npm test && npm run build` 全绿（纯逻辑走 TDD，先红后绿）
2. GUI 验证：开 Heatmap → `Apple/apple-stats.md` 自动创建并打开、含 heatmap 块且图渲染；再开 Year orchard 追加块；关 Heatmap 只删 heatmap 块；在块里改 `range: 30d` 后拨别的开关，改动仍在；全关后笔记保留；删笔记后再开开关重建
3. 三语 README 同步到位