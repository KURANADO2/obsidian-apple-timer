# 注意力地图后续两画面（面板小树枝＋周果园）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 面板新增设置开关把圆点行切换成绘本小树枝（引擎驱动＋本循环落果），apple-stats 新增 `view: week` 把当前日历周画成 7 棵日树果园，与年树同一绘本语言/谓词/动画语义

**Architecture:** 共享地基（orchardShared 苹果 SVG builder＋diffNewKeys 参数化）→ 面板小树枝（engine.cycleFallen＋twigRow/twigLayout 纯helper＋twigBlock 渲染＋timerView 分支＋settings 开关）→ 周果园（heatmap 解析 view:week＋weekOrchard 纯模型＋weekOrchardBlock 渲染＋statsBlock 注册表分支）；数据复用 RecordIndex/共享谓词/四条弄脏链路，main.ts 零改动

**Tech Stack:** TypeScript、vitest（node 环境纯逻辑 TDD）、内联 SVG（createElementNS）、Obsidian 老 API、CDP GUI 验证（/tmp/at-gui/cdp.mjs）

**Spec:** docs/superpowers/specs/2026-12-14-orchard-two-screens-design.md

## Global Constraints

- 品牌：一切用户可见字符串禁 pomodoro（manifest description 与 README 首句豁免除外）；内部标识符新代码避开 pomo/pomodoro
- 记录行格式对外契约不动（本功能只读）
- 纯逻辑零 obsidian import；vitest 钉 `TZ=Asia/Shanghai`，合入前 `TZ=UTC npm test` 复跑
- 样式进 styles.css，禁 inline style 赋值（obsidianmd/no-static-styles-assignment）；类名前缀 `at-twig-`/`at-week-`，`at-orchard-` 留年树；深浅主题 CSS 变量
- minAppVersion 与 versions.json 不动；SVG 全内联零外部资源
- 布局/形态确定性：种子 mulberry32(hash(...))＋记录 key 哈希，不用 Math.random
- 作者规则 A：`author==='' || author===settings.author`
- 年树既有行为零回归（共享抽取/diffNewKeys 默认路径逐字节不变）；dots 模式切回＝现状逐像素不变
- 不打 tag、不发 release；合入 main 不 push
- 工作树：开工先 EnterWorktree（baseRef=head）；收尾主仓 `git pull origin main`→merge→本地验证→ExitWorktree；`.npmrc` legacy-peer-deps 不删
- lint 基线：0 error、warning ≤ 现状基线

## Review Focus

1. 面板每秒重渲染→小树枝动画只对增量播，否则每秒闪成圣诞树 → Task 4 twigAnimDiff 纯测试＋Task 9 GUI 活体（每秒不重播）
2. 周果园空日 0→1 第一颗果被年树「大量翻动守卫」误吞而静默 → Task 1 diffNewKeys allowFirstFruit 测试（空日第一颗播、prev 非空大量翻动仍静默）
3. 8 果位溢出面板宽／装满 12 果长出紧凑冠 → Task 4 twigLayout 永不溢出性质测试＋Task 7 week 布局永不越界性质测试
4. 旧快照无 cycleFallen restore 出 NaN；idle 重启计数与 cycleIndex 同等待遇 → Task 3 loadSnapshot ??0＋idle readState null 测试
5. 周边界 TZ/DST（周一翻篇、跨月跨年、DST 日长变化致 ms 加法漂移）→ Task 7 周起点按本地 Y/M/D 构造（非 ms 加法）＋跨月跨年/DST 用例＋Task 11 `TZ=UTC` 复跑

## 常量表（spec 钉死，施工不得自改）

- TWIG_FALLEN_CAP=6（枝下落果显示上限，超出「+N」文字）
- WEEK_DAY_CAP=12（每日果上限）；WEEK_FALLEN_CAP=4（每日落果上限）
- 生长复用 STAGE_THRESHOLDS=[20,80,200]（growthStage，全历史 own done）
- panelCycleStyle 默认 `'dots'`；类型 `'dots'|'twig'`
- diffNewKeys 新参 `allowFirstFruit=false`（默认＝年树行为不变）
- 周起点＝nowMs 所在本地周周一 00:00，按 `new Date(y, m, d - dow)` 构造（dow=(getDay()+6)%7），7 天逐日 `new Date(mondayY, mondayM, mondayD+i)`（DST 安全，禁 ms 加法）
- 摘要：`{MonMmmD}–{SunMmmD} · {weekDone} 🍎 · {formatHeatmapTotal(weekMinutes)} · {weekFallen} fallen`；月份用定长数组 ['Jan'..'Dec']（避 locale 漂移）；空周行 `No focus sessions this week`
- twig viewBox 248×78；week viewBox 420×150、max-width≈460px（几何常数施工可在永不越界约束内微调，§9 裁量）
- pop 类名各自命名空间：`at-orchard-pop`（年树现状）/`at-week-pop`/`at-twig-pop`

---

### Task 1: diffNewKeys 参数化（allowFirstFruit，年树默认零回归）

**Files:**
- Modify: `src/records/orchard.ts`（diffNewKeys 加可选参；顺带导出 mulberry32/hash/byTime/chunk 供 week 复用，additive 不改行为）
- Test: `tests/orchard.test.ts`

**Interfaces:**
- Produces: `diffNewKeys(prev: ReadonlySet<string>|null, next: readonly string[], perChanged: boolean, allowFirstFruit?: boolean): string[]`（默认 false）；导出 `mulberry32(a:number):()=>number`、`hash(s:string):number`、`byTime(a,b):number`、`chunk(rows,per):IndexedRecord[][]`

- [ ] **Step 1: 写失败测试**（orchard.test.ts 加）：`diffNewKeys(new Set(), ['a'], false, true)`→`['a']`（空日第一颗播）；`diffNewKeys(new Set(['a']), ['a','b'], false, true)`→`['b']`；`diffNewKeys(new Set(['a','b']), ['c','d','e'], false, true)`→`[]`（prev 非空大量翻动仍静默）；`diffNewKeys(new Set(), ['a'], false)`→`[]`（默认 false 年树行为不变）；`diffNewKeys(null, ['a'], false, true)`→`[]`（首帧不播）；`diffNewKeys(new Set(), ['a'], true, true)`→`[]`（perChanged 不播）
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/orchard.test.ts`（allowFirstFruit 未实现，空日第一颗用例 fail）
- [ ] **Step 3: 实现**：diffNewKeys 加第四参 `allowFirstFruit=false`；在大量翻动守卫前加 `if (allowFirstFruit && prev !== null && prev.size === 0) return fresh`（空集跳过守卫）；其余逻辑不变。把 mulberry32/hash/byTime/chunk 由 private 改 export（仅导出，体不动）
- [ ] **Step 4: 跑确认通过**：`npx vitest run tests/orchard.test.ts`（含既有 diffNewKeys 默认用例原样通过＝年树零回归）
- [ ] **Step 5: Commit**：`git add src/records/orchard.ts tests/orchard.test.ts && git commit -m "feat(orchard): diffNewKeys allowFirstFruit opt + export layout primitives for week reuse"`

### Task 2: 共享苹果 SVG builder 抽取（orchardShared，年树渲染零回归）

**Files:**
- Create: `src/ui/orchardShared.ts`
- Modify: `src/ui/orchardBlock.ts`（删本地 mk/appleGroup，改 import；appleGroup 调用传 popClass/onPick）

**Interfaces:**
- Produces: `mk<K extends keyof SVGElementTagNameMap>(tag:K, attrs:Record<string,string|number>, parent:Element):SVGElementTagNameMap[K]`；`appleGroup(parent:Element, x:number, y:number, k:number, rot:number, variant:number, tooltip:string, popClass:string|null, onPick:(()=>void)|null):SVGGElement`（popClass null＝不播；onPick null＝不可点）；苹果 path/柄/叶/双叶/高光/描边与年树现状逐字节一致
- Consumes: 无（纯 DOM builder，用 activeDocument.createElementNS）

- [ ] **Step 1: 抽取**：把 orchardBlock.ts 的 `mk` 与 `appleGroup` 原样移入 orchardShared.ts；appleGroup 的 `pop: boolean` 参改 `popClass: string|null`（pop 时 setAttribute('class', popClass)），`onPick: ()=>void` 改 `onPick: (()=>void)|null`（null 时不绑 click）；ORCHARD_POP_CLASS 仍留 orchardBlock 导出
- [ ] **Step 2: 改 orchardBlock**：import { mk, appleGroup } from './orchardShared'；删本地定义；appleGroup 调用处 pop 参改 `pop ? ORCHARD_POP_CLASS : null`、onPick 照传； fallen 坠地 WAAPI 逻辑留 orchardBlock 不动
- [ ] **Step 3: 验证**：`npm run build`（tsc 通过）；`npx vitest run`（全量不回归，年树纯模型测试守着）；年树渲染逐像素回归留 Task 9 GUI
- [ ] **Step 4: Commit**：`git add src/ui/orchardShared.ts src/ui/orchardBlock.ts && git commit -m "refactor(orchard): extract shared cartoon-apple SVG builder (popClass/onPick parameterized)"`

### Task 3: 引擎 cycleFallen＋TimerSnapshot（纯 TDD）

**Files:**
- Modify: `src/types.ts`（TimerSnapshot 加 cycleFallen: number）
- Modify: `src/timer/engine.ts`
- Test: `tests/engine.test.ts`、`tests/restore.test.ts`

**Interfaces:**
- Produces: `TimerSnapshot.cycleFallen: number`；engine.getSnapshot() 输出含 cycleFallen；abandon 成功 +1、长休完成/跳过归 0、loadSnapshot `snap.cycleFallen ?? 0`
- Consumes: 无

- [ ] **Step 1: 写失败测试**（engine.test.ts 加，仿 behavior 4 风格用 fake clock）：abandon 后 `getSnapshot().cycleFallen===1`、cycleIndex 不变；连续两次 abandon（中间 startFocus）→cycleFallen 2；完成 interval 颗进长休、长休完成（tick）→cycleFallen 0 且 cycleIndex 0；skipBreak 长休→cycleFallen 0；abandon 在 break/idle 被忽略→cycleFallen 不变；restore 旧快照（无 cycleFallen 字段）→getSnapshot().cycleFallen===0（??0 兜底，反目标 7）
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/engine.test.ts tests/restore.test.ts`
- [ ] **Step 3: 实现**：types.ts TimerSnapshot 加 `cycleFallen: number`；engine 私有 `cycleFallen=0`；abandon() 守卫后 `this.cycleFallen++`（resetToIdle 前）；completeBreak wasLong 与 skipBreak wasLong 两处 `this.cycleIndex=0` 旁加 `this.cycleFallen=0`；getSnapshot 输出加 cycleFallen；loadSnapshot `this.cycleFallen = snap.cycleFallen ?? 0`
- [ ] **Step 4: 跑确认通过**：`npx vitest run tests/engine.test.ts tests/restore.test.ts tests/snapshotPersistence.test.ts`（快照整体序列化，新字段自动持久化）。注：idle→null 是 main.ts readState 既有胶水（本任务不改 main.ts），cycleFallen 与 cycleIndex 同等待遇的 idle 重启丢失由 Task 9 Step 4 GUI 实证，非单测覆盖
- [ ] **Step 5: Commit**：`git add src/types.ts src/timer/engine.ts tests/engine.test.ts tests/restore.test.ts && git commit -m "feat(timer): per-cycle fallen counter (cycleFallen), snapshot-persisted, mirrors cycleIndex lifecycle"`

### Task 4: 小树枝纯视图模型（twigRow/twigLayout/twigAnimDiff，TDD）

**Files:**
- Modify: `src/ui/viewHelpers.ts`
- Test: `tests/viewHelpers.test.ts`

**Interfaces:**
- Produces: `TWIG_FALLEN_CAP=6`；`TwigRowState={filled:number;pulsingIndex:number|null;fallenDisplayed:number;fallenExtra:number}`；`twigRow(interval:number,cycleIndex:number,cycleFallen:number,focusRunning:boolean):TwigRowState`；`TwigLayout={slotXs:number[];appleK:number;viewBoxW:number;viewBoxH:number}`；`twigLayout(interval:number):TwigLayout`；`TwigAnim={popSlot:number|null;dropFallen:boolean}`；`twigAnimDiff(prev:{filled:number;fallen:number}|null, next:{filled:number;fallen:number}):TwigAnim`
- Consumes: appleRow 同公式（filled/pulsingIndex）

- [ ] **Step 1: 写失败测试**：twigRow filled/pulsingIndex 与 appleRow 逐例一致（4,2,false / 4,1,true / 8,7,true）；fallenDisplayed/fallenExtra 边界 cycleFallen 0→(0,0)、6→(6,0)、7→(6,1)、20→(6,14)；twigLayout interval 2..8 各 slotX 苹果 extents 在 [0,viewBoxW] 内（性质断言：slotX-8*appleK>=0 且 slotX+11*appleK<=viewBoxW，appleK 随 interval 增而降）；twigAnimDiff prev null→{null,false}（首帧不播）、filled 2→3→{popSlot:2,false}、fallen 1→2→{null,true}、filled 3→0（cycle 重置）→{null,false}、state 不变→{null,false}（每秒不重播，Review Focus 1）
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/viewHelpers.test.ts`
- [ ] **Step 3: 实现**：twigRow filled=max(0,min(cycleIndex,interval))、pulsingIndex=focusRunning?min(cycleIndex,interval-1):null、fallenDisplayed=min(cycleFallen,6)、fallenExtra=max(0,cycleFallen-6)；twigLayout viewBoxW=248/viewBoxH=78、slotXs 在 [24,224] 等分（interval>=2）、appleK 阶梯（建议 <=4→1、<=6→0.85、else 0.7，施工可在永不溢出内微调）；twigAnimDiff prev null 或 next.filled<prev.filled（重置）→{null,false}，popSlot=next.filled>prev.filled?next.filled-1:null，dropFallen=next.fallen>prev.fallen
- [ ] **Step 4: 跑确认通过**：`npx vitest run tests/viewHelpers.test.ts`（既有 appleRow 用例不回归）
- [ ] **Step 5: Commit**：`git add src/ui/viewHelpers.ts tests/viewHelpers.test.ts && git commit -m "feat(twig): pure twig row state, never-overflow layout, increment-only animation diff"`

### Task 5: 面板小树枝集成（settings 开关＋twigBlock 渲染＋timerView 分支＋样式）

**Files:**
- Modify: `src/settings.ts`（PanelCycleStyle 类型＋panelCycleStyle 字段＋DEFAULT＋Appearance 下拉）
- Create: `src/ui/twigBlock.ts`
- Modify: `src/ui/timerView.ts`（renderApples 分支＋lastTwigState）
- Modify: `styles.css`（palette 提升共享选择器＋at-twig-* 类＋at-twig-pop keyframes）
- Test: `tests/settings.test.ts`（默认值/reset）；渲染 DOM 留 Task 9 GUI

**Interfaces:**
- Consumes: twigRow/twigLayout/twigAnimDiff/TwigRowState/TwigLayout（Task 4）、appleGroup/mk（Task 2）、engine.getSnapshot().cycleFallen（Task 3）
- Produces: `PanelCycleStyle='dots'|'twig'`；`Settings.panelCycleStyle`（默认 'dots'）；`AT_TWIG_POP_CLASS='at-twig-pop'`；`TwigPrev={filled:number;fallen:number}`；`renderTwigDom(el:HTMLElement, state:TwigRowState, layout:TwigLayout, prev:TwigPrev|null):TwigPrev`

- [ ] **Step 1: 写失败测试**（settings.test.ts）：DEFAULT_SETTINGS.panelCycleStyle==='dots'；resetToDefaults 后 panelCycleStyle==='dots'
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/settings.test.ts`
- [ ] **Step 3: 实现 settings**：加 `export type PanelCycleStyle='dots'|'twig'`；Settings 加 panelCycleStyle；DEFAULT 'dots'；Appearance & author 组（约 453 起）照搬 taskAppleStyle 下拉：name「Cycle display」desc「How the current cycle's progress is drawn」option dots→「Dots (default)」twig→「Storybook twig」；resetToDefaults 走 DEFAULT spread 自动含
- [ ] **Step 4: 跑确认通过**：`npx vitest run tests/settings.test.ts`
- [ ] **Step 5: 实现 twigBlock.ts**：renderTwigDom 用 mk/appleGroup 建 viewBox 248×78 SVG：弯曲描边枝（outline+fill 两遍）＋小叶；按 layout.slotXs 垂挂苹果（共享 builder，popClass=AT_TWIG_POP_CLASS 仅对 twigAnimDiff.popSlot、onPick=null）；空位花苞（小茎＋绿叶芽 path）；正在跑脉冲（CSS 类）；枝下草地面＋落果（旋转苹果＋阴影，fallenDisplayed 颗）＋fallenExtra>0 右端「+N」文字；落果 group title「N fallen this cycle」；动画判定用 twigAnimDiff(prev, {filled:state.filled, fallen:state.fallenDisplayed})（prev null/重置不播、reduced-motion 跳过；state 是 TwigRowState，须映射成 {filled,fallen} 再传）；返回 TwigPrev{filled:state.filled,fallen:state.fallenDisplayed}
- [ ] **Step 6: 改 timerView**：renderApples 按 settings.panelCycleStyle 分支——dots→现状 appleRow 逐像素不变；twig→twigRow(interval,cycleIndex,snap.cycleFallen,focusRunning)＋twigLayout(interval)→renderTwigDom(applesEl,state,layout,this.lastTwigState)→存 lastTwigState；私有 `lastTwigState:TwigPrev|null=null`；切回 dots 时 lastTwigState 置 null
- [ ] **Step 7: 加样式**：`--at-orchard-*` palette 提升到共享选择器（`.at-orchard,.at-week,.at-twig`）light＋`body.theme-dark` 覆盖；`.at-twig-*` 类（枝/花苞/草地/落果/+N/脉冲）；`at-twig-pop` keyframes 弹跳渐入＋reduced-motion 关闭；禁 inline style
- [ ] **Step 8: 验证**：`npm run build`；`npx vitest run`（全量不回归）；dots↔twig 切换/动画/8 槽留 Task 9 GUI
- [ ] **Step 9: Commit**：`git add src/settings.ts src/ui/twigBlock.ts src/ui/timerView.ts styles.css tests/settings.test.ts && git commit -m "feat(twig): storybook twig panel option (default dots), settings dropdown, increment-only animation"`

### Task 6: heatmap 块参数扩展 view:week（纯 TDD）

**Files:**
- Modify: `src/records/heatmap.ts`（parseStatsBlockParams）
- Test: `tests/heatmap.test.ts`

**Interfaces:**
- Produces: parseStatsBlockParams view 认 `heatmap|orchard|week`；week 且 rangePresent→warning `range ignored for week`；week 且 yearPresent→warning `year ignored for week`；返回形状不变
- Consumes: 无

- [ ] **Step 1: 写失败测试**：`parse('view: week')`→view 'week'；`parse('view: week\nrange: 90d')`→warnings 含 `range ignored for week`；`parse('view: week\nyear: 2025')`→warnings 含 `year ignored for week`；`parse('view: heatmap\nrange: 90d')`→无 week 警示、rangeDays 90（不回归）；`parse('view: orchard\nrange: 90d')`→仍 `range ignored for orchard`（不回归）；未知 view 回退 heatmap 现状不变
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/heatmap.test.ts`
- [ ] **Step 3: 实现**：view 分支加 'week'；记 yearPresent；循环后 view==='week' 时 rangePresent→push `range ignored for week`、yearPresent→push `year ignored for week`；orchard/heatmap 路径不动
- [ ] **Step 4: 跑确认通过**：`npx vitest run tests/heatmap.test.ts`（既有 heatmap/orchard 用例原样通过）
- [ ] **Step 5: Commit**：`git add src/records/heatmap.ts tests/heatmap.test.ts && git commit -m "feat(week): parse view:week with range/year ignored warnings"`

### Task 7: 周果园纯模型（weekOrchard.ts，TDD）

**Files:**
- Create: `src/records/weekOrchard.ts`
- Test: `tests/weekOrchard.test.ts`

**Interfaces:**
- Consumes: isOwnDoneFocus/isOwnAbandonedFocus（stats.ts）、growthStage/OrchardSettings/GrowthStage/mulberry32/hash/byTime/chunk（orchard.ts，Task 1 导出）、formatHeatmapTotal（heatmap.ts）、dayKey（format/time.ts）、IndexedRecord（index.ts）
- Produces: `WEEK_DAY_CAP=12`、`WEEK_FALLEN_CAP=4`；`WeekAppleSpec`/`WeekFallenSpec`（与 orchard AppleSpec/FallenSpec 同构，坐标为日树槽内局部）；`WeekDayModel={dayKey,dateMs,weekdayIndex,isToday,isFuture,doneCount,fallenCount,totalMinutes,per,fallenPer,apples,fallen,empty}`；`WeekOrchardModel={weekStartMs,stage,growthCount,days:WeekDayModel[],summaryText,empty,warnings}`；`buildWeekOrchardModel(records:readonly IndexedRecord[], settings:OrchardSettings, nowMs:number):WeekOrchardModel`

- [ ] **Step 1: 写失败测试**：周起点＝本地周一 00:00（nowMs 周三→周一；nowMs 周一→当天；nowMs 周日→本周一）；7 天 weekdayIndex 0..6、含今天 isToday；跨月周（如 2026-12-31 周四→周一 12-28..周日 2027-01-03）；跨年周；DST 安全（按 Y/M/D 构造，断言各日 dateMs 为本地午夜）；归日（startMs 落对应日）；peer done/abandoned 排除；全历史 stage 与 growthStage 一致（7 树同 stage）；每日 done 13→per 2/displayed 7/桶前缀稳定；每日 fallen 5→fallenPer 2；未来日 isFuture true 且 apples/fallen 空；休息日（过去 0 果）empty true 但树 stage 照常；空周 empty true＋summary `0 🍎`＋`No focus sessions this week` 由渲染层出（模型 empty 标志）；摘要真实 weekDone/weekMinutes/weekFallen＋MmmD 定长月份；布局确定性（同输入两次 deep-equal）；**永不越界**（各 stage、每日装满 12：所有 apple 中心在紧凑冠内）
- [ ] **Step 2: 跑确认失败**：`npx vitest run tests/weekOrchard.test.ts`
- [ ] **Step 3: 实现**：周起点 dow=(new Date(nowMs).getDay()+6)%7、monday=new Date(y,m,d-dow)、weekStartMs=monday.getTime()；7 天逐日 new Date(mondayY,mondayM,mondayD+i)（禁 ms 加法）；isToday=dayKey===dayKey(nowMs)、isFuture=dateMs>今天本地午夜；全历史 own done→growthStage；逐日过滤 done/abandoned→byTime 排序→chunk(per/fallenPer)（per=ceil(doneCount/12)、fallenPer=ceil(fallenCount/4)）；桶 key/provenance/title/dayRange 取首条（复用年树语义）；紧凑冠布局＝仿 placeApples 算法（rejection＋自适应降间距/kFactor 阶梯＋phyllotaxis 兜底，永不越界）但用紧凑几何常数（槽内局部坐标，随 stage 缩放，施工微调）；种子 mulberry32(hash(`${weekStartMs}|${dayIndex}|${stage}`))；depth/k/variant/rot 沿用年树公式；summaryText 按常量表（MONTHS 定长数组）；warnings:[]（params.warnings 由注册表合并）
- [ ] **Step 4: 跑确认通过**：`npx vitest run tests/weekOrchard.test.ts`
- [ ] **Step 5: Commit**：`git add src/records/weekOrchard.ts tests/weekOrchard.test.ts && git commit -m "feat(week): pure week-orchard model (Mon-Sun, per-day buckets, shared stage, never-outside compact layout)"`

### Task 8: 周果园渲染＋注册表接线＋样式

**Files:**
- Create: `src/ui/weekOrchardBlock.ts`
- Modify: `src/ui/statsBlock.ts`（view==='week' 分支＋weekAnimCache）
- Modify: `styles.css`（at-week-* 类＋at-week-pop keyframes）
- Test: 无新增单测（胶水，Task 9 GUI）；既有 statsBlock 行为不回归靠 build＋全量测试

**Interfaces:**
- Consumes: buildWeekOrchardModel/WeekOrchardModel/WeekDayModel（Task 7）、appleGroup/mk（Task 2）、diffNewKeys（Task 1，allowFirstFruit=true）、parseStatsBlockParams（Task 6）、openDayLogAt/lruSet（现状）、orchardCanopy 紧凑几何（Task 7）
- Produces: `AT_WEEK_POP_CLASS='at-week-pop'`；`WeekPrev={days:Array<{appleKeys:Set<string>;fallenKeys:Set<string>;per:number;fallenPer:number}>}`（7 项按 weekdayIndex）；`renderWeekOrchardDom(el:HTMLElement, model:WeekOrchardModel, prev:WeekPrev|null, onPick:(dayKey:string,sourcePath:string|null)=>void):WeekPrev`；StatsBlockRegistry 内部 `weekAnimCache:Map<string,WeekPrev>`（LRU 64，dispose 清空）

- [ ] **Step 1: 实现 weekOrchardBlock.ts**：renderWeekOrchardDom 建 viewBox 420×150 SVG（width 100%、max-width 460 靠 CSS 类）：草地/太阳 → 逐日树（树干/紧凑冠→苹果 depth 升序→落果）→ 日期标签（Www＋MmmD）；今天树草地面加亮＋标签 accent 加粗；未来树 opacity≈0.26＋标签淡＋不可点；苹果用 appleGroup（popClass=AT_WEEK_POP_CLASS 仅新增、onPick=过去/今天树跳日志、未来 null）；head 摘要＋warnings＋空周行 `No focus sessions this week`；每树 group `<title>` tooltip `{Www} {MmmD} · {done} 🍎 · {minutes} · {fallen} fallen`（聚合日追 ×k）；动画逐日 diffNewKeys(prev?.days[i].appleKeys??null, keys, perChanged, true)（perChanged=prev&&(per||fallenPer 变)；首帧 prev null 不播；reduced-motion 跳过）；返回 WeekPrev
- [ ] **Step 2: 改 statsBlock.ts**：render 加 `params.view==='week'` 分支→buildWeekOrchardModel(records,settings,Date.now())→model.warnings=[...params.warnings,...model.warnings]→prev=weekAnimCache.get(source)??null→renderWeekOrchardDom(el,model,prev,(dk,sp)=>void openDayLogAt(deps,dk,sp))→lruSet(weekAnimCache,source,next,64)；新增私有 weekAnimCache；dispose 清空两者；heatmap/orchard 分支不动
- [ ] **Step 3: 加样式**：`.at-week-*` 类（树/冠/草地/太阳/标签/今天高亮/未来淡影）；`at-week-pop` keyframes＋reduced-motion；palette 共享选择器已含 .at-week（Task 5）；禁 inline style
- [ ] **Step 4: 验证**：`npm run build`；`npx vitest run`（全量不回归）；渲染/交互/动画留 Task 9 GUI
- [ ] **Step 5: Commit**：`git add src/ui/weekOrchardBlock.ts src/ui/statsBlock.ts styles.css && git commit -m "feat(week): 7-day-tree orchard renderer, registry view:week branch + animation cache"`

### Task 9: GUI 活体验证与独立对账（dev-vault + CDP，两画面）

**Files:**
- 临时: `/tmp/at-gui/two-screens-reconcile.mjs`（独立对账，不入库）
- 验证产物: 截图 /tmp/at-gui/twig-*.png、week-*.png（不入库）

**Interfaces:**
- Consumes: /tmp/at-gui/cdp.mjs（先检查存在，不在则重建）；dev-vault（符号链接 GUI 阶段临时指向 worktree build、验证后还原主仓）

- [ ] **Step 1: 准备**：确认 cdp.mjs 存在；dev-vault 链接指向 worktree；`npm run build`；**征得用户同意**后 Obsidian --remote-debugging-port=9222 开 dev-vault 置前台
- [ ] **Step 2: 面板 dots 回归**：默认 dots 与现状逐像素一致（反目标 6）；切 twig 后小树枝渲染（绘本枝＋花苞空位＋草地面）
- [ ] **Step 3: 面板 twig 活体**：完成一颗→新果 pop、既有不重播；**每秒重渲染不重播**（Review Focus 1，观察数十秒）；放弃→落果坠地、枝照常长；长休完成/跳过→枝与落果归零；8 果位（设 interval 8）不溢出面板宽；落果 7 颗→6 颗＋「+1」；切回 dots 立即恢复圆点
- [ ] **Step 4: 面板重启边界**：放弃后 idle 窗口重启→cycleFallen 归零（与 cycleIndex 同等待遇，§5.2.7）；旧快照（手动删 data.json 的 cycleFallen 字段）restore 不炸、计数 0
- [ ] **Step 5: 周果园渲染**：阅读＋实时预览各渲染 7 棵日树；今天高亮、未来淡影、休息日满树无果；空周（周一晨无记录）显示空态行；摘要真实数；hover tooltip 单果/聚合 ×k；点击过去/今天树跳当日日志、未来树不响应
- [ ] **Step 6: 周果园活体**：store.write 直驱新增当日 done→该日新果 pop（**空日第一颗照播**，Review Focus 2）；新增 abandoned→落果坠地；周一翻篇（改系统日或种子）→新周重锚；独立对账脚本复刻 RecordIndex 去重＋谓词＋归日，与 DOM 摘要/计数比对一致（不许只信插件）
- [ ] **Step 7: 年树零回归**：既有 orchard 块渲染/动画/聚合与合入前一致（共享抽取＋diffNewKeys 默认路径，Review Focus／非目标 7）
- [ ] **Step 8: 主题/窄栏**：深浅主题各截校准配色；窄栏（300px）twig 与 week 缩放不溢出不越界；reduced-motion 模拟无动画
- [ ] **Step 9: 还原**：dev-vault 链接还原主仓；**请用户普通方式重启 Obsidian 关闭调试端口**
- [ ] **Step 10: 记录**：对账数字与截图路径写入会话结论（不 commit 产物）

### Task 10: 三语 README（小树枝设置＋周果园小节）

**Files:**
- Modify: `README.md`、`README-CN.md`、`README-JP.md`

**Interfaces:**
- Consumes: spec §5/§6（设置开关、块语法、口径、聚合、生长、落果不惩罚）

- [ ] **Step 1: 三语各加**：面板小树枝设置说明（Cycle display 下拉、默认 Dots、twig 绘本枝＋花苞＋落果不惩罚、引擎驱动瞬态语义）；周果园小节（紧跟 orchard 节，块语法 `view: week`、日历周周一–周日、7 棵日树、每日果上限 12 聚合 ×k、全历史生长、今天高亮/未来淡影/休息满树、落果不惩罚）；链接一律绝对 URL；首句 Pomodoro 豁免不动
- [ ] **Step 2: 验证**：三语措辞同步、无相对链接、无 pomodoro 越豁免
- [ ] **Step 3: Commit**：`git add README.md README-CN.md README-JP.md && git commit -m "docs: panel twig setting + week-orchard section in three READMEs"`

### Task 11: 全门禁＋合入 main＋销单

**Files:**
- Modify: `~/.claude/followups/obsidian-apple-timer.md`（本单设计条目已 [done]；实现条目 [handed-off]→[done]）

- [ ] **Step 1: 全门禁**：`npm test`、`TZ=UTC npm test`、`npm run build`、`npm run lint`（0 error、warning≤基线）
- [ ] **Step 2: 合入**：主仓 `git pull origin main`→`git merge <分支>`→冲突当场解→复跑 Step 1；**不 push**
- [ ] **Step 3: 清理**：ExitWorktree（remove，确认无未提交遗留）；dev-vault 链接已还原（Task 9）
- [ ] **Step 4: 销单**：登记簿实现条目改 [done]，附 spec/plan 路径、commit 范围、测试数、GUI 结论
- [ ] **Step 5: Commit**（登记簿在仓库外无需 git commit；主仓收尾改动则提交）