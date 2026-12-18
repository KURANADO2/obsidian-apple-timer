# 同步专注（Presence 2.0 · 4.1）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 房间内一人发起「T 时刻一起开始」，其他人显式加入，钟差对齐倒计时，集合时刻「到点让位」无缝切入同步专注

**Architecture:** 邀请搭现有 presence 广播便车（协议 v1 加可选公开字段 invite/joined/synced），中继保持笨黑板只做校验转发。两个新纯模块（clockOffset 钟差、invite 邀请状态机）承载全部决策逻辑，main.ts 胶水只做定时启动与事件接线，面板新增一个小字行组件

**Tech Stack:** TypeScript、vitest（obsidian 包由 tests/obsidian-stub.ts 顶替）、原生 DOM/SVG、node:crypto（中继，零 npm 依赖）

**Spec:** `docs/superpowers/specs/2026-12-18-sync-focus-design.md`（已批准，2026-12-18）

## Global Constraints

- 一切用户可见字符串禁 pomodoro；命令 ID 不带 `apple-timer-` 前缀（Obsidian 自动挂插件 id 下）
- 记录行格式不变：让位中断走现有 abandoned 路径，dataview 契约零影响
- 纯逻辑模块（src/presence/*、src/timer/*）零 obsidian import，vitest TDD；obsidian 胶水层走构建＋GUI 验证
- 协议 v1 只加可选字段，老插件不受影响；中继丢弃未知字段 → 部署先升中继再发插件
- invite/joined/synced 只含协调元数据，绝不携带标题/任务/记录/路径
- 未经显式点头不自动开始；中断前必须明示代价；集合启动不依赖中继可达（承诺是本地状态）
- `startAtMs` 统一是中继钟 epoch ms；`focusMs` 支持非整分钟（seconds mode 30 秒、时钟编辑器 25:30 合法）
- 同步会话记录 = 纯空记录：`startFocus({ title: '', anchor: null })`（spec §5.7）
- 涉时区断言须 `TZ=UTC npm test` 复跑；发版三处版本号同步（manifest.json / package.json / versions.json），裸版本号 tag
- 集合时刻无通知/铃声（用户留给后续通知统一优化，本期禁止顺手加声音）

## Review Focus

1. **接收方时钟严重偏移（快/慢数小时）**：offset 超 24h 钳制丢弃、倒计时退回本地钟，不得产出 NaN/负数倒计时 → Task 1 测试钉死
2. **线上恶意/畸形 invite**（focusMs 负数、id 超长、cancelled 非布尔）：中继与客户端都只丢 invite 字段、不沉没整条消息/整个房间响应 → Task 2、3 测试钉死
3. **发起人取消后立刻再发起**：旧加入者被释放、新邀请正常展示，cancelled 捎带标记不得压住新 invite → Task 4、5 测试钉死
4. **同一人两台设备都点加入**：只有点击设备启动，另一台显示「已加入（另一设备）」，人数按 personId 去重 → Task 5 测试＋Task 13 GUI 钉死
5. **让位发生在快完成的专注上**（剩 30 秒）：到点才中断、落果记录时长正确，绝不提前掐 → Task 5 yieldAction＋Task 13 GUI 钉死

---

### Task 1: clockOffset 钟差纯模块

**Files:**
- Create: `src/presence/clockOffset.ts`
- Test: `tests/clockOffset.test.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - `OFFSET_CLAMP_MS = 86_400_000`
  - `estimateOffset(localArrivalMs: number, relayNow: number): number | null`（offset = local − relay，本地快为正；|offset| > OFFSET_CLAMP_MS 返回 null）
  - `toLocalStart(startAtMs: number, offset: number | null): number`（= startAtMs + offset；offset null → 原样返回 startAtMs）
  - `toRelayNow(localMs: number, offset: number | null): number`（relay = local − offset；null → 原样返回）

- [ ] **Step 1: 写失败测试**

```ts
// tests/clockOffset.test.ts
import { describe, expect, it } from 'vitest'
import { OFFSET_CLAMP_MS, estimateOffset, toLocalStart, toRelayNow } from '../src/presence/clockOffset'

describe('estimateOffset', () => {
  it('local ahead of relay → positive offset', () => {
    expect(estimateOffset(10_500, 10_000)).toBe(500)
  })
  it('local behind relay → negative offset', () => {
    expect(estimateOffset(9_500, 10_000)).toBe(-500)
  })
  it('rejects skew beyond 24h clamp (Review Focus 1)', () => {
    expect(estimateOffset(OFFSET_CLAMP_MS + 1, 0)).toBeNull()
    expect(estimateOffset(-1, OFFSET_CLAMP_MS + 1)).toBeNull()
  })
})
describe('toLocalStart / toRelayNow', () => {
  it('converts relay-clock start to local by adding offset', () => {
    expect(toLocalStart(100_000, 3_000)).toBe(103_000)
    expect(toRelayNow(103_000, 3_000)).toBe(100_000)
  })
  it('null offset falls back to the raw value (no NaN, no shift)', () => {
    expect(toLocalStart(100_000, null)).toBe(100_000)
    expect(toRelayNow(100_000, null)).toBe(100_000)
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/clockOffset.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现四个导出**

签名见 Interfaces； bodies 由测试唯一确定（一行算术＋钳制判断）。文件头注释注明 spec §6.5：startAtMs 是中继钟，双端都用同一公式

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/clockOffset.test.ts`
Expected: PASS（6 用例）

- [ ] **Step 5: Commit**

```bash
git add src/presence/clockOffset.ts tests/clockOffset.test.ts
git commit -m "feat(presence): clock-offset estimation with 24h clamp (sync-focus §6.5)"
```

---

### Task 2: 协议线上字段（InviteWire / OutboundSync / sanitize / build / parse）

**Files:**
- Modify: `src/presence/protocol.ts`（PresencePayload 约 19-26 行、buildPresenceMessage 约 128-196 行、parseRoomState 约 250-311 行、常量区约 84-95 行）
- Test: `tests/syncProtocol.test.ts`（新）

**Interfaces:**
- Consumes: 无（InviteWire 定义在本文件，invite.ts 反向引用它，避免环）
- Produces:
  - `interface InviteWire { id: string; startAtMs: number; focusMs: number; cancelled?: boolean }`
  - `interface OutboundSync { invite?: InviteWire; joined?: string; synced?: string }`
  - `INVITE_ID_MAX = 128`、`FOCUS_MS_MAX = 86_400_000`
  - `sanitizeInvite(raw: unknown): InviteWire | null`
  - `PresencePayload` 增 `invite?: InviteWire; joined?: string; synced?: string`
  - `buildPresenceMessage` input 增 `sync?: OutboundSync`，三字段非空时拷到 msg 顶层（公开，不进 private）
  - `parseRoomState` 对每个 member.presence 透传三字段：invite 走 sanitizeInvite（坏则丢字段不沉没房间），joined/synced 要求 string 且长度 1..INVITE_ID_MAX

- [ ] **Step 1: 写失败测试**

```ts
// tests/syncProtocol.test.ts — 关键断言
// sanitizeInvite:
expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 1_500_000 })).toEqual({ id: 'p1-123', startAtMs: 1000, focusMs: 1_500_000 })
expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 30_000 })).not.toBeNull() // seconds mode 30s 合法
expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 1_530_000 })).not.toBeNull() // 25:30 非整分钟
expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: -5 })).toBeNull()
expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: FOCUS_MS_MAX + 1 })).toBeNull()
expect(sanitizeInvite({ id: 'x'.repeat(129), startAtMs: 1000, focusMs: 1000 })).toBeNull()
expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 1000, cancelled: 'yes' })).toBeNull()
expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 1000, cancelled: true })).toEqual({ id: 'p1-123', startAtMs: 1000, focusMs: 1000, cancelled: true })
// buildPresenceMessage: sync 三字段出现在 msg 顶层、private 不受影响；sync 缺省时 msg 无三字段（老形状字节不变）
// parseRoomState: 带 invite/joined/synced 的房间正常解析；invite 畸形时该 member 的 invite 缺席但房间整体非 null（Review Focus 2）
```

用 tests/client.test.ts 里现有的最小 presence/room JSON 构造模式搭夹具

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/syncProtocol.test.ts`
Expected: FAIL（sanitizeInvite 未定义）

- [ ] **Step 3: 实现协议扩展**

sanitizeInvite 镜像 sanitizeSettledRecord 的严格风格（isObj/isNum 已有）；focusMs 要求 > 0 且 ≤ FOCUS_MS_MAX 的有限数（**不取整**）；startAtMs ≥ 0 有限数；cancelled 仅接受 boolean true（false 视同缺省省略）。buildPresenceMessage 在 msg 构造后追加：`if (input.sync?.invite) msg.invite = input.sync.invite` 等三行。parseRoomState 在 member.presence 组装后追加同款透传。头注释「keep in sync with relay-core.mjs」补三字段说明

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run tests/syncProtocol.test.ts && npx vitest run`
Expected: 新套件 PASS，既有套件零回归（老形状字节不变是硬断言）

- [ ] **Step 5: Commit**

```bash
git add src/presence/protocol.ts tests/syncProtocol.test.ts
git commit -m "feat(presence): wire fields invite/joined/synced with strict sanitize (sync-focus §7)"
```

---

### Task 3: 中继三处（validate / upsert / render 透传）

**Files:**
- Modify: `relay/relay-core.mjs`（常量区约 13-24 行、validatePresenceMessage 约 93-153 行、upsertSlot 约 160-182 行；renderRoom 的 `{...slot.presence}` 浅拷贝自动携带新字段，无需改）
- Test: `tests/relayCore.test.ts`（增）、`tests/relayIntegration.test.ts`（常量交叉校验增）

**Interfaces:**
- Consumes: Task 2 的 INVITE_ID_MAX/FOCUS_MS_MAX 数值（128 / 86_400_000，两端字面量同步）
- Produces: 中继存储/转发的 presence 含 invite/joined/synced；`sanitizeInvite(raw)`（relay 侧镜像函数，不导出亦可）

- [ ] **Step 1: 写失败测试**

```ts
// tests/relayCore.test.ts 增 — 关键断言
// validatePresenceMessage: 合法 invite（含 focusMs: 30000 与 1530000）通过并保留；
// focusMs 负/超 24h/id 超 128/cancelled 非布尔 → invite 字段被丢、消息整体 ok:true（Review Focus 2）
// joined/synced: 合法字符串保留；非字符串或超 128 → 丢字段不沉没
// upsertSlot → renderRoom: 三字段原样到达 GET 响应（公开字段，?me= 缺省也可见）
// tests/relayIntegration.test.ts: INVITE_ID_MAX/FOCUS_MS_MAX 与 src/presence/protocol.ts 导出值相等
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/relayCore.test.ts tests/relayIntegration.test.ts`
Expected: FAIL（invite 被现有校验丢弃）

- [ ] **Step 3: 实现 relay 侧校验与存储**

常量 `const INVITE_ID_MAX = 128`、`const FOCUS_MS_MAX = 86400000`；sanitizeInvite 镜像 Task 2 规则（isPlainObject/isNonNegativeNumber 已有，focusMs 额外要求 > 0）；validatePresenceMessage 在 today 校验后追加 invite/joined/synced 处理（坏字段静默丢，与 private 条目同款宽容）；upsertSlot 的 presence 对象追加三字段（存在才写）。头注释同步说明补三字段

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run tests/relayCore.test.ts tests/relayIntegration.test.ts && npx vitest run`
Expected: PASS，零回归

- [ ] **Step 5: Commit**

```bash
git add relay/relay-core.mjs tests/relayCore.test.ts tests/relayIntegration.test.ts
git commit -m "feat(relay): validate and forward invite/joined/synced public fields (sync-focus §7)"
```

---

### Task 4: InviteHost 发起人状态机

**Files:**
- Create: `src/presence/invite.ts`（本任务只写 Host 部分，Guest 在 Task 5 追加）
- Test: `tests/inviteHost.test.ts`

**Interfaces:**
- Consumes: `InviteWire`/`OutboundSync`（Task 2）、`toRelayNow`（Task 1）、`SlotEntry`/`slotAgeMs`/`staleThresholdMs`（peerStore；后两个若未导出则补 export，纯函数无行为变化）
- Produces:
  - `INVITE_GRACE_MS = 60_000`、`CANCEL_CARRY_MS = 60_000`、`LEAD_PRESETS_MS: readonly number[] = [30_000, 60_000, 300_000, 600_000]`
  - `class InviteHost`，构造 `constructor(myPersonId: string)`：
    - `create(opts: { leadMs: number; focusMs: number; nowLocalMs: number; offset: number | null }): InviteWire` —— id = `${myPersonId}-${nowLocalMs}`；startAtMs = toRelayNow(nowLocalMs, offset) + leadMs；顶替旧邀请（含未过期取消标记）
    - `cancel(nowLocalMs: number, offset: number | null): void` —— 活跃邀请标 cancelled，捎带到 toRelayNow(now) + CANCEL_CARRY_MS
    - `outbound(nowLocalMs: number, offset: number | null): InviteWire | undefined` —— 活跃且未过期（toRelayNow(now) ≤ startAtMs + INVITE_GRACE_MS）返回邀请；cancelled 标记在捎带窗口内返回、窗口外 undefined；无邀请 undefined
    - `activeInvite(): InviteWire | null`
    - `joinedCount(slots: readonly SlotEntry[], nowLocalMs: number, pollIntervalMs: number): number` —— joined === 活跃 id 的非 stale 槽位按 personId 去重、排除自己

- [ ] **Step 1: 写失败测试**

```ts
// tests/inviteHost.test.ts — 关键断言（假时钟：直接传 nowLocalMs）
// create: offset=3000、now=100000、lead=300000 → startAtMs = 97000 + 300000 = 397000（中继钟）
// create 顶替：旧 invite id 不再出现在 outbound
// 过期：now 越过 startAtMs + 60000（换算后）→ outbound undefined
// cancel: outbound 返回 cancelled:true；60s 窗口内持续返回；窗口外 undefined（Review Focus 3 前半）
// cancel 后立刻 create：新 invite 正常 outbound，cancelled 标记被顶掉（Review Focus 3）
// joinedCount: 两槽位同一 personId 只计 1；自己的槽位不计；joined 指向旧 id 不计；stale 槽位不计
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/inviteHost.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 InviteHost**

内部状态：`active: InviteWire | null` + `cancelCarryUntilRelayMs: number | null`。过期/捎带判断全用 toRelayNow 换算后的中继钟，与接收方同一时间基准。joinedCount 复用 peerStore 的 slotAgeMs/staleThresholdMs（relay 钟年龄，不需要 offset）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/inviteHost.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/presence/invite.ts tests/inviteHost.test.ts
git commit -m "feat(presence): InviteHost lifecycle — create/cancel/expiry/joiner count (sync-focus §6.9)"
```

---

### Task 5: InviteGuest 接收方状态机 + yieldAction

**Files:**
- Modify: `src/presence/invite.ts`（追加 Guest 与 yieldAction）
- Test: `tests/inviteGuest.test.ts`

**Interfaces:**
- Consumes: Task 1/2/4 全部导出；peerStore 的 SlotEntry/slotAgeMs/staleThresholdMs
- Produces:
  - `type InviteReleaseReason = 'inviter-left' | 'cancelled' | 'replaced' | 'expired'`
  - `interface GuestState { phase: 'none' | 'offered' | 'joined' | 'synced'; invite: InviteWire | null; inviterPersonId: string | null; inviterName: string; releaseReason: InviteReleaseReason | null }`
  - `class InviteGuest`：
    - `onRoom(slots: readonly SlotEntry[], myPersonId: string, nowLocalMs: number, opts: { pollIntervalMs: number; offset: number | null; receiveInvites: boolean }): void`
    - `join(nowLocalMs: number, offset: number | null): boolean`（无 offer 或本地集合时刻已过 → false）
    - `leave(): void`、`ignore(): void`（抑制当前 offer 的 id，直到其过期/被顶替）
    - `markSynced(): void`（joined → synced）、`endSynced(): void`（synced → none，清 invite）
    - `outbound(): OutboundSync`（joined  phase → { joined: id }；synced → { synced: id }；其余 {}）
    - `localStartMs(offset: number | null): number | null`（joined/synced 时 = toLocalStart(invite.startAtMs, offset)）
    - `get state(): GuestState`
  - `yieldAction(phase: Phase): 'abandon' | 'skip-break' | 'start'`（focus → abandon；shortBreak/longBreak → skip-break；idle → start）

onRoom 行为细则（测试逐条钉死）：
1. 释放只认新鲜快照正面证据（spec §6.9）：joined/synced 时，发起人无新鲜槽位（缺席或 slotAgeMs > staleThresholdMs）→ release('inviter-left')；槽位在但 invite 缺席 → release('inviter-left')；invite.id 变了 → release('replaced')；cancelled:true → release('cancelled')。释放清 invite/joined/synced，置 releaseReason；**引擎不受影响**（胶水层职责）
2. synced 期间被释放：endSynced 同款清理，本地已开始的专注继续跑完
3. offered 选择：他人新鲜槽位中合法（sanitize 过）、未取消、未过期（toRelayNow(now) ≤ startAtMs + INVITE_GRACE_MS）的 invite，取 seenAt 最大者；joined/synced 期间忽略一切新 offer（承诺优先）；ignore 过的 id 不再展示
4. receiveInvites=false：不产生 offer，但已 joined 的承诺照常维护（开关只门控接收新邀请）
5. offer 过期（越过 startAtMs + grace）→ 回 none；join 时本地集合时刻已过 → false 且回 none

- [ ] **Step 1: 写失败测试**

```ts
// tests/inviteGuest.test.ts — 关键断言
// offer: 他人槽位带 invite → state.phase='offered'，inviterName 取槽位 name
// join → outbound {joined:id}；localStartMs = startAtMs + offset
// 释放证据四连（Review Focus 3/4 相关）：槽位消失/invite 消失 → inviter-left；id 变 → replaced；cancelled → cancelled
// 自己断网模拟：不调 onRoom，state 保持 joined（胶水层只在新鲜 GET 时调 onRoom，此用例钉住「无证据不释放」）
// joined 期间收到 B 的新 invite → 仍 joined A（承诺优先）
// 两台设备同 personId 都 joined：joinedCount（Task 4）去重为 1；Guest 侧「另一设备已加入」由 row model 读 slots 判定（Task 6）
// yieldAction: focus→abandon、shortBreak/longBreak→skip-break、idle→start（Review Focus 5 的决策层）
// seconds mode: invite.focusMs=30000 全程不取整
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/inviteGuest.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 InviteGuest 与 yieldAction**

内部状态即 GuestState 字段＋`ignoredId: string | null`。onRoom 先做释放检测（joined/synced 时），再做 offer 选择（none 时）。所有时刻比较走 toRelayNow，与 Host 同基准

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run tests/inviteGuest.test.ts && npx vitest run`
Expected: PASS，零回归

- [ ] **Step 5: Commit**

```bash
git add src/presence/invite.ts tests/inviteGuest.test.ts
git commit -m "feat(presence): InviteGuest — offer/join/release evidence rules, yieldAction (sync-focus §6.9-6.10)"
```

---

### Task 6: buildInviteRowModel 小字行纯模型

**Files:**
- Modify: `src/presence/invite.ts`（追加）
- Test: `tests/inviteRowModel.test.ts`

**Interfaces:**
- Consumes: Task 4/5 的 InviteHost/InviteGuest/GuestState
- Produces:
  - `interface InviteRowModel { kind: 'offer' | 'joined' | 'host' | 'synced' | 'released'; inviteId: string; inviterName: string; remainingMs: number; focusMs: number; joinerCount: number; participantCount: number; canJoin: boolean; costWarningMs: number | null; releaseReason: InviteReleaseReason | null; joinedOnOtherDevice: boolean }`
  - `buildInviteRowModel(input: { host: InviteHost | null; guest: InviteGuest; slots: readonly SlotEntry[]; myPersonId: string; enginePhase: Phase; engineRemainingMs: number; nowLocalMs: number; offset: number | null; pollIntervalMs: number; featureEnabled: boolean }): InviteRowModel | null`

行为细则：
1. featureEnabled=false → null（零 UI 痕迹）
2. host.activeInvite() 非空且未过期 → kind 'host'，joinerCount = host.joinedCount(...)，remainingMs = max(0, toLocalStart(startAtMs, offset) − nowLocalMs)
3. guest joined → kind 'joined'；若同 personId 的**其他设备**槽位带 joined === 同 id 且本设备未点击加入（guest.state.phase === 'none' 且 slots 里有自己 personId 的 joined）→ kind 'joined' + joinedOnOtherDevice=true（canJoin=false，不启动定时器——胶水层据此不 schedule）
4. guest synced → kind 'synced'，participantCount = synced === 同 id 的新鲜槽位按 personId 去重（含自己）
5. guest offered → kind 'offer'，canJoin = 本地集合时刻在未来；costWarningMs = enginePhase 非 idle 时的 engineRemainingMs（idle → null）
6. releaseReason 非空 → kind 'released'（优先于 offer 展示，胶水层 10s 后清除）
7. 都没有 → null

- [ ] **Step 1: 写失败测试**

覆盖上述 7 条＋「另一设备已加入」画面（Review Focus 4）：slots 含自己 personId 的另一槽位带 joined，guest 本地 none → model.kind='joined'、joinedOnOtherDevice=true、canJoin=false

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/inviteRowModel.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现 buildInviteRowModel**

纯读取＋组装，无副作用；remainingMs 一律 clamp ≥ 0

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/inviteRowModel.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/presence/invite.ts tests/inviteRowModel.test.ts
git commit -m "feat(presence): invite row display model — five kinds, cost warning, other-device join (sync-focus §5.4)"
```

---

### Task 7: peerStore 透传三字段

**Files:**
- Modify: `src/presence/peerStore.ts`（SlotEntry 约 12-33 行、PersonView 约 35-51 行、upsertSlots 约 62-81 行、mergeByPerson 展示槽位组装处）
- Test: `tests/peerStore.test.ts`（增）

**Interfaces:**
- Consumes: Task 2 的 InviteWire；protocol parseRoomState 已透传的 member.presence 三字段
- Produces: `SlotEntry` 与 `PersonView` 各增 `invite?: InviteWire; joined?: string; synced?: string`；upsertSlots 从 m.presence 拷贝；mergeByPerson 从展示槽位透传

- [ ] **Step 1: 写失败测试**

```ts
// tests/peerStore.test.ts 增：room 响应带 invite/joined/synced → upsertSlots 后槽位含三字段；
// mergeByPerson 后 PersonView 携带展示槽位的三字段；无三字段的旧响应 → 三字段缺席（undefined，不是 null）
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/peerStore.test.ts`
Expected: FAIL（新断言）

- [ ] **Step 3: 实现透传**

upsertSlots 追加 `invite: m.presence.invite, joined: m.presence.joined, synced: m.presence.synced`；mergeByPerson 的 PersonView 组装处同款三行

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run tests/peerStore.test.ts && npx vitest run`
Expected: PASS，零回归

- [ ] **Step 5: Commit**

```bash
git add src/presence/peerStore.ts tests/peerStore.test.ts
git commit -m "feat(presence): slot/person views carry invite/joined/synced (sync-focus §8.5)"
```

---

### Task 8: PresenceClient 捎带 OutboundSync

**Files:**
- Modify: `src/presence/client.ts`（PresenceClientDeps 约 48-60 行、runTick 的 buildPresenceMessage 调用约 170-181 行）
- Test: `tests/client.test.ts`（增）

**Interfaces:**
- Consumes: Task 2 的 OutboundSync/buildPresenceMessage sync 入参
- Produces: `PresenceClientDeps` 增 `getSync(): OutboundSync`；runTick 传 `sync: this.deps.getSync()`

- [ ] **Step 1: 写失败测试**

```ts
// tests/client.test.ts 增：fake deps.getSync 返回 {invite, joined} → POST body 顶层含三字段；
// getSync 返回 {} → POST body 无三字段（老形状）；getSync 每 tick 现读（改返回值后下一 tick 生效）
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/client.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

Deps 加一行签名；runTick 的 buildPresenceMessage input 加 `sync: this.deps.getSync()`。既有 fake deps 夹具补 `getSync: () => ({})`

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run tests/client.test.ts && npx vitest run`
Expected: PASS，零回归

- [ ] **Step 5: Commit**

```bash
git add src/presence/client.ts tests/client.test.ts
git commit -m "feat(presence): client rides OutboundSync on every broadcast (sync-focus §8.4)"
```

---

### Task 9: receiveInvites 设置与功能门控

**Files:**
- Modify: `src/settings.ts`（Settings 接口约 76-92 行 Presence 段、DEFAULT_SETTINGS 约 121-131 行、resetToDefaults 约 139-151 行、Presence 设置组渲染约 534 行起）
- Modify: `src/presence/invite.ts`（追加门控纯函数）
- Test: `tests/presenceSettings.test.ts`（增）、`tests/inviteGuest.test.ts`（门控用例增）

**Interfaces:**
- Consumes: 现有 Settings/DEFAULT_SETTINGS/resetToDefaults
- Produces:
  - `Settings.receiveInvites: boolean`，DEFAULT_SETTINGS 为 `true`；resetToDefaults 重置它（行为设置，非身份/配对数据）
  - `syncFeatureEnabled(s: Pick<Settings, 'enablePresence' | 'broadcastMyPresence' | 'watchPeers'>): boolean`（invite.ts 导出，三者全真）
  - 设置页 Presence 组新增 toggle「Receive focus-together invites」，描述注明需广播与查看同伴均开启

- [ ] **Step 1: 写失败测试**

```ts
// syncFeatureEnabled: 三开关全开 true；任一关 false（穷举 8 组合）
// DEFAULT_SETTINGS.receiveInvites === true；resetToDefaults 把 receiveInvites=false 重置回 true
// 设置渲染：tests/presenceSettings.test.ts 现有模式断言新 toggle 存在且写入 receiveInvites
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/presenceSettings.test.ts tests/inviteGuest.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

Settings 字段＋默认值＋reset；toggle 渲染照抄 watchPeers 同款模式（onChange 写值→save→display）；syncFeatureEnabled 一行纯函数。文案禁 pomodoro

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run && npm run build`
Expected: PASS，构建通过

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts src/presence/invite.ts tests/presenceSettings.test.ts tests/inviteGuest.test.ts
git commit -m "feat(settings): receiveInvites toggle + three-switch feature gate (sync-focus §6.13)"
```

---

### Task 10: main.ts 胶水接线（定时启动/让位/广播/命令）

**Files:**
- Modify: `src/main.ts`（presence 状态区约 205-215 行、startPresence 约 547-587 行、onRoom、saveSettings、命令注册区约 429-493 行、TimerView ctx 约 313-327 行、onunload）
- Create: `src/ui/inviteModal.ts`（提前量选择模态，obsidian 胶水，照 EstimateModal 模式）
- Test: 无新单测（obsidian 胶水层，项目约定走构建＋Task 13 GUI）；`npm run build`＋全量回归是本任务验证门

**Interfaces:**
- Consumes: Task 1-9 全部导出
- Produces:
  - `TimerViewCtx` 增（timerView.ts 的 ctx 类型同步）：`getSyncInvite(): InviteRowModel | null`、`syncInviteAction(action: 'join' | 'leave' | 'ignore' | 'cancel'): void`、`openInviteModal(): void`
  - 命令 `invite-room-focus`（name: "Invite room to focus together"），门控不满足时 Notice 提示去设置开启
  - main.ts 私有成员：`inviteHost: InviteHost | null`、`inviteGuest: InviteGuest`、`syncOffset: number | null`、`syncStartTimerId: number | null`、`syncedInviteId: string | null`

接线细则：
1. startPresence 的 deps 增 `getSync: () => ({ ...this.inviteHost?.outbound(Date.now(), this.syncOffset), ...this.inviteGuest.outbound(), ...(this.syncedInviteId ? { synced: this.syncedInviteId } : {}) })`（synced 对发起人与加入者统一由 syncedInviteId 驱动）；onRoom 里先 `this.syncOffset = estimateOffset(Date.now(), room.relayNow) ?? this.syncOffset`（异常样本保留旧值），再 `inviteGuest.onRoom(presenceSlots, personId, Date.now(), { pollIntervalMs, offset: syncOffset, receiveInvites })`，再 refreshUI
2. join 动作：`inviteGuest.join(...)` 成功后 schedule 定时器于 `localStartMs`，并 `presence?.notifyEngineEvent()` 立即广播 joined；guest 释放/leave/cancel 时清定时器
3. 定时器触发（handleSyncStart，发起人与加入者同一路径）：`sound.unlock()` → 按 `yieldAction(engine.getSnapshot().phase)` 执行 abandon()/skipBreak(false)/直接 → `engine.editPendingDuration(invite.focusMs)`（idle 下写 pendingFocusMs）→ `engine.startFocus({ title: '', anchor: null })` → 加入者 `inviteGuest.markSynced()`、两角色都置 `syncedInviteId = id` → notifyEngineEvent。**启动不检查中继连接状态**（反目标 5）
4. 引擎事件订阅：focus-completed/focus-abandoned 且 syncedInviteId 匹配 → `inviteGuest.endSynced()`、清 syncedInviteId、notifyEngineEvent
5. host 动作：openInviteModal → InviteModal 选 LEAD_PRESETS_MS 之一 → `inviteHost.create({ leadMs, focusMs: nextFocusMs(engine.getSnapshot(), settings.focusMinutes)（下次专注时长，非当前阶段——终审 I1 修正）, nowLocalMs: Date.now(), offset: syncOffset })` → **发起人自己也 schedule 定时器于 toLocalStart(startAtMs, syncOffset)**（spec §5.6 发起人同样让位）→ notifyEngineEvent；cancel → host.cancel + 清本地定时器
6. released 提示 10s 后清除（setTimeout → 清 releaseReason → refreshUI）
7. saveSettings 热重启 presence 时：inviteHost/inviteGuest 状态保留（承诺不因设置保存丢失），但 syncFeatureEnabled 变 false 时清定时器、清 host、guest.leave()；onunload 清定时器
8. InviteModal：四个预设按钮（30s / 1min / 5min / 10min），文案 "Focus together in…"，禁 pomodoro

- [ ] **Step 1: 实现 InviteModal**

照 src/ui 现有 EstimateModal 的 Modal 子类模式：构造接收 onPick(leadMs)，onOpen 渲染标题＋四按钮，点击回调后 close

- [ ] **Step 2: 实现 main.ts 接线（上述 8 条）**

timerView.ts 的 TimerViewCtx 类型与 ctx 透传同步增三成员；PanelState 组装在 Task 11 接

- [ ] **Step 3: 构建＋全量回归**

Run: `npm run build && npx vitest run`
Expected: 构建零错误，既有套件零回归

- [ ] **Step 4: Commit**

```bash
git add src/main.ts src/ui/inviteModal.ts src/ui/timerView.ts
git commit -m "feat(presence): sync-focus glue — scheduled yield-start, host/guest wiring, invite command (sync-focus §6.10)"
```

---

### Task 11: 面板小字行组件

**Files:**
- Create: `src/ui/panel/inviteRow.ts`
- Modify: `src/ui/panel/types.ts`（PanelState 约 53-79 行增 slice）、`src/ui/timerView.ts`（组件注册：mount 在 clock 与 peers 之间、PanelState 组装增 syncInvite、dispatcher 注册）、`styles.css`
- Test: `tests/panelInviteRowDom.test.ts`（新，照 tests/panelPeersDom.test.ts 的 DOM stub 模式）

**Interfaces:**
- Consumes: Task 6 的 InviteRowModel、Task 10 的 TimerViewCtx 三成员、PanelComponent/PanelCtx/PanelState 现有契约
- Produces:
  - `PanelState.syncInvite: InviteRowModel | null`
  - `class InviteRowComponent implements PanelComponent`：mount 建一行容器；onStructure 在 kind/inviteId/canJoin/joinedOnOtherDevice 变化时重建；onSecond 只刷倒计时文本（MM:SS，clamp ≥ 0）；dispose 清空
  - CSS 类：`.at-invite-row`（一行小字，圆环下方）、`.at-invite-row-actions`、按钮复用现有面板按钮类

渲染细则（对应 spec §5.4 四态＋released）：
1. offer：`{inviterName} invites you to focus together · {MM:SS}` ＋ [Join] [Ignore]；canJoin=false 时 Join 禁用；costWarningMs 非空时附 `Your current session ({N}m left) will be interrupted at start (logged as fallen)`
2. joined：`⏳ Focus together with {inviterName} · {MM:SS}` ＋ [Leave]；joinedOnOtherDevice=true 时文案 `Joined on another device`、无按钮、本设备不启动
3. host：`Focus together · {MM:SS} · {joinerCount} joined` ＋ [Cancel]
4. synced：`Focusing together with {inviterName} · {participantCount}`（无倒计时）
5. released：按 releaseReason 一行提示（inviter-left: "Inviter left — invite cancelled" 等），无按钮
6. 按钮 onClick → ctx.syncInviteAction / openInviteModal；组件不读引擎私有状态，一切经 PanelState

- [ ] **Step 1: 写失败 DOM 测试**

```ts
// tests/panelInviteRowDom.test.ts — 关键断言
// 五态各建一次 DOM：文本含 inviterName/MM:SS/人数；offer 忙时含代价警告文案
// onSecond 只改倒计时文本节点（结构节点引用不变）；kind 变化触发重建
// canJoin=false → Join 按钮 disabled；joinedOnOtherDevice → 无 Leave 按钮
// syncInvite=null → 容器为空（零 UI 痕迹）
// 点击 Join/Leave/Ignore/Cancel → ctx.syncInviteAction 收到对应 action
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/panelInviteRowDom.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现组件＋接线＋样式**

timerView：实例化 InviteRowComponent，mount host 插在 clock 容器之后、peers 容器之前；PanelState 组装增 `syncInvite: this.ctx.getSyncInvite()`；dispatcher.register。styles.css 加 .at-invite-row（小字号、单行、溢出省略，窄面板折行策略留给实现）

- [ ] **Step 4: 跑测试确认通过＋全量回归＋构建**

Run: `npx vitest run && npm run build`
Expected: PASS，零回归

- [ ] **Step 5: Commit**

```bash
git add src/ui/panel/inviteRow.ts src/ui/panel/types.ts src/ui/timerView.ts styles.css tests/panelInviteRowDom.test.ts
git commit -m "feat(panel): invite row component — five states under the ring (sync-focus §5.4)"
```

---

### Task 12: peers 区发起按钮

**Files:**
- Modify: `src/ui/panel/peers.ts`（区头部）、`styles.css`
- Test: `tests/panelPeersDom.test.ts`（增）

**Interfaces:**
- Consumes: Task 10 的 ctx.openInviteModal、Task 9 的 syncFeatureEnabled、PanelState.settings
- Produces: peers 区头部按钮「🍎 Focus together」；syncFeatureEnabled(settings)=false 时禁用＋tooltip "Enable presence, broadcasting and watching to use this"；onClick → ctx.openInviteModal()

- [ ] **Step 1: 写失败测试**

```ts
// tests/panelPeersDom.test.ts 增：presence 状态非 null 时头部含按钮；
// 三开关任一关 → disabled；点击 → openInviteModal 调用一次
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/panelPeersDom.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现按钮＋样式**

照 peers.ts 现有头部 DOM 模式追加；禁用态用现有 disabled 按钮类

- [ ] **Step 4: 跑测试确认通过＋全量回归＋构建**

Run: `npx vitest run && npm run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ui/panel/peers.ts styles.css tests/panelPeersDom.test.ts
git commit -m "feat(panel): focus-together entry button in peers header (sync-focus §6.3)"
```

---

### Task 13: 双 vault GUI 活体验证

**Files:**
- 无代码改动；验证脚本临时放 /tmp/at-gui/（现有 cdp.mjs 工具链）
- 前置：dev-vault 插件符号链接临时重指本工作树（memory：验证后必须还原）；中继用本工作树 relay/ 起本地实例

**验证清单（seconds mode 短会话）：**
1. 发起 → 另一 vault 小字行出现 offer（传播 ≤ 一个轮询周期）
2. 接收方忙（专注剩 ~30s）加入 → 代价警告可见 → 到点让位：落果记录时长正确、同步专注立即开始、双方圆环结束时刻差 < 2s（Review Focus 5）
3. 接收方闲加入 → 到点直接开始；focusMs 采纳（30s 非整分钟合法）
4. 倒计时期间接收方手动开新专注 → 承诺不失效，到点照样让位（spec §5.3）
5. 发起人看到人数；接收方 Leave → 人数减；发起人 Cancel → 接收方 released 提示；**发起人自己到点也让位开始**（spec §5.6）
6. 发起人重启 Obsidian → 接收方下次 GET 后 released（inviter-left）
7. 同一人第二设备加入 → 只显示「Joined on another device」、不重复启动（Review Focus 4）
8. 接收方断网（关中继）→ 承诺保留、到点本地启动（反目标 5）
9. 纯空记录断言：同步专注的 🍎 行无 title、无 anchor
10. 老插件兼容：未升级端收发正常、新字段被老中继剥掉不报错（部署顺序验证）

- [ ] **Step 1: 起本地中继＋双 vault，按清单逐项跑**

Run: `node relay/apple-presence-relay.mjs`（端口按 relay/README）；CDP 脚本驱动两个 Obsidian 实例
Expected: 10 项全过；任何一项失败回到对应 Task 修复后重跑

- [ ] **Step 2: 还原环境**

dev-vault 符号链接指回主仓根；请用户以普通方式重启 Obsidian 关闭调试端口（项目约定，必须用户操作）

- [ ] **Step 3: Commit（如有修复）**

```bash
git add -A && git commit -m "fix(presence): sync-focus GUI verification fixes"
```

---

### Task 14: 发版准备（1.14.0）

**Files:**
- Modify: `manifest.json`、`package.json`、`versions.json`（补 `"1.14.0": "<minAppVersion>"`）、`README.md`（Presence 节增同步专注小节，链接一律绝对 URL）、`relay/README.md`（新字段与「先升中继」部署顺序说明）

**Interfaces:**
- Consumes: Task 1-13 全部完成
- Produces: 可合并 main 的完整分支；Release 由 CI 产出（本计划不 push、不打 tag，除非用户明确允许）

- [ ] **Step 1: 三处版本号同步＋文档**

versions.json 新行守门测试 tests/versionMeta.test.ts 会校验；README 文案禁 pomodoro（市场检索关键词例外处不动）。**生产中继升级是用户操作**（always-on 机器上按 relay/install.sh 更新）：插件发版/推送前必须提醒用户先升中继，否则新字段被老中继静默剥掉

- [ ] **Step 2: 全量验证**

Run: `npm test && npm run build && TZ=UTC npm test`
Expected: 全绿（TZ=UTC 复跑是 CI 门禁，本地先过）

- [ ] **Step 3: Commit**

```bash
git add manifest.json package.json versions.json README.md relay/README.md
git commit -m "chore(release): 1.14.0 — synchronized focus"
```

- [ ] **Step 4: 合并入 main（用户级约定）**

主仓 `git pull origin main` → `git merge worktree-sync-focus` → 冲突当场解决 → 合并后复跑 Step 2 → ExitWorktree(remove)。**不 push**