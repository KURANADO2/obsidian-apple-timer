# 面板组件化渲染 + 圆环连续动 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 TimerView 从「高频全量重渲染 + 签名跳过补丁」重构为轻量组件（各管各 DOM、各自节奏），并让圆环按帧连续平滑插值。

**Architecture:** 组件契约（mount/dispose + 可选 onFrame/onSecond/onStructure）+ 薄分发器路由三种节奏（共享 rAF 帧、整秒链、状态事件）。结构 DOM 只在状态事件重建；时间组件不碰结构 DOM。增量迁移：先立分发器，再逐个把区域从 render() 搬进组件，最后接线 main.ts 并把 timerView 收薄。

**Tech Stack:** TypeScript、Obsidian ItemView API、vitest（纯逻辑 TDD，obsidian 经 tests/obsidian-stub.ts alias）、esbuild。

**Spec:** docs/superpowers/specs/2026-12-16-panel-component-render-design.md（含 §8 评审决议 R1–R4，执行者须读）

## Global Constraints

- 纯逻辑（src/ui/viewHelpers.ts 及新增纯函数）零 obsidian import，走 vitest TDD；DOM 胶水层手动/CDP 验证
- 记录行格式对外契约不动；引擎/Presence 协议/品牌用词不动（用户可见字符串禁 pomodoro，见项目 CLAUDE.md）
- 保行为：时钟点击编辑/滚轮调时、速记行、联机 Peers、多窗口/弹出窗、圆点/树枝动画、暗色/窄栏
- 合并前门禁：`npm test`（含 TZ 变体）+ `npm run lint`（0 errors）+ `npm run build`；涉时区断言另跑 `TZ=UTC npm test`
- 工作树隔离开发，收尾合入 main 不 push（用户级 CLAUDE.md）
- 圆环 SVG：progress circle 用 stroke-dasharray=RING_CIRCUMFERENCE、stroke-dashoffset 控进度；RING_RADIUS=54

## Review Focus

spec 暗示、最可能咬到用户的 5 类输入/失效（各已落到 owning task 的测试）：
1. relay 断线退避最长 30s 无 room 到达 → Peers 的 stale 灰化/lastSeen 仍须每秒更新（R1）→ Task 4 纯模型测试 + 活体验证
2. 设置变更（watchPeers 关、panelCycleStyle 圆点↔树枝、duration 改）无引擎事件 → 面板须即时生效（R2）→ Task 6 settings-change 接线测试
3. 弹出窗可见但主窗最小化 → 圆环动画不冻（rAF 绑自身 window，R3）→ Task 2 活体/CDP 验证
4. 侧栏折叠 view 仍挂载 → ticker 暂停不烧帧（R3）→ Task 1 可见性 seam 单测 + Task 2 活体验证
5. Start 点击时读标题输入框（setTitle 不 emit，快照可能旧）→ 刚输入的标题不丢（R4）→ Task 5 交互层点击时读测试

---

### Task 1: 组件契约 + 分发器 + 纯函数基础

**Files:**
- Create: `src/ui/panel/types.ts`（契约与状态类型）
- Create: `src/ui/panel/dispatcher.ts`（PanelDispatcher + 可注入 seams）
- Modify: `src/ui/viewHelpers.ts`（新增 resolveRemaining、peerStructureChanged 纯函数）
- Test: `tests/panelDispatcher.test.ts`、`tests/viewHelpers.test.ts`（追加）

**Interfaces:**
- Produces:
  - `PanelComponent { mount(host: HTMLElement, ctx: PanelCtx): void; dispose(): void; onFrame?(nowMs: number): void; onSecond?(state: PanelState): void; onStructure?(state: PanelState): void }`
  - `PanelState`（time 切片：phase/running/endsAtMs/remainingMs/totalMs/remainingDisplayMs；structure 切片：interruptions/cycleIndex/cycleFallen/title/anchor/settings/presence/durationEditable/today）
  - `PanelCtx { engine: TimerEngine; getSettings(): Settings; interaction: InteractionState }`（InteractionState 在 Task 5 定义，此处先以接口占位）
  - `DispatcherSeams { now(): number; raf(cb: (t: number) => void): number; cancelRaf(id: number): void; setTimeout(cb: () => void, ms: number): number; clearTimeout(id: number): void; isVisible(): boolean }`
  - `PanelDispatcher { register(c: PanelComponent): void; dispatchStructure(s: PanelState): void; tickSecond(s: PanelState): void; setFrameActive(active: boolean): void; dispose(): void }`
  - `resolveRemaining(snap: TimerSnapshot, totalMs: number, nowMs: number): number`（running→max(0,endsAt-now)；paused 非 idle→remainingMs；idle→totalMs）
  - `peerStructureChanged(prev: PersonView[], next: PersonView[]): boolean`（结构投影＝人员 id 有序列表/名字/相位/标题/任务；任一不同即 true）

- [ ] **Step 1: 写 resolveRemaining 失败测试**

在 tests/viewHelpers.test.ts 追加：running+endsAt → max(0,endsAt-now)；paused 非 idle+remainingMs → remainingMs；idle → totalMs；endsAt 已过 → 0。用具体数值断言。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/viewHelpers.test.ts -t resolveRemaining`
Expected: FAIL（resolveRemaining 未定义）

- [ ] **Step 3: 实现 resolveRemaining**

把 timerView.ts:261-269 的 remainingMs 逻辑搬为纯函数（注入 nowMs，不读 Date.now）。签名见 Interfaces。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/viewHelpers.test.ts -t resolveRemaining` → PASS

- [ ] **Step 5: 写 peerStructureChanged 失败测试**

构造 PersonView 数组：仅 remainingMs/stale/lastSeenText 变 → false；id 集合/顺序/名字/相位/标题/任务变 → true。

- [ ] **Step 6: 跑确认失败**

Run: `npx vitest run tests/viewHelpers.test.ts -t peerStructureChanged` → FAIL（未定义）

- [ ] **Step 7: 实现 peerStructureChanged**

比较两数组的结构投影（map 出 id/name/phase/title/task 有序序列），任一不同即 true。签名见 Interfaces。

- [ ] **Step 8: 跑确认通过**

Run: `npx vitest run tests/viewHelpers.test.ts -t peerStructureChanged` → PASS

- [ ] **Step 9: 写分发器路由失败测试**

tests/panelDispatcher.test.ts：用 fake seams + spy 组件（记录 onFrame/onSecond/onStructure 调用）。断言：dispatchStructure 只调 onStructure；tickSecond 只调 onSecond；setFrameActive(true)+isVisible true → raf 被排、帧回调调 onFrame；setFrameActive(false) 或 isVisible false → cancelRaf、不再调 onFrame；dispose 清所有定时器。

- [ ] **Step 10: 跑确认失败**

Run: `npx vitest run tests/panelDispatcher.test.ts` → FAIL（PanelDispatcher 未定义）

- [ ] **Step 11: 实现 types.ts + dispatcher.ts**

PanelDispatcher：register 收集组件；dispatchStructure 遍历调 onStructure；tickSecond 遍历调 onSecond；setFrameActive 结合 seams.isVisible 决定启停 rAF 循环（循环内调各 onFrame 并自排下一帧）；dispose cancelRaf + clearTimeout。rAF 用 seams.raf（绑定窗口由调用方在 seams 注入，见 Task 2）。

- [ ] **Step 12: 跑确认通过**

Run: `npx vitest run tests/panelDispatcher.test.ts tests/viewHelpers.test.ts` → PASS

- [ ] **Step 13: Commit**

```bash
git add src/ui/panel/types.ts src/ui/panel/dispatcher.ts src/ui/viewHelpers.ts tests/panelDispatcher.test.ts tests/viewHelpers.test.ts
git commit -m "feat(panel): component contract + multi-cadence dispatcher + pure helpers"
```

---

### Task 2: 圆环连续组件（交付平滑圆环）

**Files:**
- Create: `src/ui/panel/ring.ts`
- Modify: `src/ui/timerView.ts`（buildSkeleton 圆环部分交给组件；render 移除圆环偏移更新；接分发器帧节奏）
- Modify: `styles.css:47`（移除 .at-ring-progress 的 stroke-dashoffset 过渡）
- Test: 活体/CDP（圆环平滑、弹出窗、折叠侧栏暂停）

**Interfaces:**
- Consumes: PanelComponent/PanelCtx/PanelState（Task 1）、ringDashOffset/resolveRemaining（viewHelpers）、PanelDispatcher
- Produces: `createRingComponent(): PanelComponent`（onFrame：remaining=resolveRemaining(snap,total,now)→progressEl.setAttribute('stroke-dashoffset', ringDashOffset(remaining,total))；onStructure：paused/idle/waiting 一次性设偏移；mount 建 track+progress SVG，dispose 清理）

- [ ] **Step 1: 实现 createRingComponent**

mount 建 SVG（沿用 buildSkeleton:182-198 的 track/progress 结构与常量）；onFrame 每帧设偏移（running 时）；onStructure 在 non-running 设一次偏移（paused 剩余/idle 满环/waiting 满环）。rAF 订阅由分发器 setFrameActive(running && visible) 驱动。

- [ ] **Step 2: timerView 接入圆环组件 + 移除 CSS 过渡**

buildSkeleton 圆环段改为 createRingComponent().mount；render() 删除 progressEl.setAttribute 行；scheduleClockTick 之外接分发器：running 时 setFrameActive(true)。seams.raf 绑 `this.contentEl.ownerDocument.defaultView.requestAnimationFrame`（R3：弹出窗用自身 window）。styles.css:47 删除 transition 行。

- [ ] **Step 3: 构建 + 类型检查**

Run: `npm run build` → 成功（tsc 通过）

- [ ] **Step 4: 活体验证（CDP 或手动）**

dev-vault 重载插件，1 分钟 focus：圆环连续平滑无顿挫（Review Focus 3/4）；弹出窗开圆环、最小化主窗 → 弹出窗圆环仍动；折叠侧栏 → ticker 暂停（CPU）；paused/idle 圆环静止正确；时钟编辑/滚轮 waiting 满环不破坏。

- [ ] **Step 5: Commit**

```bash
git add src/ui/panel/ring.ts src/ui/timerView.ts styles.css
git commit -m "feat(panel): continuous rAF ring component, remove stepped CSS transition"
```

---

### Task 3: 时钟数字组件（按秒翻 + 编辑守卫）

**Files:**
- Create: `src/ui/panel/clock.ts`
- Modify: `src/ui/timerView.ts`（数字更新/编辑交互迁入组件；scheduleClockTick 改由分发器 tickSecond 驱动）
- Test: `tests/viewHelpers.test.ts`（数字边界回归已在 3ee8b77，沿用）+ 活体编辑验证

**Interfaces:**
- Consumes: PanelComponent/PanelCtx/PanelState、msToNextSecondBoundary/formatClock、InteractionState.clockEditing（Task 5；此处先用 view 级现有 clockEditing 字段过渡）
- Produces: `createClockComponent(): PanelComponent`（onSecond：!clockEditing 时 clockEl.setText(formatClock(remainingDisplayMs))；mount 建 clockEl + 点击/keydown/blur 编辑监听；编辑逻辑 openClockEditor/commitClockEditor/cancelClockEdit/endClockEdit 迁入或经 ctx.interaction）

- [ ] **Step 1: 实现 createClockComponent**

mount 建 clockEl（沿用 buildSkeleton:201-209）；onSecond 秒翻（编辑守卫）；编辑交互（open/commit/cancel/end + onClockKeydown）迁入组件，经 ctx 访问 engine。整秒链由分发器 tickSecond 驱动（沿用 msToNextSecondBoundary + overshoot）。

- [ ] **Step 2: timerView 接入 + 移除 render 数字段**

render() 删除 clockEl.setText/toggleClass 行；scheduleClockTick 改为分发器 tickSecond（组装 PanelState 后调）。编辑守卫保留。

- [ ] **Step 3: 构建 + 单测**

Run: `npm run build && npx vitest run tests/viewHelpers.test.ts` → 成功（含跳秒回归）

- [ ] **Step 4: 活体验证**

数字按秒翻不跳格（含零迟到相位）；点击编辑/Enter 提交/Esc 取消/滚轮调时正常；相位变化取消编辑；waiting 编辑圆环满环。

- [ ] **Step 5: Commit**

```bash
git add src/ui/panel/clock.ts src/ui/timerView.ts
git commit -m "feat(panel): per-second clock digit component with edit guard"
```

---

### Task 4: Peers 组件（每秒重算模型 + DOM diff，R1）

**Files:**
- Create: `src/ui/panel/peers.ts`
- Modify: `src/ui/timerView.ts`（renderPeers 迁入组件）
- Test: `tests/viewHelpers.test.ts`（peerStructureChanged 已在 Task 1）+ 活体退避验证

**Interfaces:**
- Consumes: PanelComponent/PanelCtx/PanelState、peerStructureChanged、mergeByPerson/peerCardModel（peerStore）、getPresence
- Produces: `createPeersComponent(): PanelComponent`（onSecond + onStructure：每秒/每事件重算 mergeByPerson(slots,now)→若 peerStructureChanged 重建卡片，否则只更新已有节点的倒计时文本/stale class/lastSeen/dot 颜色/排序；presence null 隐藏整区）

- [ ] **Step 1: 实现 createPeersComponent**

mount 建 peersEl；onSecond/onStructure 重算模型（走 getPresence→mergeByPerson→interpolateRemaining 双段 age，不本地递减）；peerStructureChanged 决定重建 vs 仅更新时间派生节点。保留现有卡片 DOM 结构（buildSkeleton/renderPeers:354-402）。

- [ ] **Step 2: timerView 接入 + 移除 renderPeers**

render() 删 renderPeers 调用；分发器 tickSecond 与 dispatchStructure 都路由到 peers。

- [ ] **Step 3: 构建 + 单测**

Run: `npm run build && npx vitest run tests/viewHelpers.test.ts` → 成功

- [ ] **Step 4: 活体验证（Review Focus 1）**

联机开：对端倒计时每秒平滑插值不向上跳；断开 relay（退避）→ 对端 ~15s 内变灰、lastSeen 分钟递增仍每秒更新（不冻 30s）；watchPeers 关 → 整区消失。

- [ ] **Step 5: Commit**

```bash
git add src/ui/panel/peers.ts src/ui/timerView.ts
git commit -m "feat(panel): peers component with per-second model recompute + DOM diff"
```

---

### Task 5: 结构组件 + 交互层 + 删签名补丁

**Files:**
- Create: `src/ui/panel/structure.ts`（buttons/apples/anchor/title/stats/phase/note 组件）、`src/ui/panel/interaction.ts`（InteractionState）
- Modify: `src/ui/timerView.ts`（这些区域迁入组件；删 buttonsSignature/appleRenderUnchanged/twigRenderUnchanged 的每秒跳过用途）
- Modify: `src/ui/viewHelpers.ts`（若签名助手仅此处用则移除）
- Test: `tests/panelInteraction.test.ts` + 活体动画/点击验证

**Interfaces:**
- Consumes: PanelComponent/PanelCtx/PanelState、appleRow/twigRow/twigLayout/renderTwigDom、buttonsSignature（评估去留）
- Produces:
  - `InteractionState { pendingAnchor: Anchor | null; noteArmed: boolean; clockEditing: boolean; ... }`（view 级共享，组件经 ctx.interaction 访问；点击时读 DOM 如 titleInputEl.value 保留——R4）
  - `createButtonsComponent/createApplesComponent/createAnchorComponent/createTitleComponent/createStatsComponent/createPhaseComponent/createNoteComponent(): PanelComponent`（均 onStructure；apples 拥有脉冲/树枝动画，状态没变不重建）

- [ ] **Step 1: 写交互层点击时读测试（Review Focus 5）**

tests/panelInteraction.test.ts：Start 点击读 titleInputEl.value（即使 PanelState.title 快照旧）→ engine.startFocus 拿到刚输入标题；pendingAnchor 由 Pick 写、Start 消费；Interrupted arm 速记行。

- [ ] **Step 2: 跑确认失败**

Run: `npx vitest run tests/panelInteraction.test.ts` → FAIL（InteractionState 未定义）

- [ ] **Step 3: 实现 interaction.ts**

InteractionState 持有共享态（pendingAnchor/noteArmed/clockEditing）+ 点击时读 DOM 的助手。签名见 Interfaces。

- [ ] **Step 4: 跑确认通过**

Run: `npx vitest run tests/panelInteraction.test.ts` → PASS

- [ ] **Step 5: 实现结构组件**

buttons/apples/anchor/title/stats/phase/note 各 onStructure，只写自己 DOM。apples 状态没变不重建（动画存活）；buttons 点击时经 interaction 读标题/锚点。

- [ ] **Step 6: timerView 接入 + 删 render 对应段 + 删签名补丁**

render() 删除这些区域更新；移除纯为每秒重建存在的签名跳过（buttonsSignature/appleRenderUnchanged/twigRenderUnchanged 若仅此处用）。结构组件只由 dispatchStructure 驱动。把 Task 3 时钟组件的编辑守卫从 view 级 clockEditing 字段切到 ctx.interaction.clockEditing（共享态归一）。

- [ ] **Step 7: 构建 + 单测**

Run: `npm run build && npm test` → 成功

- [ ] **Step 8: 活体验证**

圆点脉冲/树枝增量动画存活不被打断；按钮点击不吞；标题/速记焦点保持；锚点跳转正确；今日统计正确；时钟编辑仍正常（共享态切换后）。

- [ ] **Step 9: Commit**

```bash
git add src/ui/panel/structure.ts src/ui/panel/interaction.ts src/ui/timerView.ts src/ui/viewHelpers.ts tests/panelInteraction.test.ts
git commit -m "feat(panel): structural components + view-level interaction layer, drop per-second skip patches"
```

---

### Task 6: main.ts 接线 + timerView 收薄 + 全量验证

**Files:**
- Modify: `src/main.ts`（settings-change/workspace/day-change 结构入口；refreshUI 改组装 PanelState→dispatchStructure；registerView ctx 加 interaction）
- Modify: `src/ui/timerView.ts`（收薄为 orchestrator：buildSkeleton 经组件 mount、持分发器与交互层、onOpen/onClose 启停）
- Test: `tests/panelWiring.test.ts`（settings-change/day-change 路由）+ 全量活体/CDP

**Interfaces:**
- Consumes: 全部组件 + PanelDispatcher + InteractionState
- Produces: timerView 薄 orchestrator；main.ts 三入口接线

- [ ] **Step 1: 写 settings-change/day-change 路由失败测试（Review Focus 2）**

tests/panelWiring.test.ts：settings 变更（watchPeers/panelCycleStyle/duration）→ dispatchStructure 被调、受影响组件更新；dayKey 变 → 今日统计清零重载。用 fake engine/settings seams。

- [ ] **Step 2: 跑确认失败 → 接线 main.ts → 跑确认通过**

saveSettings 后通知面板 dispatchStructure；workspace active-leaf-change/file-open → 锚点行刷新；heartbeat dayKey 检查 → 面板今日统计刷新（复用现有 heatmapDay 逻辑扩到面板）。refreshUI 改为组装 PanelState→dispatchStructure。

- [ ] **Step 3: timerView 收薄**

删除已迁出的 render 残留；onOpen 建组件+注册分发器+启动节奏；onClose dispose 分发器+组件（停 rAF/定时器，R3 防泄漏）；buildSkeleton 可重入（活实例重建先 dispose 旧组件）。

- [ ] **Step 4: 全量门禁**

Run: `npm test && TZ=UTC npm test && npm run lint && npm run build` → 全绿（lint 0 errors）

- [ ] **Step 5: 全量活体/CDP 回归**

重建 /tmp/at-gui CDP 工具链，跑现有 GUI 清单（设置 6 组/面板全交互/任务锚点/记录写入/状态栏/苹果串/今日小结/明暗窄栏/重启电池场景）+ 本次新增（圆环平滑/弹出窗/折叠暂停/退避 stale/设置即时生效/锚点跟随/跨午夜）。console 零错误。用完请用户普通方式重启 Obsidian 关端口。

- [ ] **Step 6: Commit**

```bash
git add src/main.ts src/ui/timerView.ts tests/panelWiring.test.ts
git commit -m "feat(panel): wire settings/workspace/day-change entries, thin TimerView orchestrator"
```

---

## 迁移期共存说明

Task 2–5 期间 timerView 是混合态：已迁区域走分发器组件，未迁区域仍在 render()。每个 Task 把一段从 render() 搬出并删除该段，render() 逐步缩小，Task 6 清空。整秒链在 Task 3 改由分发器 tickSecond 驱动；此前 scheduleClockTick 仍驱动未迁数字。每 Task 结束面板须完整可用（构建+活体），不攒到最后。

## 收尾

全部 Task 完成、全量验证通过后：工作树合入 main（pull→merge→验证），不 push；更新待办簿 2026-12-16 架构条目为 [done]；移除任何临时探针/CDP 端口。