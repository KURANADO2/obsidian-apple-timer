/**
 * SyncFocusController behavior tests (spec 2026-12-19 §7 inventory A–H).
 * Pure: real TimerEngine/InviteHost/InviteGuest + manual fake clock; the
 * controller has zero obsidian imports. This file uses the repo-standard
 * vitest obsidian alias only via DEFAULT_SETTINGS (see ledger pre-flight ruling).
 * Tests are grouped by inventory ID; pinned out-of-scope defects carry a
 * registry pointer so a future fix session knows to update them.
 */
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

describe('host 发起（A1-A3）', () => {
	test('A1 focusMs 取 nextFocusMs：pendingFocusMs 优先于 settings.focusMinutes', () => {
		const { ctrl, engine } = makeController()
		engine.editPendingDuration(30 * 60_000)
		ctrl.hostInvite(60_000)
		expect(ctrl.outbound().invite?.focusMs).toBe(30 * 60_000)
	})
	test('A1 休息中发起也取 focusMinutes，绝不用当前休息时长（nextFocusMs 相位无关）', () => {
		const { ctrl, engine, clock } = makeController()
		engine.startFocus({}); clock.advance(25 * 60_000); engine.tick() // focus 完成 → shortBreak（5min）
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
		engine.startFocus({}); clock.advance(25 * 60_000); engine.tick() // focus 完成 → shortBreak（autoStartBreak false → 等待）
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
		const { ctrl, engine, clock, slots } = makeController()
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
		expect(ctrl.rowModel()?.remainingMs).toBe(125_000)
	})
	test('E2 receiveInvites=false → 无 offer', () => {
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

describe('引擎事件（F1）', () => {
	test('focus-completed 清 synced 标记＋endSynced＋notify', () => {
		const { ctrl, clock, calls } = makeController()
		ctrl.hostInvite(60_000); clock.advance(60_000) // synced
		const n = calls.notify
		ctrl.onEngineEvent({ type: 'focus-completed' } as any)
		expect(ctrl.outbound().synced).toBeUndefined(); expect(calls.notify).toBe(n + 1)
	})
	test('focus-abandoned 同样清 synced 标记＋endSynced＋notify（F1 对称分支）', () => {
		const { ctrl, clock, calls } = makeController()
		ctrl.hostInvite(60_000); clock.advance(60_000) // synced
		const n = calls.notify
		ctrl.onEngineEvent({ type: 'focus-abandoned' } as any)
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