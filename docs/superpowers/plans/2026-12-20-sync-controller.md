# 同步专注控制器提取 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 main.ts 的同步专注编排提取为零 obsidian 依赖的 SyncFocusController，行为逐条保持，控制器级单测覆盖每条分支

**Architecture:** 新控制器 `src/presence/syncController.ts` 注入 clock/engine/settings/identity/slots/通知回调；main.ts 声明期构造＋懒读闭包，切换后只剩接线与适配。TDD 顺序：先补控制器测试（红）→逐字搬代码（绿）→main 切换→GUI 回归。施工期间 main.ts 在 Task 5 之前零改动，既有基线始终绿

**Tech Stack:** TypeScript、vitest（手动 fake clock 队列）、真 TimerEngine/InviteHost/InviteGuest（纯件）

**Spec:** docs/superpowers/specs/2026-12-19-sync-controller-design.md（行为清单 §7 编号 A1–I3 是本计划的验收依据，测试按编号分组）

## Global Constraints

- 行为保持（纯重构）；三条范围外缺陷原样钉住不修：join 守卫钟差子情形（B1）、released 横幅遮自愈（E5）、sync-focus 3 minors（invite.ts/inviteRow.ts 零改动）
- 用户可见字符串禁 pomodoro；新内部标识符避开 pomo/pomodoro
- 命令 ID、记录行格式、TimerViewCtx/SettingsHost 接口形状不动
- 控制器零 obsidian import、不直读 Date.now/window（clock 注入）；tests/syncController.test.ts 同样零 obsidian、零 main.ts import
- `.npmrc` legacy-peer-deps=true 与 vitest.config.ts env.TZ='Asia/Shanghai' 不删
- 既有测试零改动（panelWiring/taskCommand/todayCounter 壳基线靠声明期构造保住）；基线 1147+3 只增不减
- lint 0 error/0 warning；版本号不抬；不 push 不打 tag
- 文件边界：src/main.ts、src/presence/syncController.ts（新）、tests/syncController.test.ts（新）、tests/syncWiring.test.ts（新）、docs/superpowers/；invite.ts/client.ts/protocol.ts/peerStore.ts/peerCopy.ts/clockOffset.ts/inviteRow.ts/settings.ts 不动
- 重构中发现新 bug：登记台账 [open]，不顺手改行为
- 中文交流全角标点；commit message 英文 conventional commits

## Review Focus

控制器测试钉控制器行为，但以下五类输入/失败模式跨在接线或测试盲区上，最可能咬到真实用户——每条已落到 owning task 的测试步骤：

1. **onRoom 分账顺序接反**（main 先 upsertSlots 再 ctrl.onRoom；接反则 guest 读旧 slots，offer 慢一拍）→ Task 5 W1 壳测试钉顺序
2. **非零钟差下集合时刻换算错**（测试容易全用 offset=null；offset 符号/公式接错则到点时刻偏）→ Task 3 D3-offset＋E1 带 +5000ms 用例
3. **定时器触发与 onRoom 释放交错重入**（同一刻集合开始与释放证据到达，所有权规则失效则幽灵 synced）→ Task 3 interleaving 用例
4. **热重启后新客户端首轮 broadcast 丢在途承诺**（getSync 闭包接错则 settings 保存后邀请消失）→ Task 5 W2 壳测试
5. **rowModel remainingMs 双路径**（running 用 endsAtMs-now、paused 用冻结 remainingMs；只测 running 则 paused 代价警告错）→ Task 3 H1 双路径用例

## File Structure

- Create `src/presence/syncController.ts` — SyncFocusController＋SyncFocusDeps＋SyncEnginePort；唯一职责：sync-focus 编排（7 状态字段＋定时器＋动作＋反应＋读取）
- Create `tests/syncController.test.ts` — 行为清单 A–H 控制器级测试；fake clock 基建内置（仅此文件用，不抽共享模块）
- Create `tests/syncWiring.test.ts` — main 接线壳测试 W1/W2（import main.ts，经 vitest alias 走 obsidian-stub；与纯控制器测试分文件）
- Modify `src/main.ts` — 声明期构造 sync 字段＋九处接线委托＋删除搬出段落（Task 5 一次切换）
- Create `docs/superpowers/plans/2026-12-20-sync-controller-gui-verification.md` — GUI 验证记录（Task 6 产出）

### 控制器适配表（搬移时 this.* → deps.* 的唯一映射）

| main.ts 原写法 | 控制器写法 |
|---|---|
| `this.settings` | `this.deps.getSettings()` |
| `this.engine.getSnapshot()/abandon()/skipBreak(x)/editPendingDuration(x)/startFocus(x)` | `this.deps.engine.*`（同签名） |
| `this.sound.unlock()` | `this.deps.unlockSound()` |
| `Date.now()` | `this.deps.clock.now()` |
| `window.setTimeout(fn, ms)` / `window.clearTimeout(id)` | `this.deps.clock.setTimer(fn, ms)` / `this.deps.clock.clearTimer(id)` |
| `this.personId` / `this.deviceSuffix` | `this.deps.getIdentity().personId` / `.deviceSuffix` |
| `this.presenceSlots` | `this.deps.getSlots()` |
| `this.presence?.notifyEngineEvent()` | `this.deps.notifyPresence()` |
| `this.refreshUI()` | `this.deps.refreshUI()` |
| 7 个 sync 状态字段 | 同名控制器字段（inviteHost/inviteGuest/syncOffset/syncStartTimerId/syncTimerInviteId/syncedInviteId/syncReleaseTimerId） |

搬移＝逐字复制＋按上表替换，不改逻辑、不改顺序、不改常量（横幅 10_000 字面量保留）。行号以 main HEAD e7519a3 为基线参考，施工时按符号名定位。

### 控制器 import 面（全部纯件或 type-only）

```ts
import { InviteGuest, InviteHost, buildInviteRowModel, hostAllowed, nextFocusMs,
  syncFeatureEnabled, syncStartTooLate, yieldAction, type InviteRowModel } from './invite'
import { estimateOffset, toLocalStart } from './clockOffset'
import { buildSlotId, type InviteWire, type OutboundSync } from './protocol'
import type { SlotEntry } from './peerStore'
import type { PresenceClock } from './client'
import type { Settings } from '../settings'
import type { Anchor, TimerEvent, TimerSnapshot } from '../types'
```

---

### Task 1: 依赖＋测试基建＋控制器骨架＋读取面

**Files:**
- Create: `src/presence/syncController.ts`
- Create: `tests/syncController.test.ts`

**Interfaces:**
- Produces: `SyncFocusDeps`/`SyncEnginePort`（spec §5.1 原样）；`SyncFocusController` 构造器 `constructor(private deps: SyncFocusDeps)`；本任务落 `hostRefusal(): 'feature-off' | 'busy' | null`、`outbound(): OutboundSync`、`rowModel(): InviteRowModel | null` 三个公开方法＋7 状态字段（inviteGuest = new InviteGuest() 声明期初始化，其余 null）
- Produces（测试基建，后续任务共用）: `makeFakeClock()`、`makeController()`、`makeSettings()`、`makeSlot()`、`makeInvite()`、常量 `T0`

- [ ] **Step 1: 安装依赖＋确认基线**

Run: `npm ci && npm test`
Expected: 安装成功（.npmrc legacy-peer-deps 生效）；1147+3 全绿（起点确认，main.ts 此时零改动）

- [ ] **Step 2: 写测试基建＋读取面失败测试**

tests/syncController.test.ts 顶部基建（后续任务只增不改）：

```ts
import { describe, expect, test } from 'vitest'
import { SyncFocusController } from '../src/presence/syncController'
import { TimerEngine } from '../src/timer/engine'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'
import type { SlotEntry } from '../src/presence/peerStore'
import type { InviteWire } from '../src/presence/protocol'
import type { TimerConfig } from '../src/types'

const T0 = Date.UTC(2026, 11, 20, 10, 0, 0) // UTC 构造，TZ 无关
const CONFIG: TimerConfig = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15,
  longBreakInterval: 4, autoStartBreak: false, autoStartFocus: false, author: 'test' }

function makeFakeClock() {
  let nowMs = T0, nextId = 1
  const timers = new Map<number, { fn: () => void; atMs: number }>()
  const armed: number[] = [], cancelled: number[] = []
  return {
    now: () => nowMs,
    setTimer: (fn: () => void, ms: number) => { const id = nextId++; timers.set(id, { fn, atMs: nowMs + ms }); armed.push(ms); return id },
    clearTimer: (id: number) => { cancelled.push(id); timers.delete(id) },
    advance(ms: number) { // 正常流逝：按到期顺序触发，触发前把 now 拨到该定时器时刻（准时触发）
      const target = nowMs + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.atMs <= target)
          .sort((a, b) => a[1].atMs - b[1].atMs || a[0] - b[0])
        if (due.length === 0) break
        const [id, t] = due[0]; timers.delete(id); nowMs = t.atMs; t.fn()
      }
      nowMs = target
    },
    sleep(ms: number) { nowMs += ms }, // 机器睡眠：now 跳变但不触发任何定时器
    wake() { // 唤醒补触发：所有在途定时器在当前（已过期的）now 下触发——回调看到的是晚点时刻
      const due = [...timers.entries()].sort((a, b) => a[1].atMs - b[1].atMs || a[0] - b[0])
      for (const [id, t] of due) { timers.delete(id); t.fn() }
    },
    pending: () => timers.size, armed, cancelled,
  }
}

function makeSettings(over: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, shareTitleWith: {}, shareRecordsWith: {}, copyPeerLogFrom: {}, knownContacts: {},
    enablePresence: true, broadcastMyPresence: true, watchPeers: true, receiveInvites: true,
    pollIntervalSec: 3, focusMinutes: 25, ...over }
}

function makeController(settingsOver: Partial<Settings> = {}, configOver: Partial<TimerConfig> = {}) {
  const clock = makeFakeClock()
  const settings = makeSettings(settingsOver)
  const engine = new TimerEngine({ ...CONFIG, focusMinutes: settings.focusMinutes, ...configOver }, () => clock.now())
  const slots: SlotEntry[] = []
  const identity = { personId: 'me', deviceSuffix: 'dev1' }
  const calls = { notify: 0, refresh: 0, unlock: 0 }
  const ctrl = new SyncFocusController({
    clock, engine, unlockSound: () => { calls.unlock++ },
    getSettings: () => settings, getIdentity: () => identity, getSlots: () => slots,
    notifyPresence: () => { calls.notify++ }, refreshUI: () => { calls.refresh++ },
  })
  return { ctrl, clock, engine, settings, slots, identity, calls }
}

function makeSlot(over: Partial<SlotEntry> & { personId: string }): SlotEntry {
  return { slotId: `${over.personId}-dev`, device: 'desktop', name: over.personId, phase: 'idle',
    running: false, remainingMs: 0, cycleIndex: 0, today: { count: 0, minutes: 0 },
    seenAt: T0, relayNow: T0, localArrivalMs: T0, ...over }
}

function makeInvite(over: Partial<InviteWire> = {}): InviteWire {
  return { id: 'peer-100', startAtMs: T0 + 120_000, focusMs: 25 * 60_000, ...over }
}
```

读取面测试（A5 部分/G4/H1 空态/A4 空态）：

```ts
describe('读取面（A5/G4/H1/A4 空态）', () => {
  test('A5 hostRefusal: feature off → feature-off', () => {
    const { ctrl } = makeController({ enablePresence: false })
    expect(ctrl.hostRefusal()).toBe('feature-off')
  })
  test('A5 hostRefusal: 三开关全开＋无承诺 → null', () => {
    const { ctrl } = makeController()
    expect(ctrl.hostRefusal()).toBeNull()
  })
  test('G4 feature off → rowModel null', () => {
    const { ctrl } = makeController({ watchPeers: false })
    expect(ctrl.rowModel()).toBeNull()
  })
  test('H1 feature on＋空状态 → rowModel null（无 host/guest/offer）', () => {
    const { ctrl } = makeController()
    expect(ctrl.rowModel()).toBeNull()
  })
  test('A4 空态 outbound → {}', () => {
    const { ctrl } = makeController()
    expect(ctrl.outbound()).toEqual({})
  })
})
```

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/syncController.test.ts`
Expected: FAIL — Cannot find module '../src/presence/syncController'

- [ ] **Step 4: 创建控制器骨架＋读取面实现**

src/presence/syncController.ts：import 面（见 File Structure）＋SyncEnginePort/SyncFocusDeps（spec §5.1 原样）＋类：7 字段（inviteGuest = new InviteGuest()，其余 null）＋constructor(private deps: SyncFocusDeps)。三个方法逐字搬移＋适配表替换：
1. `hostRefusal()` ← main.ts openInviteModal 判定段（:844-853）：`if (!syncFeatureEnabled(this.deps.getSettings())) return 'feature-off'`；`if (!hostAllowed(this.inviteGuest.state.phase, this.syncedInviteId !== null)) return 'busy'`；`return null`
2. `outbound()` ← main.ts getSync 闭包（:656-663）：host invite WRAPPED＋guest.outbound()＋synced 标记合并，逐字
3. `rowModel()` ← main.ts getSyncInvite（:785-804）：remainingMs 双路径计算＋buildInviteRowModel 全 12 参数，逐字（now 取 clock.now()，可一次取值复用——spec §12.3 等价微调）

- [ ] **Step 5: 跑测试确认通过＋基线未破**

Run: `npx vitest run tests/syncController.test.ts && npm test`
Expected: 新测试 PASS；全套 1147+3+5 绿（main.ts 零改动）

- [ ] **Step 6: Commit**

```bash
git add src/presence/syncController.ts tests/syncController.test.ts
git commit -m "feat(presence): SyncFocusController skeleton + read surface with behavior tests (task 1)"
```

---

### Task 2: host 发起＋集合定时器＋到点集合

**Files:**
- Modify: `src/presence/syncController.ts`
- Modify: `tests/syncController.test.ts`

**Interfaces:**
- Consumes: Task 1 基建＋骨架
- Produces: `hostInvite(leadMs: number): void`；私有 `scheduleSyncStart(localStartMs: number, invite: InviteWire): void`、`clearSyncTimer(): void`、`handleSyncStart(invite: InviteWire): void`（Task 3/4 内部复用）

- [ ] **Step 1: 写失败测试（A1-A3/A4 合并/D1-D6）**

```ts
describe('host 发起（A1-A3）', () => {
  test('A1 focusMs 取 nextFocusMs：pendingFocusMs 优先于 settings.focusMinutes', () => {
    const { ctrl, engine, clock } = makeController()
    engine.editPendingDuration(30 * 60_000)
    ctrl.hostInvite(60_000)
    expect(ctrl.outbound().invite?.focusMs).toBe(30 * 60_000)
  })
  test('A1 休息中发起也取 focusMinutes，绝不用当前休息时长（nextFocusMs 相位无关）', () => {
    const { ctrl, engine, clock } = makeController()
    engine.startFocus({}); clock.advance(25 * 60_000) // focus 完成 → shortBreak（5min）
    expect(engine.getSnapshot().phase).toBe('shortBreak')
    ctrl.hostInvite(60_000)
    expect(ctrl.outbound().invite?.focusMs).toBe(25 * 60_000) // 不是 5min
  })
  test('A2 定时器 delay = max(0, toLocalStart(startAtMs, offset) - now)，先清后排', () => {
    const { ctrl, clock } = makeController()
    ctrl.hostInvite(60_000)
    expect(clock.armed.at(-1)).toBe(60_000) // offset=null → localStart=startAtMs=now+lead
    expect(clock.pending()).toBe(1)
  })
  test('A3 hostInvite 调 notifyPresence＋refreshUI 各一次', () => {
    const { ctrl, calls } = makeController()
    ctrl.hostInvite(60_000)
    expect(calls.notify).toBe(1); expect(calls.refresh).toBe(1)
  })
})

describe('outbound 合并（A4）', () => {
  test('A4 invite WRAPPED 不 spread；过期后无 invite', () => {
    const { ctrl, clock } = makeController()
    ctrl.hostInvite(60_000)
    const ob = ctrl.outbound()
    expect(ob.invite).toBeDefined(); expect(ob.invite?.id).toContain('me-')
    expect(Object.keys(ob)).toEqual(['invite']) // 无 joined/synced 时不产多余键
    clock.advance(60_001) // 过集合时刻（定时器已触发，见 D）→ invite 死
    expect(ctrl.outbound().invite).toBeUndefined()
  })
})

describe('到点集合（D1-D6）', () => {
  test('D3 idle：unlock→editPendingDuration→startFocus，顺序与参数逐字', () => {
    const { ctrl, engine, clock, calls } = makeController()
    ctrl.hostInvite(60_000)
    const inv = ctrl.outbound().invite!
    clock.advance(60_000)
    expect(calls.unlock).toBe(1)
    const snap = engine.getSnapshot()
    expect(snap.phase).toBe('focus'); expect(snap.running).toBe(true)
    expect(snap.endsAtMs! - clock.now()).toBe(inv.focusMs) // 同步专注时长＝邀请 focusMs
    expect(ctrl.outbound().synced).toBe(inv.id) // D4 host 侧标记
    expect(calls.notify).toBeGreaterThanOrEqual(2); expect(calls.refresh).toBeGreaterThanOrEqual(2)
  })
  test('D3 focus 让位：abandon 落记录后再 startFocus（yieldAction）', () => {
    const { ctrl, engine, clock } = makeController()
    engine.startFocus({ title: 'old' })
    const events: string[] = []; engine.on((e) => events.push(e.type))
    ctrl.hostInvite(60_000); clock.advance(60_000)
    expect(events).toContain('focus-abandoned')
    expect(events.filter((t) => t === 'focus-started').length).toBe(1) // 旧 startFocus 在订阅前
    expect(engine.getSnapshot().title).toBe('') // 同步专注不带旧 title
  })
  test('D3 break 让位：skipBreak(false) 抑制继承 autoStart，不偷会话', () => {
    const { ctrl, engine, clock } = makeController({}, { autoStartFocus: true })
    engine.startFocus({}); clock.advance(25 * 60_000) // focus 完成 → shortBreak（autoStartBreak false → 等待）
    expect(engine.getSnapshot().phase).toBe('shortBreak')
    const events: string[] = []; engine.on((e) => events.push(e.type))
    ctrl.hostInvite(60_000); clock.advance(60_000)
    expect(events.filter((t) => t === 'focus-started').length).toBe(1) // 只有同步这一次，无 autoStart 偷跑
  })
  test('D2 迟到静默失效：睡眠过 grace 后唤醒补触发 → 引擎不动/unlock 0/notify 增量 0/refresh+1', () => {
    const { ctrl, engine, clock, calls } = makeController()
    ctrl.hostInvite(60_000)
    const before = { phase: engine.getSnapshot().phase, notify: calls.notify, unlock: calls.unlock, refresh: calls.refresh }
    clock.sleep(60_000 + 60_001) // 机器睡眠过 startAtMs+INVITE_GRACE_MS(60s)，定时器未触发
    clock.wake() // 唤醒补触发：handleSyncStart 看到 now 已迟到
    expect(engine.getSnapshot().phase).toBe(before.phase)
    expect(calls.unlock).toBe(before.unlock)
    expect(calls.notify).toBe(before.notify) // 迟到路径不 notifyPresence
    expect(calls.refresh).toBe(before.refresh + 1)
    expect(ctrl.outbound().synced).toBeUndefined()
  })
  test('D1 触发先置空定时器 id：集合后 pending 0', () => {
    const { ctrl, clock } = makeController()
    ctrl.hostInvite(60_000); clock.advance(60_000)
    expect(clock.pending()).toBe(0)
  })
  test('D6/E6 断网照开：从未 onRoom，到点照样 startFocus', () => {
    const { ctrl, engine, clock } = makeController()
    ctrl.hostInvite(60_000); clock.advance(60_000)
    expect(engine.getSnapshot().phase).toBe('focus')
  })
})
```

注：非零钟差换算用例（Review Focus #2）依赖 onRoom，在 Task 3 的 D3-offset/E1 覆盖。D4 的 guest 侧 markSynced 正向断言也在 Task 3（join→fire 路径）。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/syncController.test.ts`
Expected: FAIL — ctrl.hostInvite is not a function

- [ ] **Step 3: 搬移实现**

逐字搬入＋适配表替换：
1. `hostInvite(leadMs)` ← main.ts:857-870（懒建 InviteHost(personId)、create 参数、scheduleSyncStart(toLocalStart(...))、notify＋refresh）
2. `scheduleSyncStart` ← main.ts:872-881（先 clearSyncTimer、置 syncTimerInviteId、delay=max(0,...)、回调先置空两 id 再 handleSyncStart）
3. `clearSyncTimer` ← main.ts:883-889
4. `handleSyncStart` ← main.ts:893-915（too-late 分支、unlock、yieldAction、editPendingDuration、startFocus({title:'',anchor:null})、markSynced 条件、syncedInviteId、notify＋refresh）

- [ ] **Step 4: 跑测试确认通过＋基线未破**

Run: `npx vitest run tests/syncController.test.ts && npm test`
Expected: 全 PASS；基线零改动

- [ ] **Step 5: Commit**

```bash
git add src/presence/syncController.ts tests/syncController.test.ts
git commit -m "feat(presence): host invite + gathering timer + yield-at-T with behavior tests (task 2)"
```

---

### Task 3: guest 面（action 四分支＋onRoom）

**Files:**
- Modify: `src/presence/syncController.ts`
- Modify: `tests/syncController.test.ts`

**Interfaces:**
- Consumes: Task 2 定时器机制（scheduleSyncStart/clearSyncTimer/handleSyncStart）
- Produces: `action(a: 'join' | 'leave' | 'ignore' | 'cancel'): void`、`onRoom(relayNow: number): void`（Task 5 main 接线消费）

- [ ] **Step 1: 写失败测试（A6/B1-B4/C1-C3/E1-E6/H1 双路径/interleaving）**

setup 惯例：peer offer 经 `slots.push(makeSlot({ personId: 'peer', invite: makeInvite() }))`＋`ctrl.onRoom(T0)` 到达 offered；join 经 `ctrl.action('join')`。

```ts
describe('join（B1-B4）', () => {
  test('B1【钉住①】host liveInvite 存活 → join 拒绝：refresh+1/notify+0/guest 与定时器不动', () => {
    // 登记簿 2026-12-19 join 守卫条目：钟差漂移子情形不在本单范围，钉现谓词
    const { ctrl, clock, calls, slots } = makeController()
    ctrl.hostInvite(60_000)
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite({ id: 'peer-200' }) }))
    ctrl.onRoom(T0)
    const n = calls.notify, r = calls.refresh, p = clock.pending()
    ctrl.action('join')
    expect(calls.notify).toBe(n); expect(calls.refresh).toBe(r + 1); expect(clock.pending()).toBe(p)
    expect(ctrl.outbound().joined).toBeUndefined()
  })
  test('B2 offer→join：joined＋排定时器＋notify/refresh＋outbound.joined', () => {
    const { ctrl, clock, calls, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join')
    expect(ctrl.outbound().joined).toBe('peer-100')
    expect(clock.armed.at(-1)).toBe(120_000)
    expect(calls.notify).toBe(1); expect(calls.refresh).toBe(1)
  })
  test('B3 过期 offer join 失败：不排定时器/notify 0/refresh 仍 1', () => {
    const { ctrl, clock, calls, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite({ startAtMs: T0 - 1 }) })); ctrl.onRoom(T0)
    ctrl.action('join')
    expect(clock.pending()).toBe(0); expect(calls.notify).toBe(0); expect(calls.refresh).toBe(1)
  })
  test('B4 leave 后同 id 不重弹：onRoom 同 offer → rowModel 非 offer', () => {
    const { ctrl, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join'); ctrl.action('leave'); ctrl.onRoom(T0)
    expect(ctrl.rowModel()?.kind).not.toBe('offer')
  })
})

describe('leave/ignore（C1-C3）', () => {
  test('C1 synced 中途 leave：focus 继续跑＋synced 标记清＋notify/refresh', () => {
    const { ctrl, engine, clock, calls, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join'); clock.advance(120_000) // 到点集合 → synced
    expect(engine.getSnapshot().phase).toBe('focus')
    ctrl.action('leave')
    expect(engine.getSnapshot().phase).toBe('focus') // 运行中 focus 不被打断
    expect(engine.getSnapshot().running).toBe(true)
    expect(ctrl.outbound().synced).toBeUndefined()
  })
  test('C2 ignore：offered→none，notify 0/refresh 1', () => {
    const { ctrl, calls, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('ignore')
    expect(ctrl.rowModel()).toBeNull(); expect(calls.notify).toBe(0); expect(calls.refresh).toBe(1)
  })
  test('C3 所有权：host 定时器在途时 leave（guest none）不清 host 定时器', () => {
    const { ctrl, clock } = makeController()
    ctrl.hostInvite(60_000)
    ctrl.action('leave') // invId=null ≠ syncTimerInviteId → 存活
    expect(clock.pending()).toBe(1); expect(ctrl.outbound().invite).toBeDefined()
  })
})

describe('cancel（A6）', () => {
  test('A6 cancel 清 host 自己的定时器；二次 cancel 不动 guest 承诺定时器', () => {
    const { ctrl, clock, slots } = makeController()
    ctrl.hostInvite(60_000); ctrl.action('cancel')
    expect(clock.pending()).toBe(0)
    expect(ctrl.outbound().invite?.cancelled).toBe(true) // carry 窗内仍广播
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite({ id: 'peer-300' }) })); ctrl.onRoom(T0)
    ctrl.action('join') // guest 承诺定时器 X
    ctrl.action('cancel') // hostInvId=null（已 cancelled）≠ X → X 存活
    expect(clock.pending()).toBe(1); expect(ctrl.outbound().joined).toBe('peer-300')
  })
})

describe('onRoom（E1-E6）', () => {
  test('E1 钟差采样：offset=+5000 生效；>24h 坏样本保留旧值', () => {
    const { ctrl, clock, slots } = makeController()
    ctrl.onRoom(T0 - 5000) // offset = local - relay = +5000
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite({ startAtMs: T0 + 120_000 }) }))
    ctrl.onRoom(T0 - 5000)
    ctrl.action('join')
    expect(clock.armed.at(-1)).toBe(125_000) // localStart = startAtMs + offset
    ctrl.onRoom(T0 - 5000 - 86_400_001) // 坏样本 → offset 不变
    // 再 join 不可（已 joined）；用 rowModel remainingMs 验 offset 仍 +5000
    expect(ctrl.rowModel()?.remainingMs).toBe(125_000)
  })
  test('E2 receiveInvites=false → 无 offer；true → offered', () => {
    const { ctrl, slots } = makeController({ receiveInvites: false })
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    expect(ctrl.rowModel()).toBeNull()
  })
  test('E3 释放检测：joined→inviter 消失 → released＋清自己的定时器＋横幅排 10s', () => {
    const { ctrl, clock, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join')
    slots.length = 0; ctrl.onRoom(T0) // inviter-left（正证据）
    expect(clock.pending()).toBe(1) // 集合定时器已清，剩横幅
    expect(clock.armed.at(-1)).toBe(10_000)
    expect(ctrl.rowModel()?.kind).toBe('released')
  })
  test('E4 横幅 10s 触发 clearRelease＋refresh；在途不重排', () => {
    const { ctrl, clock, calls, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join'); slots.length = 0; ctrl.onRoom(T0)
    const r = calls.refresh
    ctrl.onRoom(T0) // 横幅在途 → 不重排
    expect(clock.pending()).toBe(1)
    clock.advance(10_000)
    expect(ctrl.rowModel()).toBeNull(); expect(calls.refresh).toBe(r + 1)
  })
  test('E5【钉住②】released 横幅遮新鲜 offer：优先级 released>offer 保持', () => {
    // 登记簿 2026-12-19 断网自愈条目：不加「新鲜 offer 清横幅」
    const { ctrl, clock, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join'); slots.length = 0; ctrl.onRoom(T0) // released
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite({ id: 'peer-400' }) })); ctrl.onRoom(T0)
    expect(ctrl.rowModel()?.kind).toBe('released') // 横幅仍在，offer 被遮
    clock.advance(10_000)
    expect(ctrl.rowModel()?.kind).toBe('offer') // 横幅撕掉后 offer 现
  })
  test('E6 自身断网（无 onRoom）→ 承诺保持、到点照开', () => {
    const { ctrl, engine, clock, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join'); clock.advance(120_000) // 期间零 onRoom
    expect(engine.getSnapshot().phase).toBe('focus')
  })
  test('D3-offset 非零钟差集合：offset=+5000 → 到点时刻按 localStart（Review Focus #2）', () => {
    const { ctrl, engine, clock, slots } = makeController()
    ctrl.onRoom(T0 - 5000)
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite({ startAtMs: T0 + 120_000 }) }))
    ctrl.onRoom(T0 - 5000); ctrl.action('join')
    clock.advance(124_999); expect(engine.getSnapshot().phase).toBe('idle')
    clock.advance(1); expect(engine.getSnapshot().phase).toBe('focus')
  })
})

describe('interleaving（Review Focus #3）', () => {
  test('集合触发同刻释放证据到达：无幽灵 synced', () => {
    const { ctrl, clock, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join')
    clock.advance(120_000) // 定时器触发 → synced
    slots.length = 0; ctrl.onRoom(clock.now()) // 同刻 inviter 消失 → E3 释放
    expect(ctrl.outbound().synced).toBeUndefined()
    expect(ctrl.rowModel()?.kind).not.toBe('synced')
  })
})

describe('D4 guest 侧 markSynced（join→fire 正向钉）', () => {
  test('joiner 到点：outbound.synced＝邀请 id＋rowModel.kind synced', () => {
    const { ctrl, clock, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join'); clock.advance(120_000)
    expect(ctrl.outbound().synced).toBe('peer-100')
    expect(ctrl.rowModel()?.kind).toBe('synced')
  })
})

describe('rowModel 双路径（H1，Review Focus #5）', () => {
  // 槽位新鲜度阈值 max(15s, 5×poll)=15s：advance 后必须用「观察时刻」铺槽位，否则 stale 选不中 offer
  test('running focus 的 costWarningMs = endsAtMs - now', () => {
    const { ctrl, engine, clock, slots } = makeController()
    engine.startFocus({}); clock.advance(60_000) // 剩 24min
    const now = clock.now()
    slots.push(makeSlot({ personId: 'peer', seenAt: now, relayNow: now, localArrivalMs: now,
      invite: makeInvite({ startAtMs: now + 120_000 }) }))
    ctrl.onRoom(now)
    expect(ctrl.rowModel()?.costWarningMs).toBe(24 * 60_000)
    expect(ctrl.rowModel()?.costWarningKind).toBe('focus')
  })
  test('paused focus 的 costWarningMs = 冻结 remainingMs（时间流逝不改）', () => {
    const { ctrl, engine, clock, slots } = makeController()
    engine.startFocus({}); clock.advance(60_000); engine.pause() // 冻结 24min
    clock.advance(999_999) // 暂停期间时间流逝
    const now = clock.now()
    slots.push(makeSlot({ personId: 'peer', seenAt: now, relayNow: now, localArrivalMs: now,
      invite: makeInvite({ startAtMs: now + 120_000 }) })) // 远未来邀请，不被 advance 过期
    ctrl.onRoom(now)
    expect(ctrl.rowModel()?.costWarningMs).toBe(24 * 60_000)
  })
})

describe('hostRefusal busy（A5 补全）', () => {
  test('joined → busy；synced → busy', () => {
    const { ctrl, clock, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join'); expect(ctrl.hostRefusal()).toBe('busy')
    clock.advance(120_000); expect(ctrl.hostRefusal()).toBe('busy')
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/syncController.test.ts`
Expected: FAIL — ctrl.action is not a function

- [ ] **Step 3: 搬移实现**

1. `action(a)` ← main.ts syncInviteAction:806-841 四分支逐字（join 守卫早退、leave 的 endSynced＋所有权、ignore 不 notify、cancel 的 hostInvId 所有权）；尾部 refreshUI 保持
2. `onRoom(relayNow)` ← main.ts onRoom 回调中段:669-690 逐字：estimateOffset(now, relayNow) ?? 旧值；guestBefore/guestInviteId 快照；guest.onRoom(getSlots(), personId, now, {pollIntervalMs, offset, receiveInvites})；释放检测双重谓词；横幅 10_000 定时器（回调 clearRelease＋refreshUI）

- [ ] **Step 4: 跑测试确认通过＋基线未破**

Run: `npx vitest run tests/syncController.test.ts && npm test`
Expected: 全 PASS；基线零改动

- [ ] **Step 5: Commit**

```bash
git add src/presence/syncController.ts tests/syncController.test.ts
git commit -m "feat(presence): guest actions + onRoom seam with ownership/pin tests (task 3)"
```

---

### Task 4: 生命周期（onEngineEvent/onSettingsSaved/dispose）

**Files:**
- Modify: `src/presence/syncController.ts`
- Modify: `tests/syncController.test.ts`

**Interfaces:**
- Consumes: Task 2/3 全部状态与定时器
- Produces: `onEngineEvent(event: TimerEvent): void`、`onSettingsSaved(): void`、`dispose(): void`（Task 5 main 接线消费；至此控制器 API 面完整）

- [ ] **Step 1: 写失败测试（F1/G1-G3）**

```ts
describe('引擎事件（F1）', () => {
  test('focus-completed 清 synced 标记＋endSynced＋notify；focus-abandoned 同', () => {
    const { ctrl, clock, calls } = makeController()
    ctrl.hostInvite(60_000); clock.advance(60_000) // synced
    const n = calls.notify
    ctrl.onEngineEvent({ type: 'focus-completed' } as any)
    expect(ctrl.outbound().synced).toBeUndefined(); expect(calls.notify).toBe(n + 1)
  })
  test('其他事件/标记已空 → 全 no-op（notify 不增）', () => {
    const { ctrl, calls } = makeController()
    ctrl.onEngineEvent({ type: 'focus-started' } as any)
    ctrl.onEngineEvent({ type: 'focus-completed' } as any) // 标记本就 null
    expect(calls.notify).toBe(0)
  })
})

describe('设置与生命周期（G1-G3）', () => {
  test('G1 feature 仍启用 → 承诺存活（零动作）', () => {
    const { ctrl, clock, calls } = makeController()
    ctrl.hostInvite(60_000)
    ctrl.onSettingsSaved()
    expect(clock.pending()).toBe(1); expect(ctrl.outbound().invite).toBeDefined()
    expect(calls.notify).toBe(1); expect(calls.refresh).toBe(1) // 只有 hostInvite 那一次
  })
  test('G1 feature 禁用 → 全释放，不自己 notify/refresh', () => {
    const { ctrl, clock, calls, settings } = makeController()
    ctrl.hostInvite(60_000)
    settings.enablePresence = false
    const n = calls.notify, r = calls.refresh
    ctrl.onSettingsSaved()
    expect(clock.pending()).toBe(0); expect(ctrl.outbound()).toEqual({})
    expect(calls.notify).toBe(n); expect(calls.refresh).toBe(r)
  })
  test('G2 dispose 清两定时器；dispose 后 advance 不触发回调', () => {
    const { ctrl, clock, calls, slots } = makeController()
    slots.push(makeSlot({ personId: 'peer', invite: makeInvite() })); ctrl.onRoom(T0)
    ctrl.action('join'); slots.length = 0; ctrl.onRoom(T0) // 释放：集合定时器已清，横幅在途
    ctrl.hostInvite(60_000) // guest none → 允许；host 定时器＋横幅＝2
    expect(clock.pending()).toBe(2)
    ctrl.dispose()
    expect(clock.pending()).toBe(0)
    const r = calls.refresh
    clock.advance(200_000)
    expect(calls.refresh).toBe(r)
  })
  test('G3 新实例零承诺（memory-only，重启即 leave）', () => {
    const a = makeController(); a.ctrl.hostInvite(60_000)
    const b = makeController()
    expect(b.ctrl.outbound()).toEqual({}); expect(b.ctrl.rowModel()).toBeNull()
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/syncController.test.ts`
Expected: FAIL — ctrl.onEngineEvent is not a function

- [ ] **Step 3: 搬移实现**

1. `onEngineEvent(event)` ← main.ts onload 第三订阅:336-342 逐字（focus-completed/abandoned 且 syncedInviteId≠null → 清标记＋endSynced＋notifyPresence；无 refreshUI）
2. `onSettingsSaved()` ← main.ts saveSettings 禁用段:608-616 逐字（!syncFeatureEnabled → clearSyncTimer＋host=null＋leave＋endSynced＋标记 null；无通知）
3. `dispose()` ← main.ts onunload:575-579 的 sync 部分（clearSyncTimer＋横幅 clearTimeout＋置 null；无通知）

- [ ] **Step 4: 跑测试确认通过＋基线未破**

Run: `npx vitest run tests/syncController.test.ts && npm test`
Expected: 全 PASS；基线零改动

- [ ] **Step 5: Commit**

```bash
git add src/presence/syncController.ts tests/syncController.test.ts
git commit -m "feat(presence): lifecycle hooks (engine event/settings save/dispose) with tests (task 4)"
```

---

### Task 5: main.ts 切换＋接线壳测试＋全套门禁

**Files:**
- Modify: `src/main.ts`（spec §6 全部 8 点）
- Create: `tests/syncWiring.test.ts`

**Interfaces:**
- Consumes: SyncFocusController 完整 API（Task 1-4）
- Produces: main.ts 只剩接线与适配；W1/W2 接线壳测试

- [ ] **Step 1: 写接线壳失败测试（W1/W2，Review Focus #1/#4）**

tests/syncWiring.test.ts：复用 panelWiring 的 makeShell 模式（真 AppleTimerPlugin 构造＋假服务，不调 onload；p.engine/p.settings/p.personId/p.deviceSuffix/p.presenceSlots 预设；startPresence/stopPresence 走真方法但 PresenceClient 经 vi.mock 捕获 deps）：

```ts
import { afterEach, describe, expect, test, vi } from 'vitest'
// vi.mock('../src/presence/client') 捕获构造 deps；mock 类 start/stop/notifyEngineEvent/noteSettledRecord 空实现
// W1：真 startPresence → 捕获 deps.onRoom → spy p.sync.onRoom 记录调用瞬间 p.presenceSlots.length
//     → fire onRoom(fakeRoom) → 断言 slotsAtCall === fakeRoom.members.length（upsert 先行）且 relayNow 透传
// W2：feature on＋p.sync.hostInvite(60_000) → await plugin.saveSettings()（真，热重启）
//     → 新捕获 deps.getSync() 含 invite（在途承诺不丢）
```

W1/W2 具体断言：
1. W1 `expect(slotsAtCall).toBe(room.members.length)`＋`expect(relayNowArg).toBe(room.relayNow)`
2. W2 `expect(captured.getSync().invite).toBeDefined()`＋invite.id 与 hostInvite 产物一致

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/syncWiring.test.ts`
Expected: FAIL — main 尚未接线（p.sync 不存在或 onRoom 未走控制器）

- [ ] **Step 3: main.ts 切换（spec §6 逐点）**

1. 声明期字段（presence 状态段之后）：`private sync = new SyncFocusController({ ... })`——deps 全懒读闭包（spec §5.3 代码原样；engine 五方法闭包、clock 三闭包用 window/Date.now）
2. startPresence 的 getSync 改 `() => this.sync.outbound()`；onRoom 改 spec §6.1 代码（upsertSlots→this.sync.onRoom(room.relayNow)→discovered→copyPeerRecords→refreshUI，相对顺序逐字）
3. onload 第三 engine.on 改 `(event) => this.sync.onEngineEvent(event)`（订阅位置不动）
4. saveSettings 禁用段改 `this.sync.onSettingsSaved()`（位置不动）
5. onunload 改 `this.stopPresence(); this.sync.dispose()`（其余不动）
6. getSyncInvite/syncInviteAction 改一行委托；openInviteModal 判定改 `const refusal = this.sync.hostRefusal()`，两条 Notice 文案原样（'feature-off'→第一条、'busy'→第二条），InviteModal 回调改 `(leadMs) => this.sync.hostInvite(leadMs)`
7. 删除：7 状态字段、hostInvite/scheduleSyncStart/clearSyncTimer/handleSyncStart、getSyncInvite/syncInviteAction 旧体、onRoom 中段旧代码、saveSettings 旧禁用段、onunload 旧定时器清理
8. import 清理：main.ts 不再直接用 InviteGuest/InviteHost/buildInviteRowModel/hostAllowed/nextFocusMs/syncStartTooLate/yieldAction/estimateOffset/toLocalStart/buildSlotId（按 lint 未用报错逐个删；syncFeatureEnabled 若 saveSettings 外仍用则留）；新增 SyncFocusController import

- [ ] **Step 4: 跑接线测试＋全套门禁**

Run: `npx vitest run tests/syncWiring.test.ts && npm test && TZ=UTC npm test && npm run lint && npm run build`
Expected: W1/W2 PASS；全套绿（1147+3＋控制器新增＋W1/W2，既有测试零改动）；lint 0 error/0 warning；build 干净

- [ ] **Step 5: 范围外缺陷未修证明**

Run: `git diff e7519a3 --stat -- src/presence/invite.ts src/presence/client.ts src/ui/panel/inviteRow.ts src/settings.ts`
Expected: 空输出（四文件零改动）；B1/E5 钉住测试仍在且注释指向登记簿

- [ ] **Step 6: Commit**

```bash
git add src/main.ts tests/syncWiring.test.ts
git commit -m "refactor(main): delegate sync-focus orchestration to SyncFocusController; wiring tests (task 5)"
```

---

### Task 6: GUI 双 vault 活体回归（须用户同意开 9222）

**Files:**
- 工具：/tmp/at-gui/cdp.mjs、/tmp/at-gui/sync-verify.mjs（合成对端）、/tmp/at-gui/console-monitor.mjs
- Create: `docs/superpowers/plans/2026-12-20-sync-controller-gui-verification.md`
- dev-vault 符号链接临时重指工作树、验后还原（记忆 at-gui-cdp-environment）

**Interfaces:**
- Consumes: Task 1-5 全部产物（build 出的 main.js）；Obsidian --remote-debugging-port=9222

- [ ] **Step 1: 征得用户同意**

向用户请求开 9222 调试端口做 GUI 回归（简报硬要求）。用户不在场/不同意 → 单测部分已完成的事实先汇报，GUI 清单列好等确认，**不得跳过宣布完成**。中继可达性已探活（无 token 空 404 = 健康沉默，relay/README.md 判据）；认证探测用 dev-vault data.json 的 roomToken：`curl --noproxy '*' -sS -H "Authorization: Bearer <token>" 'http://100.84.64.88:8787/apple-presence/v1/room?me=probe'` 期望 200 JSON；不可达先报告勿硬跑

- [ ] **Step 2: 环境准备**

dev-vault/.obsidian/plugins/apple-timer 符号链接重指工作树根；起调试端口 Obsidian；console-monitor 挂上

- [ ] **Step 3: 主流程回归（参照 hardening Task 7 手法）**

A 发起→B 见 offer→B Join→到点双方让位开始→synced 行名字→B Leave（专注继续）→A Cancel 路径→到点消亡；记录行格式抽查

- [ ] **Step 4: 断网横幅＋join 守卫＋主开关＋双面板**

合成 host 停 POST 20s→guest 'Inviter unreachable — invite released' 横幅 10s 生命周期→恢复 offer 重现→重加；本机 host 存活时合成第二 host offer→Join 被拒；主开关 off→零包零定时器→承诺释放；popout 双面板状态一致

- [ ] **Step 5: console 零错误确认＋验证记录落盘**

console-monitor 日志零错误；结论写入 gui-verification.md（场景×结果×证据）

- [ ] **Step 6: 收尾还原**

符号链接还原主仓根；**让用户以普通方式重启 Obsidian 关 9222**；确认还原后 dev-vault 指向主仓

- [ ] **Step 7: Commit**

```bash
git add docs/superpowers/plans/2026-12-20-sync-controller-gui-verification.md
git commit -m "docs: GUI regression record for sync-controller extraction (task 6)"
```

---

### Task 7: 整分支终审＋合 main＋销单

**Files:**
- 主仓工作目录（合并操作不在工作树内做）
- ~/.claude/followups/obsidian-apple-timer.md

**Interfaces:**
- Consumes: Task 1-6 全部产物＋GUI 验证记录

- [ ] **Step 1: 整分支终审**

REQUIRED SUB-SKILL: superpowers:requesting-code-review（或 /code-review high）审 e7519a3..HEAD 整分支：行为保持 fidelity（适配表替换有无漏/错）、三条钉住项未被顺手修、接线顺序、lint/测试基线。Critical/Important 当场修；Minor 按项目惯例登记台账延后（不顺手改行为）

- [ ] **Step 2: 工作树门禁终跑**

Run: `npm test && TZ=UTC npm test && npm run build && npm run lint`
Expected: 全绿/0 error 0 warning

- [ ] **Step 3: 合并 main**

主仓 `git pull origin main` → `git merge worktree-refactor-sync-controller` → 冲突当场解决 → 主仓复跑 Step 2 门禁。**不 push**

- [ ] **Step 4: ExitWorktree(remove)**

改动已提交、无未提交残留 → remove

- [ ] **Step 5: 销单**

followups 登记簿 `handed-off(refactor-sync-controller)` 条目改 `[done]`，注明：「顺带清 lint」子项已随 P1 完成；行数 1429 已过期（施工前 1493，施工后以实测为准）；三条范围外缺陷条目仍 open 未动。本单若发现新 bug → 先追加 [open] 条目再销本单

- [ ] **Step 6: 汇报**

告知用户：纯重构行为保持、版本号未抬、已合本地 main 未 push；GUI 验证结论；main.ts 行数变化；控制器测试新增数