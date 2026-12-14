# 圆环时间就地编辑（一次性时长覆盖）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 break 等待开始与 idle 两个空档，点击圆环时间就地编辑或滚轮增减本次时长，一次性生效、不写设置、日志按真实时长记录。

**Architecture:** 引擎层新增一次性时长覆盖（idle 存 `pendingFocusMs`，等待态 break 直接改 `remainingMs` 并同步计划总长 `sessionTotalMs`），开始即消耗；纯逻辑解析/clamp/滚轮步进放新模块 `src/timer/duration.ts`；视图层只做输入框与滚轮事件的胶水。

**Tech Stack:** TypeScript、vitest（TDD）、Obsidian ItemView API（胶水层）、原生 DOM wheel/keydown 事件。

**Spec:** `docs/superpowers/specs/2026-12-14-clock-duration-edit-design.md`

## Global Constraints

1. 品牌规则：一切用户可见字符串禁止 pomodoro；新标识符避开 pomo/pomodoro 命名
2. 纯逻辑模块（src/timer、src/format、src/records 的 format/stats、src/ui/viewHelpers）零 obsidian import；`src/timer/duration.ts` 属纯逻辑，vitest 单测
3. 记录行格式是对外契约：本计划不改格式，`tests/recordFormat.test.ts` 不动
4. 仓库根 `.npmrc` 的 `legacy-peer-deps=true` 不删；`vitest.config.ts` 的 `env.TZ = 'Asia/Shanghai'` 不删
5. 合并前本地 `npm test && npm run build` 全绿，且 `TZ=UTC npm test` 复跑通过；永远不自动 push
6. 实现工作在独立 git 工作树进行（EnterWorktree，baseRef=head）；完成后合入 main 不 push
7. 引擎不变量：非法调用一律静默 no-op，绝不 throw；`running===true → endsAtMs 非空、remainingMs 为 null`
8. 中文叙述全角标点；段末不落句号

## Review Focus

1. 触控板一次轻扫发出几十个 wheel 事件 → 必须累积过阈值才走一档，不能「想加 1 分钟跳到 40 分钟」（Task 1 测试钉死）
2. 运行中/中途暂停的 phase 收到编辑调用 → 静默 no-op，日程与事件流都不变（Task 2 测试钉死）
3. 非法输入（空串、`abc`、`00:00`、负数）→ 还原原值，引擎状态零变化（Task 1 解析测试 + Task 4 手动清单）
4. 编辑过的 break 开始后重启 Obsidian → 完成记录仍按编辑后总长（Task 3 测试钉死）
5. Esc 取消输入框时 blur 事件随后触发 → 不得把已取消的值提交进引擎（Task 4 代码守卫 + 手动清单）
6. 一次性语义：覆盖被下一次 start 消耗后，再下一次回到设置默认值（Task 2 测试钉死）

## File Structure

- Create: `src/timer/duration.ts` — 纯逻辑：滑杆范围（从 settings.ts 迁入）、输入解析、clamp、滚轮步进
- Create: `tests/duration.test.ts` — 上述纯逻辑的单测
- Modify: `src/settings.ts` — 删本地 `durationSliderSpec`/`DurationSliderSpec` 定义，改为从 duration.ts import 并 re-export（settings.test.ts 的既有 import 路径不变）
- Modify: `src/types.ts` — `TimerSnapshot` 加两个可选字段；`TimerEventType` 加 `'duration-edited'`
- Modify: `src/timer/engine.ts` — 覆盖的设置/消耗/查询、break 计划总长、快照读写
- Modify: `tests/engine.test.ts` — 新 describe + 既有快照字面量补字段
- Modify: `tests/restore.test.ts` — 重启恢复用例
- Modify: `src/ui/timerView.ts` — 点击编辑输入框、滚轮监听、可编辑态样式类、总长改走引擎
- Modify: `styles.css` — `.at-clock-editable` 与 `.at-clock-input`
- 不改：`src/main.ts`（`'duration-edited'` 落入事件 switch 的 default，自动走 refreshUI + 快照保存）、`src/ui/statusBar.ts`（等待态 break 读 `remainingMs`，事件驱动自动刷新）、记录格式层

---

### Task 1: 纯逻辑时长模块 duration.ts

**Files:**
- Create: `src/timer/duration.ts`
- Create: `tests/duration.test.ts`
- Modify: `src/settings.ts:15-27`（定义迁出，改 re-export）

**Interfaces:**
- Consumes: 无（纯模块，零 obsidian import）
- Produces（后续任务全部依赖这些精确签名）:

```ts
export interface DurationSliderSpec { min: number; max: number; step: number }
export function durationSliderSpec(secondsMode: boolean, which: 'focus' | 'break'): DurationSliderSpec
// 语义：输入解析为毫秒。接受 `MM:SS`（分钟 1–3 位数字，秒 00–59）或纯数字（当作分钟，允许小数如 1.5）
// 结果 ≤ 0 或形状非法 → null。trim 两端空白
export function parseDurationInput(text: string): number | null
// 按 durationSliderSpec 的上下限 clamp（单位换算：secondsMode ? 秒 : 分钟）
export function clampDurationMs(ms: number, which: 'focus' | 'break', secondsMode: boolean): number
// 滚轮累积：acc' = acc + deltaY；steps = Math.trunc(acc' / threshold)；acc'' = acc' - steps * threshold
// steps 正 = 向下滚。threshold 默认 100
export function wheelSteps(acc: number, deltaY: number, threshold?: number): { acc: number; steps: number }
// 一档步长毫秒 = durationSliderSpec(...).step * (secondsMode ? 1000 : 60_000)
export function durationStepMs(which: 'focus' | 'break', secondsMode: boolean): number
```

- [ ] **Step 1: 写失败测试** `tests/duration.test.ts`

覆盖（断言用具体值）：
1. `durationSliderSpec` 四组合与 settings.test.ts 现值一致：`(false,'focus')→{min:1,max:60,step:1}`、`(false,'break')→{min:1,max:30,step:1}`、`(true,'focus')→{min:5,max:600,step:5}`、`(true,'break')→{min:1,max:300,step:1}`
2. `parseDurationInput('06:00')→360_000`；`('6')→360_000`；`('1.5')→90_000`；`(' 06:00 ')→360_000`；`('75:00')→4_500_000`（分钟不封顶 60，与 formatClock 一致）
3. 非法 → null：`''`、`'abc'`、`'00:00'`、`'0'`、`'-5'`、`'6:60'`、`'12:3:45'`
4. `clampDurationMs(999*60_000,'focus',false)→60*60_000`；`(30_000,'break',false)→60_000`（0.5 分钟抬到下限 1 分钟）；`(700_000,'break',true)→300_000`；`(2_000,'focus',true)→5_000`
5. `wheelSteps(0, 100)→{acc:0,steps:1}`；`(0,-100)→{acc:0,steps:-1}`；`(0,30)→{acc:30,steps:0}` 再 `(30,30)→{acc:60,steps:0}` 再 `(60,50)→{acc:10,steps:1}`（触控板小 delta 累积成一档）；`(0,-250)→{acc:-50,steps:-2}`
6. `durationStepMs('focus',false)→60_000`；`('break',false)→60_000`；`('focus',true)→5_000`；`('break',true)→1_000`

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/duration.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

1. 新建 `src/timer/duration.ts`：把 `src/settings.ts:15-27` 的 `DurationSliderSpec` 与 `durationSliderSpec` 原样迁入，再按 Interfaces 的签名与语义实现其余四个函数
2. `src/settings.ts` 删除本地定义，改为 `import { durationSliderSpec, type DurationSliderSpec } from './timer/duration'` 并 `export { durationSliderSpec, type DurationSliderSpec }`（settings.test.ts 与 settingsTab 的既有引用不动）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/duration.test.ts tests/settings.test.ts`
Expected: PASS（settings 既有测试因 re-export 保持绿）

- [ ] **Step 5: Commit**

```bash
git add src/timer/duration.ts src/settings.ts tests/duration.test.ts
git commit -m "feat(duration): pure parse/clamp/wheel-step helpers; move slider spec out of settings"
```

---

### Task 2: 引擎一次性覆盖（ live 行为 + 记录正确性）

**Files:**
- Modify: `src/types.ts:10-21`（TimerSnapshot）、`src/types.ts:48-50`（TimerEventType）
- Modify: `src/timer/engine.ts`
- Modify: `tests/engine.test.ts`

**Interfaces:**
- Consumes: Task 1 无直接依赖（引擎不 clamp 上下限，只守卫 `ms > 0` 且有限；范围 clamp 是视图层职责）
- Produces:

```ts
// types.ts
interface TimerSnapshot { /* 既有字段不动 */ sessionTotalMs?: number; pendingFocusMs?: number }
type TimerEventType = /* 既有 */ | 'duration-edited'
// engine.ts 新增公开方法
editPendingDuration(ms: number): void  // 不可编辑态或 ms 非法 → 静默 no-op；成功 emit 'duration-edited'
isDurationEditable(): boolean          // phase==='idle' || (break 且 !running 且 !hasStartedCurrentPhase)
plannedTotalMs(): number               // idle: pendingFocusMs ?? config.focusMinutes*60_000；其余: sessionTotalMs
```

引擎内部改动点（行号为当前 main）：
1. 新私有字段 `pendingFocusMs: number | null = null`
2. `startFocus`（:62）：`sessionTotalMs = this.pendingFocusMs ?? this.config.focusMinutes * MINUTE_MS`，随后 `this.pendingFocusMs = null`
3. `completeFocus`（:231）：算出 break 的 `remainingMs` 后同步 `this.sessionTotalMs = this.remainingMs`（break 计划总长从此有主）
4. `completeBreak`（:246）：`totalMs` 改用 `this.sessionTotalMs`，不再从 config 现取；record 的 `durationMinutes`/`startMs` 公式不变
5. `resetToIdle`（:281）：`sessionTotalMs = 0`；**不清** `pendingFocusMs`（它只被 startFocus 消耗）
6. `getSnapshot`（:150）：条件展开——`sessionTotalMs > 0` 时输出 `sessionTotalMs`，`pendingFocusMs !== null` 时输出 `pendingFocusMs`（idle 无覆盖时快照形状与旧版完全一致）
7. `editPendingDuration`：idle → `pendingFocusMs = ms`；等待态 break → `remainingMs = ms; sessionTotalMs = ms`；其余 no-op

- [ ] **Step 1: 写失败测试**（tests/engine.test.ts 新 describe `duration override`，沿用文件顶部 `engineWith`/`config`/fake clock 模式）

1. idle 编辑：`editPendingDuration(6*MIN)` → `plannedTotalMs()===6*MIN`、`getSnapshot().pendingFocusMs===6*MIN`、events 含 `'duration-edited'`；`startFocus({})` 后 `getSnapshot().sessionTotalMs===6*MIN` 且 `pendingFocusMs` 为 undefined；abandon → idle → 再 `startFocus` → `sessionTotalMs===25*MIN`（一次性，Review Focus 6）
2. 等待态 break 编辑：startFocus → tick 到 focus 完成（autoStartBreak:false）→ `editPendingDuration(6*MIN)` → `getSnapshot().remainingMs===6*MIN`、`plannedTotalMs()===6*MIN`；`start()`  emits `'break-started'`；tick 到结束 → `'break-completed'` 的 record `durationMinutes===6`、`startMs===endMs-6*MIN`
3. longBreak 同路径一例（longBreakInterval:1 触发长休，编辑为 20*MIN，record 20 分钟）
4. no-op 矩阵（Review Focus 2）：running focus、paused focus（startFocus 后 pause）、running break、paused break（start 后 pause）四态各调 `editPendingDuration(9*MIN)` → 快照深比较不变、events 长度不变
5. `isDurationEditable()` 真值表：idle true；等待 break true；上述四态 false
6. 非法值：idle 下 `editPendingDuration(0)`、`(-1000)`、`(NaN)`、`(Infinity)` → 全部 no-op
7. break 编辑后 `skipBreak()` → idle，`plannedTotalMs()===25*MIN`（break 覆盖不泄漏进 focus）
8. 既有 16 处 `getSnapshot()).toEqual({...})` 字面量：凡 phase 为 focus/break 的补 `sessionTotalMs`（值 = 该测试配置推导的总长）；idle 快照不加字段

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/engine.test.ts`
Expected: FAIL（新方法不存在；旧字面量断言此时仍绿）

- [ ] **Step 3: 实现**（按上面 7 个改动点 + types.ts 两处）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/engine.test.ts tests/restore.test.ts tests/taskCommand.test.ts`
Expected: PASS（restore/taskCommand 连带跑，确认快照新字段未破坏既有恢复/命令路径）

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/timer/engine.ts tests/engine.test.ts
git commit -m "feat(engine): one-shot duration override for waiting break and idle; break records use planned total"
```

---

### Task 3: 快照恢复（重启后覆盖与计划总长存活）

**Files:**
- Modify: `src/timer/engine.ts:203-229`（loadSnapshot）
- Modify: `tests/restore.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `plannedTotalMs()`、快照可选字段 `sessionTotalMs`/`pendingFocusMs`、`'duration-edited'`
- Produces: 无新接口（loadSnapshot 是私有方法，行为由 restore 公开路径验证）

loadSnapshot 改动：
1. focus 分支：`sessionTotalMs = snap.sessionTotalMs ?? this.config.focusMinutes * MINUTE_MS`（替换现 :217 的 best-effort 注释行）
2. break 分支：`sessionTotalMs = snap.sessionTotalMs ?? (未开始时 snap.remainingMs ?? full : full)`
3. **未开始判定升级**：现 :227 的启发式 `snap.running || (snap.remainingMs ?? full) < full` 在「编辑改短后重启」时误判（3 分钟 < 配置 5 分钟 → 被当成已暂停）。有 `snap.sessionTotalMs` 时改用精确判定：`hasStartedCurrentPhase = snap.running || (snap.remainingMs !== null && snap.remainingMs < snap.sessionTotalMs)`；legacy 快照（无该字段）保留旧启发式
4. 末尾：`this.pendingFocusMs = snap.pendingFocusMs ?? null`
5. `restore()` 的过期 focus 裁定路径（:182-196）**不动**——最近提交刚钉死 fresh-engine 计数口径

- [ ] **Step 1: 写失败测试**（tests/restore.test.ts 追加，沿用该文件既有快照构造模式）

1. 等待态 break 编辑后重启（legacy 形状，无 sessionTotalMs 字段）：快照 `{phase:'shortBreak', running:false, remainingMs:6*MIN, endsAtMs:null, ...}` → restore → `plannedTotalMs()===6*MIN`；start → tick 完成 → record `durationMinutes===6`
2. **运行中**编辑过的 break 重启（Review Focus 4）：快照 `{phase:'shortBreak', running:true, endsAtMs:now+4*MIN, remainingMs:null, sessionTotalMs:6*MIN, ...}` → restore → tick 完成 → record `durationMinutes===6`、`startMs===endMs-6*MIN`
3. idle 带 `pendingFocusMs:30*MIN` 的快照 → restore → `startFocus({})` → `sessionTotalMs===30*MIN`
4. **改短后重启不误判**：快照 `{phase:'shortBreak', running:false, remainingMs:3*MIN, sessionTotalMs:3*MIN, ...}`（配置短休 5 分钟）→ restore → `isDurationEditable()===true`、`start()` emits `'break-started'`（而非 `'resumed'`）
5. legacy 快照（两个新字段都缺）→ 行为与旧版一致：等待 break 的 plannedTotalMs = config 短休值、idle startFocus 用 config focus 值（既有测试保持绿即覆盖，此条显式补一个断言）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/restore.test.ts`
Expected: FAIL（新用例 1/2/3/4 失败）

- [ ] **Step 3: 实现 loadSnapshot 三处改动**

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/restore.test.ts tests/snapshotPersistence.test.ts tests/engine.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/timer/engine.ts tests/restore.test.ts
git commit -m "feat(engine): persist duration override and planned total across restart"
```

---

### Task 4: 视图胶水（点击编辑 + 滚轮）与样式

**Files:**
- Modify: `src/ui/timerView.ts`
- Modify: `styles.css`（`.at-clock` 在 :72 附近）

**Interfaces:**
- Consumes: Task 1 `parseDurationInput`/`clampDurationMs`/`wheelSteps`/`durationStepMs`；Task 2 `engine.editPendingDuration(ms)`/`engine.isDurationEditable()`/`engine.plannedTotalMs()`
- Produces: 无（终端胶水层；纯逻辑已在 Task 1/2 测尽）

实现要点（签名与事件行为钉死，DOM 细节留给实现者）：

1. 新私有字段：`clockInputEl: HTMLInputElement | null = null`、`wheelAcc = 0`
2. `buildSkeleton`：`clockEl.addEventListener('click', () => this.openClockEditor())`；`this.registerDomEvent(this.centerEl, 'wheel', (e) => this.onClockWheel(e), { passive: false })`（obsidian.d.ts:3068 确认支持 options）
3. `openClockEditor()`：`!engine.isDurationEditable()` 或已有输入框 → return；在 `centerEl` 内建 `input`（cls `at-clock-input`，value = 当前时钟文本，`type='text'`），隐藏 `clockEl`，`focus()` + `select()`；keydown：Enter → commit，Escape → cancel；blur → commit
4. **Esc 守卫（Review Focus 5）**：cancel 路径先置 `clockInputEl = null` 并移除 blur 监听（或先 remove 输入框再触发 blur 的写法天然安全——remove 前摘监听），保证 Esc 后的 blur 不再 commit
5. commit：`parseDurationInput(value)` → null 则 cancel；否则 `which = snap.phase==='idle' ? 'focus' : 'break'`，`clampDurationMs(ms, which, settings.secondsMode)` → `engine.editPendingDuration(...)` → 关输入框 → `render()`
6. `onClockWheel(e: WheelEvent)`：不可编辑或输入框打开 → return（不 preventDefault）；否则 `e.preventDefault()`；deltaMode 归一化：`1 → deltaY*16`、`2 → deltaY*100`、其余原值；`wheelSteps(this.wheelAcc, dy)` 更新累积；steps≠0 时 `next = clampDurationMs(engine.plannedTotalMs() - steps * durationStepMs(which, secondsMode), which, secondsMode)` → `editPendingDuration(next)`（上滚 deltaY<0 → steps<0 → 时长增加）
7. `render()`：`phaseTotalMs` 私有方法删除，总长改 `this.ctx.engine.plannedTotalMs()`；`clockEl.setText` 仅在 `clockInputEl === null` 时执行；`clockEl.toggleClass('at-clock-editable', engine.isDurationEditable())`
8. `styles.css`：`.at-clock-editable { cursor: pointer }` + hover 轻微提亮；`.at-clock-input` 字体/字号/字色对齐 `.at-clock`（读 :72 现有规则），宽约 `5.5ch`、居中、透明底、下边框用主题 accent，不撑跳布局

- [ ] **Step 1: 实现上述 8 点**（胶水层无新纯逻辑，不新增单测；既有测试保持绿）

- [ ] **Step 2: 全量验证**

Run: `npm test && npm run build`
Expected: 全绿 + 构建产物生成
Run: `TZ=UTC npm test`
Expected: 全绿（Global Constraints 5）

- [ ] **Step 3: 手动/GUI 验证清单**（Obsidian 实机；可用 /tmp/at-gui/cdp.mjs 工具链，用完让用户普通重启 Obsidian 关调试端口）

1. focus 结束（autoStartBreak 关）→ 圆环 05:00 呈可编辑态 → 点击改 `06:00` Enter → 时钟与圆环满圈显示 06:00 → Start → 状态栏 🍏 06:00 倒数 → 结束后日志 🍏 行 dur 6 分钟
2. 同空档滚轮上滚 1 档 → 06:00；下滚 2 档 → 04:00；触控板轻扫不跳变；滚到 01:00 再下滚停在下限
3. break 结束 → idle 25:00 → 点击改 `30:00` → Start → focus 30 分钟；该 focus 结束后下一次等待 break 仍是设置默认 5 分钟（一次性）
4. 输入 `abc` / 空 / `00:00` Enter → 还原原值；Esc → 还原且**不**提交（Review Focus 5）
5. focus 运行中/暂停中点击时钟、滚轮 → 无输入框、无调节、面板不滚动被劫持以外的副作用
6. 编辑等待 break 为 6 分钟后重启 Obsidian → 恢复显示 06:00，完成后记录 6 分钟
7. autoStartBreak 开 → focus 结束直接进 break 倒数，无编辑窗口（功能自然隐退）

- [ ] **Step 4: Commit**

```bash
git add src/ui/timerView.ts styles.css
git commit -m "feat(panel): click-to-edit and wheel-adjust the pending duration on the ring clock"
```

---

### Task 5: 收尾（设计文档销项 + 合并）

**Files:**
- Modify: `docs/superpowers/specs/2026-12-14-clock-duration-edit-design.md`（状态行改「已实现」）

- [ ] **Step 1: 全量复核**

Run: `npm test && npm run build && TZ=UTC npm test`
Expected: 全绿

- [ ] **Step 2: 合入 main（不 push）**

主仓库工作目录：`git pull origin main` → `git merge <工作树分支>` → 冲突当场解决 → 合并后再跑 `npm test && npm run build` → ExitWorktree（remove）

- [ ] **Step 3: Commit（如合并产生改动）并汇报**

向用户汇报：改动文件清单、测试数字、手动验证结果、未 push 状态