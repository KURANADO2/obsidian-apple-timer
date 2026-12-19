# 同步专注控制器提取（P3 · main.ts 胶水层拆分）设计

日期：2026-12-19
状态：待用户批准
交接简报：/tmp/handoff-refactor-sync-controller-20261219.md
登记簿条目：2026-12-19「main.ts 胶水层拆分」（handed-off(refactor-sync-controller)）

## 1. 意图与背景

main.ts 已 1493 行。纯逻辑早已抽净（TimerEngine、InviteHost/InviteGuest、RecordStore、planCopies/executePlan 都有单测），但「把各部件接起来」的编排层零单测、只靠 GUI 验证覆盖。sync-focus 终审 3 条 minor、join 守卫钟差子情形、released 横幅遮自愈这些缺陷都长在这条接缝上——编排没有电路图（测试），检修只能靠「打开电器看亮不亮」（GUI）。功能冻结期是整理这条接缝的最好时机。

本单把同步专注编排提取为 SyncFocusController：零 obsidian import、注入 clock/engine/settings 即可在 vitest 里驱动 fake 时间单测。纯重构，行为逐条保持。

## 2. 目标 / 非目标 / 反目标

目标：
1. sync-focus 编排的每条分支都有控制器级单测覆盖，GUI 不再是唯一防线
2. main.ts 对应段落搬出后只剩接线与 obsidian 适配（Notice/模态/文案/客户端生命周期）
3. 行为清单（§7）逐条映射到测试，作为「行为保持」的验收依据
4. 既有测试基线（1147+3）零改动通过、只增不减

非目标：
1. 不修三条 open 的 sync 缺陷（join 守卫钟差子情形、released 横幅遮自愈、sync-focus 3 minors）——它们需要 spec 签认/优先级拍板，另单处理；本单把现状「原样钉住」（§8）
2. 不提取 PresenceController（presence 客户端启停、slots/discovered/connection、身份持久化、copyPeerRecords 留守 main）——方案 A 用户已拍板，presence 提取留给将来视情况
3. 不动 invite.ts/client.ts/protocol.ts/peerStore.ts/peerCopy.ts/clockOffset.ts/inviteRow.ts 内部逻辑
4. 版本号不抬、不 push、不打 tag；发版由用户后续决定

反目标（做到即失败）：
1. 任何用户可见行为变化（哪怕「顺手修好」了范围外缺陷）
2. 命令 ID、记录行格式、TimerViewCtx/SettingsHost 接口形状变化
3. 控制器引入 obsidian import 或运行时直读 Date.now/window（clock 注入）
4. lint 回潮（现 0 error/0 warning）

## 3. 约束

硬约束（简报）：
1. 行为保持；范围外缺陷不顺手改；重构中发现新 bug 登记台账不顺手修
2. 品牌：用户可见字符串禁 pomodoro；新内部标识符避开 pomo/pomodoro
3. `.npmrc` legacy-peer-deps 与 vitest.config.ts env.TZ='Asia/Shanghai' 不删
4. 文件边界：只改 src/main.ts、新增控制器文件（src/presence/ 下）、tests/、docs/superpowers/；dev-vault 符号链接只允许临时重指、用完还原

摸底发现的约束：
5. **panelWiring 壳约束**：tests/panelWiring.test.ts 用真插件壳（不调 onload）测 saveSettings 路由。控制器必须在声明期构造＋懒读 deps（闭包运行时才读 this.engine/this.settings），否则该基线断裂。这是构造时机的决定性依据
6. **纯层 Settings 先例**：invite.ts 已 `import type { Settings } from '../settings'`（type-only，运行时擦除）。控制器沿用同一模式，不新造投影类型
7. **订阅顺序**：onload 里 presence.notifyEngineEvent 订阅在前、sync 清除订阅在后；saveSettings 里 stopPresence→startPresence→sync 释放→refreshUI。搬移后顺序逐字保持
8. **onRoom 内部顺序**：upsertSlots→钟差采样→guest.onRoom→释放检测→横幅定时器→discovered→copyPeerRecords→refreshUI。控制器接管中段，main 保留首尾，相对顺序不变

## 4. 方案对比（用户已拍板 A）

- **A. 只提 SyncFocusController（选定）**：三条缺陷所在的编排全部有电路图，diff 集中好审；presence 胶水仍零单测但它薄、纯函数门已测。onRoom 靠「main 先 upsertSlots 再通知控制器」的接缝分账
- B. Sync＋Presence 双控制器：main 缩更多，但接缝面翻倍（身份持久化/clipboard/模态注入），行为清单与测试量近翻倍，终审面大；copyPeerRecords 边际收益低
- C. 单一 PresenceSyncController：onRoom 不分账接缝最少，但约 400 行大类搅两个关注点，推翻登记簿「sync 先行」建议

## 5. 控制器设计

新文件 `src/presence/syncController.ts`，类 `SyncFocusController`。零 obsidian import；不直读 Date.now/window（clock 注入）。

### 5.1 注入依赖（SyncFocusDeps）

```ts
export interface SyncEnginePort {
  getSnapshot(): TimerSnapshot
  abandon(): void
  skipBreak(autoStart: boolean): void
  editPendingDuration(ms: number): void
  startFocus(opts: { title?: string; anchor?: Anchor | null }): void
}

export interface SyncFocusDeps {
  clock: PresenceClock            // 复用 client.ts 的 now/setTimer/clearTimer 形状（type-only import）
  engine: SyncEnginePort          // TimerEngine 结构满足；测试注入真引擎（fake now）
  unlockSound(): void
  getSettings(): Settings         // type-only import，沿用 invite.ts 先例
  getIdentity(): { personId: string; deviceSuffix: string }
  getSlots(): readonly SlotEntry[]
  notifyPresence(): void          // main: () => this.presence?.notifyEngineEvent()
  refreshUI(): void
}
```

设计者 call（用户可否决）：
1. engine 用窄口 SyncEnginePort 而非整个 TimerEngine：明示控制器只许碰这 5 个方法，测试仍可用真引擎
2. clock 复用 PresenceClock 形状：presence 模块一个时钟接缝，不新造
3. settings 直读 Settings（type-only）：syncFeatureEnabled/receiveInvites/pollIntervalSec/focusMinutes 都从它取，不新造投影类型

### 5.2 公开 API（与 main 现方法一一对应）

| 控制器方法 | 取代 main 的 | 说明 |
|---|---|---|
| onRoom(relayNow: number) | onRoom 回调中段 | main upsertSlots 后调；钟差采样＋guest 推进＋释放检测＋横幅定时器 |
| outbound(): OutboundSync | getSync deps 闭包 | host invite WRAPPED＋guest.outbound()＋synced 标记合并 |
| rowModel(): InviteRowModel \| null | getSyncInvite | remainingMs 计算＋buildInviteRowModel 全参数组装 |
| action(a: 'join'\|'leave'\|'ignore'\|'cancel') | syncInviteAction | 四分支逐字搬移 |
| hostRefusal(): 'feature-off'\|'busy'\|null | openInviteModal 的判定段 | Notice 文案与 InviteModal 留 main |
| hostInvite(leadMs: number) | hostInvite | 懒建 InviteHost＋create＋自排定时器 |
| onEngineEvent(event: TimerEvent) | onload 第三个 engine.on | synced 标记清除 |
| onSettingsSaved() | saveSettings 的禁用释放段 | 不自己调 refreshUI/notifyPresence（main 尾部统一调） |
| dispose() | onunload 的 clearSyncTimer＋横幅清理 | 清两个定时器，不通知 |

内部私有：scheduleSyncStart/clearSyncTimer/handleSyncStart 及 7 个状态字段（inviteHost/inviteGuest/syncOffset/syncStartTimerId/syncTimerInviteId/syncedInviteId/syncReleaseTimerId）原样搬入。

### 5.3 构造时机（panelWiring 壳约束）

插件类字段声明期构造，deps 全用懒读闭包：

```ts
private sync = new SyncFocusController({
  clock: { now: () => Date.now(), setTimer: (fn, ms) => window.setTimeout(fn, ms), clearTimer: (id) => window.clearTimeout(id) },
  engine: { getSnapshot: () => this.engine.getSnapshot(), abandon: () => this.engine.abandon(), /* …其余同形… */ },
  unlockSound: () => this.sound.unlock(),
  getSettings: () => this.settings,
  getIdentity: () => ({ personId: this.personId, deviceSuffix: this.deviceSuffix }),
  getSlots: () => this.presenceSlots,
  notifyPresence: () => this.presence?.notifyEngineEvent(),
  refreshUI: () => this.refreshUI(),
})
```

闭包运行时才读 this.*，声明期不触碰未初始化的 engine/sound；panelWiring 壳（设好 p.engine/p.settings 后调真 saveSettings）照常工作。重启即 leave 天然保持：状态全在实例内存，onload 不重建、不持久化。

## 6. main.ts 留守与接线变化

搬出后 main 的 presence/sync 面只剩：
1. startPresence/stopPresence：客户端生命周期与 deps 组装留守；getSync 改 `() => this.sync.outbound()`；onRoom 改：

```ts
onRoom: (room) => {
  this.presenceSlots = upsertSlots(this.presenceSlots, room, Date.now())
  this.sync.onRoom(room.relayNow)
  for (const member of room.members) { /* discovered 原样 */ }
  void this.copyPeerRecords(Date.now())
  this.refreshUI()
}
```

2. onload 第三个 engine.on 改 `(event) => this.sync.onEngineEvent(event)`（订阅位置不动）
3. saveSettings 的 `if (!syncFeatureEnabled(...))` 段改 `this.sync.onSettingsSaved()`（位置不动：stop/startPresence 之后、refreshUI 之前）
4. onunload 改 `this.stopPresence(); this.sync.dispose()`（顺序保持）
5. getSyncInvite/syncInviteAction 改一行委托；openInviteModal 判定改 hostRefusal()，两条 Notice 文案与 InviteModal 原样留守，回调改 `(leadMs) => this.sync.hostInvite(leadMs)`
6. hostInvite/scheduleSyncStart/clearSyncTimer/handleSyncStart 及 7 个状态字段从 main 删除
7. TimerViewCtx 接线形状不变（getSyncInvite/syncInviteAction/openInviteModal 箭头委托）；SettingsHost presence actions（getPresenceMembers/copyPairingString/pastePairingString/testPresenceConnection）完全不动
8. 模块级 glue（obsidianPresenceHttp/randomHex/newRandomId/localStorageStore/TextDisplayModal/PromptTextModal）不动

预计 main.ts 净减约 130–150 行（sync 段约 133 行搬出，换回约 15 行委托）。

## 7. 行为清单（验收依据，逐条映射测试）

每条在 tests/syncController.test.ts 至少一个用例；「钉住」标记的条目是范围外缺陷的现状，测试注释指向登记簿条目，将来修缺陷的会话须同步改这些用例。

### A. 发起（host）
- A1 hostInvite 懒建 InviteHost(personId)；focusMs=nextFocusMs(snapshot, settings.focusMinutes)（pendingFocusMs 优先；绝不用当前休息时长）
- A2 自排集合定时器：先 clearSyncTimer 再排；delay=max(0, toLocalStart(startAtMs, offset)-now)；syncTimerInviteId=invite.id
- A3 hostInvite 调 notifyPresence＋refreshUI（各一次）
- A4 outbound：invite WRAPPED（{invite}）不 spread；与 guest.outbound()、syncedInviteId 标记合并；host 过期/carry 窗外 outbound 无 invite
- A5 hostRefusal：feature off→'feature-off'；guest joined/synced 或 syncedInviteId≠null→'busy'；none/offered 且无 synced→null
- A6 cancel：host.cancel(now, offset)；只清 host 自己的定时器（syncTimerInviteId===hostInvId 才清）；guest 承诺定时器存活；notifyPresence＋refreshUI

### B. 加入（join）
- B1 【钉住①】join 守卫：inviteHost.liveInvite(now, offset)≠null→拒绝，只 refreshUI，不 notifyPresence、不动 guest/timer。钟差漂移子情形不加所有权守卫（登记簿 2026-12-19 join 守卫条目）
- B2 join 成功（offered 且 localStart>now）：guest→joined；排定时器；notifyPresence＋refreshUI；outbound 含 joined
- B3 join 失败（非 offered 或 localStart<=now）：不排定时器、不 notifyPresence；refreshUI 仍调；过期 offer 被 guest 内部清除
- B4 leave 后同 id 不再重弹（ignoredId 机制；控制器级钉住 leave→onRoom 同 offer 不复活）

### C. 离开/忽略
- C1 leave：guest.leave＋endSynced＋syncedInviteId=null；只清自己的定时器；notifyPresence＋refreshUI；运行中 focus 不被打断（引擎相位不变）
- C2 ignore：offered→none；不 notifyPresence；refreshUI
- C3 定时器所有权：syncTimerInviteId≠guest invite id 时 leave 不清定时器

### D. 到点集合（定时器触发 handleSyncStart）
- D1 触发先置空 syncStartTimerId/syncTimerInviteId 再处理
- D2 迟到（relayNow>startAtMs+INVITE_GRACE_MS）：guest.leave＋endSynced＋syncedInviteId=null＋refreshUI；不碰引擎、不 unlockSound、不 notifyPresence（静默失效）
- D3 正常：unlockSound→yieldAction：focus→abandon；shortBreak/longBreak→skipBreak(false)；idle→直接→editPendingDuration(invite.focusMs)→startFocus({title:'', anchor:null})（顺序逐字）
- D4 guest joined 且 id 匹配→markSynced；syncedInviteId=invite.id（host 与 joiner 同路径）
- D5 notifyPresence＋refreshUI
- D6 断网照开：集合不检查中继可达（控制器无 http 依赖即证明）

### E. onRoom 接缝
- E1 钟差采样：estimateOffset(now, relayNow) ?? 保留旧值（>24h 坏样本不覆盖）
- E2 guest.onRoom 参数组装：slots=getSlots()、personId、now、{pollIntervalMs: pollIntervalSec*1000, offset, receiveInvites}；每次新鲜 room 都调
- E3 释放检测（joined/synced→none）：syncTimerInviteId===guestInviteId 才清定时器；guestBefore==='synced' 且 syncedInviteId===guestInviteId 才清标记
- E4 横幅 10s：releaseReason≠null 且无在途定时器→排 10_000ms；触发 clearRelease＋refreshUI；在途不重排
- E5 【钉住②】新鲜 offer 到达不清横幅（released>offer 优先级保持；登记簿 2026-12-19 断网自愈条目）
- E6 自身断网（无 onRoom）→承诺保持、定时器照走（E2 时机＋D6 保证）

### F. 引擎事件
- F1 focus-completed/focus-abandoned 且 syncedInviteId≠null→标记清空＋guest.endSynced＋notifyPresence；其他事件或标记已空→全 no-op（不 notifyPresence）
- F2 订阅顺序（main 接线）：presence 订阅在前、sync 在后——panelWiring/GUI 覆盖，控制器测试钉 F1 语义

### G. 设置与生命周期
- G1 onSettingsSaved：feature 启用→承诺存活（零动作）；禁用→clearSyncTimer＋host=null＋guest.leave＋endSynced＋syncedInviteId=null；不自己调 refreshUI/notifyPresence
- G2 dispose：清集合定时器＋横幅定时器；dispose 后触发队列不再执行回调
- G3 重启即 leave：新实例零承诺（memory-only，无持久化接缝即证明）
- G4 feature off：rowModel 返回 null（buildInviteRowModel 门）＋G1 释放；presence 客户端零包零定时器由 main 留守段保证（GUI 覆盖）

### H. 面板读取
- H1 rowModel 组装：remainingMs=running&&endsAtMs≠null?max(0,endsAtMs-now):remainingMs??0；buildInviteRowModel 全 12 参数逐字（含 mySlotId=buildSlotId(personId,deviceSuffix)、featureEnabled=syncFeatureEnabled(settings)）
- H2 双面板共享同一实例（main 接线；GUI 验证）
- H3 TimerViewCtx/SettingsHost 形状不变（tsc＋既有测试证明）

### I. 既有基线
- I1 panelWiring.test.ts 零改动通过
- I2 inviteHost/inviteGuest/inviteRowModel/client/protocol/peerStore/peerCopy/syncProtocol 测试零改动
- I3 npm test 全绿只增不减；TZ=UTC 复跑；lint 0/0；build 干净

## 8. 范围外缺陷「原样钉住」清单（git diff 可证不修）

1. join 守卫钟差漂移子情形（登记簿 2026-12-19）：B1 钉现谓词 liveInvite，不加 syncTimerInviteId 所有权守卫
2. released 横幅遮自愈 ≤10s（登记簿 2026-12-19）：E5 钉 released>offer，不加「新鲜 offer 清横幅」
3. sync-focus 3 minors（登记簿 2026-12-18）：invite.ts/inviteRow.ts 零改动（小字行时长、另一设备 joined 分支校验、expired 死代码）

重构中发现新 bug：登记台账 [open]，不顺手改行为。

## 9. 测试计划

新文件 tests/syncController.test.ts：
1. 真 TimerEngine（构造注入 fake now）＋真 InviteHost/InviteGuest（控制器内部建）＋手动 fake clock（setTimeout 队列，仿 panelWiring makeFakeWindow 模式，可观测 arm/cancel/flush）
2. fake slots/settings/identity 可变对象；notifyPresence/refreshUI/unlockSound 用 spy 计数
3. 行为清单 A–H 逐条用例；钉住项注释指向登记簿
4. 控制器零 obsidian import，测试同样保持纯（不经 obsidian-stub 也能跑）

既有测试零改动是验收项；若 panelWiring 因构造时机断裂，说明设计违反约束 5，修控制器不修测试。

## 10. GUI 回归（须先征得用户同意开 9222）

前置：`curl --noproxy '*' -sS http://100.84.64.88:8787/apple-presence/v1/room?me=probe` 中继可达（不可达先报告勿硬跑）；dev-vault 符号链接临时重指工作树、验完还原。

场景（参照 2026-12-18 sync-focus GUI 验证记录复跑）：
1. 发起邀请→面板 host 行倒计时→到点同步开始（双设备/双 vault）
2. 加入→joined 行→到点让位开始；离开→运行中 focus 保留、synced 标记清除
3. 取消→carry 窗→guest 承诺定时器存活
4. 断网→released 横幅 10s 生命周期→恢复
5. 主开关切换→零包零定时器→承诺释放
6. 双面板（popout）状态一致
7. console 零错误

验完请用户普通方式重启 Obsidian 关 9222。用户不在场时先完成单测部分，GUI 清单列好等确认，不得跳过宣布完成。

## 11. 验收标准

1. npm test 全绿（基线 1147+3 只增不减）；TZ=UTC npm test 复跑；npm run build 干净
2. npm run lint 0 error/0 warning
3. main.ts sync 编排搬出后只剩接线与适配；控制器零 obsidian import、可独立单测
4. 行为清单逐条有测试映射；三条范围外缺陷未被顺手改动（git diff 可证）
5. GUI 回归活体通过（中继可达前提下）；符号链接还原；9222 关闭
6. 合入本地 main（pull→merge→复跑门禁→ExitWorktree），不 push
7. 销单：登记簿条目改 [done]，注明「顺带清 lint」子项已随 P1 完成、行数 1429 已过期（现 1493）

## 12. 留给实现者

1. fake clock 基建的具体形态（手动队列 vs vi.useFakeTimers）——以能观测 arm/cancel/flush 与 dispose 后不触发为准
2. 测试用例的组织与命名（按行为清单编号分组即可）
3. 搬移过程中的等价微调（如私有方法重命名、rowModel 里 now 一次取值复用——亚毫秒差异不可观察）以行为清单不变为界
4. TDD 顺序：先给现有行为补控制器级测试（红）→搬代码（绿）→main 接线清理；具体任务划分在 plan 阶段定