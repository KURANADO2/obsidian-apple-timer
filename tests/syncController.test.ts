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