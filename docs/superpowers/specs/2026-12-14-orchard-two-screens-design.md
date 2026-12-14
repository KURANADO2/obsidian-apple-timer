# 注意力地图后续两画面（面板小树枝＋周果园）—— 设计（2026-12-14）

注意力地图三单的第 3 单分期后的续单：年树已合入 main（397e5e3，未发版），本单设计剩下两画面——面板「当前循环小树枝」与仪表盘「本周果园」。复用年树的纯模型/绘本渲染/注册表/弄脏链路。**本文档为设计单产物，实现另起单**

## 1. 意图与背景

用户原话（2026-12-11）：「每个完成时段在树上结一颗苹果，放弃的时段是落果。面板里是当前循环的小树枝，仪表盘是本周果园，年视图是一整棵树。比通用的『连续打卡 N 天』更贴苹果钟的身份，而且落果不惩罚人——树照样长，只是果子少几颗」

三画面构成一个生长叙事：面板小树枝（当前循环）→ 周果园（本周 7 天）→ 年树（一整年）。本单补齐前两级，与年树同一绘本语言、同一谓词、同一动画语义

视觉经本地浏览器效果图对齐（2026-12-14）：小树枝选 **A 浓郁绘本＋花苞空位**；周果园选 **A 7 棵日树横排**（否掉「一棵树 7 枝」——与被否的月枝树同构、枝果归属可读性差）

## 2. 目标 / 非目标 / 反目标

### 2.1 目标

1. 面板新增设置开关，可把现有 `at-apples` 圆点行切换成绘本小树枝；**默认仍是圆点**，切回圆点＝现状逐像素不变
2. 小树枝语义与圆点一致（引擎驱动）：果位＝距长休还差几颗、完成颗填充、正在跑的脉冲；新增「本循环落果」画在枝下地面，枝照常长
3. `apple-stats` 块新增 `view: week`：日历周（周一–周日）7 棵日树横排，每棵＝一天，果＝当日自有 done、落果＝当日自有 abandoned
4. 周果园生长阶段＝全历史自有 done（与年树同口径），7 棵树同龄；休息日树照常长只是无果；今天高亮、未来日子淡影占位
5. 两画面与年树共用同一卡通苹果 SVG/配色变量/动画语义（新增才播、首次不播、reduced-motion 跳过）
6. 聚合与布局纯函数（零 obsidian import）、vitest TDD、确定性坐标、永不越界
7. 复用 RecordIndex/StatsBlockRegistry/四条弄脏链路/openDayLogAt；周果园贴块即 opt-in 不加开关
8. 每日果数超上限聚合 ×k，hover 与摘要恒可还原真实总数

### 2.2 非目标

1. 不做周选择器/`week` 参数（永远当前周，与年树 year 写在块参数不同——周是滚动的「现在」）
2. 不把面板今日统计/小树枝改走账本（引擎驱动；`getTodayStats→RecordIndex` 是另一条 open 待办，不在本单）
3. 小树枝果不可点击跳日志（引擎状态无 provenance；圆点现状也不可点）
4. 不改记录行格式（对外契约不动，只读）
5. 不打 tag、不发 release；合入 main 即止
6. 不做连续缩放树/枝（离散阶段）；不做常驻 idle 动画
7. 不动年树既有行为（共享抽取不得回归 orchard）

### 2.3 反目标（技术跑通也不算合格）

1. 落果使枝/树缩水或惩罚（生长只认 done）
2. 果/花苞长出树冠或果位槽（永不越界；8 果位不得溢出面板宽）
3. 每次渲染重播动画——**面板每秒重渲染**，小树枝动画必须只对「增量」播，否则每秒闪成圣诞树
4. 周果园与热力图/年树对同一天 done 数出两个数字（共用 isOwnDoneFocus）
5. 聚合掩盖真实数字（摘要/hover 恒可还原）
6. 开关切回圆点后行为/样式与现状有任何差异
7. 旧快照（无 cycleFallen 字段）restore 崩溃或 NaN
8. 周果园在周一刚翻篇/全空周时渲染炸裂或空白无树

## 3. 约束

1. 品牌（仓库 CLAUDE.md 最高优先）：用户可见字符串禁 pomodoro；内部标识符新代码避开 pomo/pomodoro
2. vitest 钉 `TZ=Asia/Shanghai`；合入前 `TZ=UTC npm test` 复跑（周边界/归日 TZ 敏感）
3. 样式进 styles.css，禁 inline style 赋值；类名前缀 `at-twig-`（面板）/`at-week-`（周果园），`at-orchard-` 留给年树；深浅主题 CSS 变量各一组
4. minAppVersion 与 versions.json 不动；SVG 全内联（createElementNS）零外部资源
5. 布局/形态确定性：种子由 (weekStart, dayIndex, stage) 与记录 key 派生，不用 Math.random
6. 作者规则 A：`author==='' || author===settings.author`
7. `.npmrc` legacy-peer-deps 不删；lint 0 error、warning ≤ 基线
8. 实现进 worktree（baseRef=head）；合入 main 不 push

## 4. 方案取舍

### 4.1 小树枝语义（我拍板，用户 2026-12-14 认可）

1. **选中——引擎驱动**：果位/填充/脉冲沿用 cycleIndex；新增引擎计数器 cycleFallen（abandon 时 +1，随 cycleIndex 一起归零），进快照持久化。面板同步渲染不受影响、绕开账本异步取数
2. 弃选——账本驱动：账本无法可靠重建「当前循环边界」——跳过的长休没有记录行，短/长休时长配成一样时无法区分；且面板 render() 同步、RecordIndex.getAllRecords() 异步，账本化要重造缓存刷新链路（与另一条 open 待办耦合）

### 4.2 小树枝替换方式（用户 2026-12-14 拍板）

1. **选中——设置开关，默认圆点**：Appearance & author 组加下拉，切到 twig 才替换；用户明确要默认保留圆点
2. 弃选——直接替换不留开关（我原提案，用户否）
3. 弃选——圆点与树枝并存两行（面板窄栏拥挤）

### 4.3 周果园形态（我拍板，用户认可）

1. **选中——apple-stats `view: week`**：复用块语法/注册表/弄脏链路/跳日志，胶水近零；可贴笔记与热力图/年树并排成仪表盘
2. 弃选——面板扩展（窄栏摆不下 7 树、同步渲染要异步取数）
3. 弃选——独立 ItemView（重造视图注册/命令/生命周期整套胶水，做不到贴笔记并排）

### 4.4 周果园画面（用户 2026-12-14 效果图选 A）

1. **选中——7 棵日树横排**：一天一棵、共用草地太阳，横向即本周注意力地图；丰收/休息/今天/未来四态一眼可分
2. 弃选——一棵树 7 枝：枝果归属要靠标签追认、扇形拥挤，与被否的月枝树同构
3. 弃选——格子果园：用户年视图单已评「好丑」

### 4.5 周果园生长口径（我拍板，随效果图 A 描述获认可）

1. **选中——全历史阶段、7 树同龄**：与年树一致，休息日/周一树照常长
2. 弃选——逐日生长（当日 done 定树大小）：周一永远幼苗、休息日显枯有惩罚感、与年树口径漂移

### 4.6 小树枝视觉（用户 2026-12-14 效果图选 A）

1. **选中——浓郁绘本＋花苞空位**：与年树同语言，空果位＝小花苞（未完成也有生命感）
2. 弃选——绘本＋虚影空位（B）：进度刻度感更接近圆点但生命感弱
3. 弃选——简化线条枝（C）：与年树绘本语言脱节

## 5. 画面一：面板小树枝

### 5.1 设置开关

1. `Settings` 加 `panelCycleStyle: PanelCycleStyle`，`type PanelCycleStyle = 'dots' | 'twig'`，`DEFAULT_SETTINGS.panelCycleStyle = 'dots'`
2. Appearance & author 组（settings.ts 约 453 起）加下拉，照搬 taskAppleStyle 范本：name「Cycle display」、desc「How the current cycle's progress is drawn」、option `dots`→「Dots (default)」、`twig`→「Storybook twig」
3. `resetToDefaults` 走 DEFAULT_SETTINGS 自动含新字段（行为设置，非身份数据）
4. saveSettings 已弄脏 statsBlocks/badges；面板需重渲染——timerView 每秒 render 自然读到新设置，无需额外接线（切换后 ≤1s 生效）

### 5.2 引擎计数器 cycleFallen

1. `TimerEngine` 加私有 `cycleFallen = 0`；`abandon()` 成功路径（phase==='focus' 守卫后）`this.cycleFallen++`
2. 归零处与 cycleIndex 完全一致：`completeBreak()` wasLong 分支、`skipBreak()` wasLong 分支（两处现 `this.cycleIndex = 0` 旁加 `this.cycleFallen = 0`）
3. `getSnapshot()` 输出加 `cycleFallen`；`TimerSnapshot` 类型加 `cycleFallen: number`
4. `loadSnapshot()`：`this.cycleFallen = snap.cycleFallen ?? 0`（旧快照无此字段兜底 0，反目标 7）
5. 快照持久化零改动：SnapshotPersistence 整体 JSON 序列化 getSnapshot()，新字段自动进 data.json
6. abandon 不重置 cycleIndex（现状 resetToIdle 不动它），cycleFallen 同理跨 abandon 保留、随长休归零——「本循环落了几颗」语义
7. **idle 重启即丢（builder check Q2 定案，我拍板）**：main.ts readState 在 `phase==='idle'` 时返回 null（「idle keeps no residue」评审过的不变量），而 abandon 成功必 resetToIdle——故 cycleFallen +1 的瞬间快照恰被写 null，用户在「放弃后、下一段开始前」的 idle 窗口重启则计数归零。**cycleFallen 与 cycleIndex 完全同等待遇**（cycleIndex 今天亦如此丢），不改 idle→null 不变量（改它会顺带让 cycleIndex 在 idle 后存活、dots 模式重启行为变化，撞反目标 6）。小树枝是**瞬态循环进度指示**、周果园是**账本永久记录**，二者在该 idle 窗口对同一次放弃短暂分叉是引擎驱动选择的固有结果，接受并写进测试预期
8. **过期 focus 重启裁定绕开引擎（builder check Q3 定案，我拍板）**：restore() 对关闭期间到期的 focus 返回全新引擎（cycleIndex=0、cycleFallen=0）＋prompt-expired-focus，handleRestart 拿裁定后直接 store.write、引擎计数器全程不动（cycleIndex 现状即如此）。故弹窗判 abandoned→周果园多颗落果（账本）、小树枝 cycleFallen 不 +1；判 done→不填果位。**接受「重启即循环重置、裁定只进账本不进引擎」**，与 cycleIndex 现状一致，不给引擎加新 API、不改 restore/裁定接线，保住 §6.5.3 main.ts 零改动承诺；休息过期 silent-idle 同理整个循环清零

### 5.3 纯视图模型（viewHelpers.ts，零 obsidian）

1. `twigRow(interval, cycleIndex, cycleFallen, focusRunning): TwigRowState`
2. `TwigRowState = { filled, pulsingIndex, fallenDisplayed, fallenExtra }`：filled/pulsingIndex 与 appleRow 同公式；`TWIG_FALLEN_CAP = 6`；`fallenDisplayed = min(cycleFallen, 6)`；`fallenExtra = max(0, cycleFallen − 6)`（地面摆不下时右侧「+N」文字，真实总数恒可还原，反目标 5）
3. `appleRow` 保留不动（dots 模式仍用）；twig 模式用 twigRow
4. 果位几何纯函数 `twigLayout(interval): { slotXs: number[], appleK, ... }`：interval∈[2,8]，槽位等分、果多时自动缩 appleK/间距，**8 槽永不溢出 viewBox**（性质断言）

### 5.4 渲染（timerView.ts ＋ 共享苹果 SVG）

1. `renderApples` 按 settings.panelCycleStyle 分支：dots→现状逐像素不变；twig→`renderTwigDom(applesEl, state, prev)`
2. 小树枝 SVG（viewBox≈248×78，width 100% 随面板宽缩放）：弯曲描边枝（outline＋fill 两遍，同年树枝桠）＋小叶；果位苹果垂挂枝下（共享苹果 path：柄＋叶＋高光＋描边）；空位＝花苞（小茎＋绿叶芽）；正在跑的那颗脉冲；枝下草地面＋落果（旋转苹果＋阴影），fallenExtra>0 时地面右端「+N」
3. 配色复用年树 `--at-orchard-*` 变量（palette 提升到共享选择器，.at-twig 亦命中）；类名 `at-twig-*`
4. **动画（反目标 3 核心）**：timerView 持 `lastTwigState`；filled 增→最新果 pop、fallen 增→最新落果坠地；cycle 重置（filled 减）→平静重排不播；首帧不播；`prefers-reduced-motion` 跳过；每秒重渲染时 state 未变→不播。pop 类名 `at-twig-pop`（命名空间隔离，仿年树 ORCHARD_POP_CLASS 教训）
5. 果/花苞/落果均不可点击（非目标 3）；hover title 给落果总数「N fallen this cycle」

## 6. 画面二：周果园 `view: week`

### 6.1 块语法与参数

````markdown
```apple-stats
view: week
```
````

1. `parseStatsBlockParams`：view 认 `heatmap`|`orchard`|`week`（缺省 heatmap，未知回退＋警示现状不变）
2. week 忽略 range/year：出现则各加一行警示（`range ignored for week`／`year ignored for week`），仿 orchard 的 range 警示
3. 返回形状不变 `{ view, rangeDays, year, warnings }`；heatmap/orchard 路径行为不变（既有测试守着）
4. 无 week 参数：永远渲染 nowMs 所在的当前日历周

### 6.2 统计口径

1. 周起点＝nowMs 所在本地周的**周一 00:00**（local getDay 推算）；7 天＝周一..周日，含今天
2. done 谓词 `isOwnDoneFocus`、落果谓词 `isOwnAbandonedFocus`（stats.ts 共享，与热力图/年树同函数）
3. 归日：按 `startMs` 的本地日（dayKey）落入 7 天之一
4. 生长：全历史 own done 计数→`growthStage`（复用 orchard.ts，阈值 20/80/200）；7 树同 stage
5. 每日密度：`WEEK_DAY_CAP = 12`；当日 done≤12 一果一会话；>12 → per=ceil(count/12)、前缀稳定时间序桶（复用 orchard 桶语义：key/provenance/title 取桶首条、dayRange 桶首末）；落果 `WEEK_FALLEN_CAP = 4`，超出同构 fallenPer 聚合
6. 未来日（dateMs > 今天本地午夜）：isFuture=true，不渲染果（淡影树）；过去/今天 0 果＝满树无果（休息日照常长）
7. 摘要：`{MonMmmD}–{SunMmmD} · {weekDone} 🍎 · {formatHeatmapTotal(weekMinutes)} · {weekFallen} fallen`（真实总数；某日聚合时该树 hover 标 ×k，摘要不逐日展开）
8. 空周：7 天全 0 → 摘要 0 ＋头下一行 `No focus sessions this week`；树仍按 stage 渲染

### 6.3 纯模型 `src/records/weekOrchard.ts`（零 obsidian import）

1. `buildWeekOrchardModel(records, settings, nowMs): WeekOrchardModel`
2. `WeekOrchardModel = { weekStartMs, stage, growthCount, days: WeekDayModel[], summaryText, empty, warnings }`
3. `WeekDayModel = { dayKey, dateMs, weekdayIndex(0=Mon), isToday, isFuture, doneCount, fallenCount, totalMinutes, per, fallenPer, apples: WeekAppleSpec[], fallen: WeekFallenSpec[], empty }`
4. WeekAppleSpec/WeekFallenSpec 与 orchard AppleSpec/FallenSpec 同构（key/x/y/k/rot/variant/depth/dayKey/sourcePath/represents/dayRange/title），坐标为**该日树槽内局部坐标**
5. 布局：每日树紧凑树冠（blob 数/scale 随 stage，适配槽宽）；苹果 rejection 采样在紧凑冠内（留叶尖余量）＋最小间距，装不下自适应降间距/kFactor（仍冠内），极端退 phyllotaxis（仍冠内）——**永不越界**沿用年树广义修复；固定候选池取前 n（坐标稳定、追加不移位）
6. 种子：mulberry32(hash(weekStartMs, dayIndex, stage))；同输入同坐标（单测断言）
7. 深度/形态：depth/k/variant/rot 公式沿用年树（大小形态不编码数据）；落果两排透视可简化为单排（日树地面小），前后排取舍留施工方

### 6.4 渲染 `src/ui/weekOrchardBlock.ts`

1. `renderWeekOrchardDom(el, model, prev, onPick)` → 新 prev；SVG viewBox≈420×150，width 100%、max-width≈460px 居中
2. 层序：草地/太阳 → 逐日树（树干/紧凑冠 → 苹果 depth 升序 → 落果）→ 日期标签；今天树草地面加亮＋标签 accent 加粗；未来树 opacity≈0.26、标签淡
3. 苹果复用共享苹果 SVG builder（与年树/小树枝同一 path）；类名 `at-week-*`、色走 `--at-orchard-*`
4. 交互：过去/今天树 group hover→tooltip `{Www} {MmmD} · {done} 🍎 · {minutes} · {fallen} fallen`（聚合日追加 ×k）；click→onPick(dayKey, sourcePath)（复用 openDayLogAt）；未来树不可点
5. 动画：prev 存每日 apple/fallen keys＋per；首次打开不播、新增果 pop（`at-week-pop`）、新落果坠地、per 变化重排不播、reduced-motion 跳过——复用 `diffNewKeys`（逐日调用），但**必须关掉「大量翻动守卫」对空日的误吞**（builder check Q1，见 §7.4）：日树 0→1 的第一颗果/第一颗落果是周视图最高频增量，原守卫 `fresh*2>next` 会把它判成重排而静默

### 6.5 注册表接线（statsBlock.ts）

1. `render` 加 `view==='week'` 分支：buildWeekOrchardModel→prev=weekAnimCache.get(source)→renderWeekOrchardDom→lruSet
2. 新增 `weekAnimCache: Map<string, WeekPrev>`（LRU 64，dispose 清空），与 orchard animCache 并列（类型分离，不混用）
3. main.ts **零改动**：四条弄脏链路已覆盖；跨日心跳弄脏天然覆盖周一翻篇（新周重锚）
4. 不新增设置项；块存在即 opt-in

## 7. 共享视觉语言与复用

1. 把 orchardBlock.ts 的卡通苹果 builder（appleGroup：body path＋柄＋叶＋双叶变体＋高光＋描边＋title＋click）抽到共享模块 `src/ui/orchardShared.ts`（或导出复用），年树/周果园/小树枝三处共用同一 path 与变量；**抽取不得回归年树**（既有 orchard 测试＋GUI 守着）
2. `--at-orchard-*` palette 提升到共享选择器（.at-orchard/.at-week/.at-twig 均命中），深浅主题各一组
3. pop 动画类名各自命名空间（at-orchard-pop/at-week-pop/at-twig-pop），防主题/插件碰撞（年树终审教训）
4. 谓词/生长阶段/桶语义/lruSet/openDayLogAt 全部复用，不另造
5. **diffNewKeys 参数化（builder check Q1 定案，我拍板）**：原守卫 `fresh.length*2 > next.length → 不播` 是为年树百颗果的重排（sync/backfill/delete/author 变更）加的；周果园逐日调用时每天仅 0–12 颗，「休息日今天结出第一颗果」（0→1：1×2>1）与「当天第一颗落果」恰被误吞，而第二颗（1→2）反而播，行为显得随机。定案：给 `diffNewKeys` 加可选参 `allowFirstFruit = false`（默认 false＝年树行为逐字节不变，非目标 7 守住），为 true 时**当 prev 为空集（该日此前 0 果）跳过大量翻动守卫**——空日的新果是真新增、不是重排，理应播；prev 非空时守卫照旧（author 变更等大量翻动仍静默）。周果园逐日 diff 传 true，年树传默认 false。重排 suppression 仍由 perChanged＋首帧 prev=null 兜底。加年树回归测试（默认路径不变）＋周树 0→1 播/1→2 播/author 大量翻动静默用例

## 8. 测试与验证

1. TDD `tests/twig.test.ts`（或并入 viewHelpers 测试）：twigRow filled/pulsing 与 appleRow 一致；fallenDisplayed/fallenExtra 边界（0/6/7/20）；twigLayout 2–8 槽永不溢出（性质断言）；cycleFallen 引擎行为（abandon+1、长休归零、跨 abandon 保留、旧快照 ??0）；**idle 重启丢计数＝cycleIndex 同等待遇（§5.2.7，断言 idle 时 readState 返回 null、cycleFallen 不跨 idle 存活）**；过期裁定绕开引擎（§5.2.8，restore 全新引擎 cycleFallen=0）
2. TDD `tests/weekOrchard.test.ts`：周一起点/含今天/跨月跨年周边界（TZ 敏感）；归日；peer 排除；全历史 stage 与年树一致；每日 per/displayed/聚合桶前缀稳定；未来日 isFuture 无果；休息日满树无果；空周；布局确定性＋永不越界（各 stage、装满 12）；摘要真实数；**diffNewKeys allowFirstFruit：空日 0→1 播、1→2 播、prev 非空时 author 大量翻动静默、perChanged 不播、首帧 prev=null 不播**
3. `tests/heatmap.test.ts` 增 view:week 解析/警示用例；既有 heatmap/orchard 用例原样通过；**年树 diffNewKeys 默认路径回归（allowFirstFruit 缺省 false 时行为逐字节不变，§7.5）**
4. GUI（dev-vault＋/tmp/at-gui/cdp.mjs，先检查存在）：面板 dots↔twig 切换（dots 逐像素回归）；twig 完成果 pop/放弃落果坠地/每秒不重播/8 槽不溢出/长休归零；周果园阅读＋实时预览渲染、今天高亮、未来淡影、休息日满树、点击跳日志、hover ×k、空周、周一翻篇、深浅主题、窄栏缩放；独立脚本对账（复刻 RecordIndex 去重＋谓词＋归日）
5. `npm test` 全绿＋`TZ=UTC npm test`、`npm run build`、`npm run lint`（0 error、warning≤基线）
6. README 三语各加小树枝设置说明＋周果园小节（块语法/口径/聚合/生长/落果不惩罚）；链接绝对 URL
7. GUI logistics：dev-vault 符号链接临时指向 worktree、验证后还原主仓；验证完用户普通方式重启 Obsidian

## 9. 留给施工方的裁量

绘本配色具体 hex 复用年树、紧凑日树几何常数（槽宽/冠 rx ry/槽间距）、twig viewBox 与 appleK 阶梯、花苞 path 细节、落果单排/两排、tooltip 措辞、max-width、pop/坠地时长、共享模块切分粒度、weekAnimCache 与 orchard cache 是否合并为统一 LRU（类型安全前提下）

## 10. 已拍板决策记录

1. 用户（2026-12-11）：三画面生长叙事、落果不惩罚、实现方式委托
2. 用户（2026-12-14 brainstorm）：面板**默认圆点＋设置开关切小树枝**（否掉直接替换）；其余提案认可——小树枝引擎驱动＋cycleFallen 进快照、周果园走 apple-stats view:week、日历周（周一–周日）
3. 用户（2026-12-14 效果图）：小树枝选 A 浓郁绘本＋花苞空位；周果园选 A 7 棵日树横排（否 B 一棵树 7 枝）
4. 我拍板（随本文档请用户确认）：设置名 panelCycleStyle/下拉照搬 taskAppleStyle；cycleFallen 归零处与 cycleIndex 一致、旧快照 ??0；twig 落果上限 6＋「+N」；周果园无 week 参数、每日果上限 12/落果 4、全历史阶段 7 树同龄、今天高亮/未来淡影/休息满树；动画只对增量播（面板每秒重渲染）；共享苹果 builder 抽取不回归年树；小树枝果不可点；类名命名空间隔离
5. 我拍板（builder check 2026-12-14 后定案，属施工方可自决语义，均被既有约束锁定）：①diffNewKeys 加 allowFirstFruit 可选参（默认 false 年树不变），周果园空日第一颗果照播（§7.5）；②cycleFallen 与 cycleIndex 完全同等待遇——idle 重启即丢、不改 idle→null 评审不变量（撞反目标 6），小树枝瞬态/周果园账本永久，idle 窗口短暂分叉接受（§5.2.7）；③过期 focus 重启裁定只进账本不进引擎、重启即循环重置，与 cycleIndex 现状一致、保 main.ts 零改动（§5.2.8）