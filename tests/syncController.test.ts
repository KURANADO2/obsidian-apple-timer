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