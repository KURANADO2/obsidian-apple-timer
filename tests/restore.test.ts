import { afterEach, describe, expect, test, vi } from 'vitest'
import { alreadyHasRecord, handleRestart, shouldNotifySystem } from '../src/main'
import { DEFAULT_SETTINGS, Settings } from '../src/settings'
import { TimerEngine } from '../src/timer/engine'
import type { RestartResolution, SessionRecord, TimerConfig, TimerEvent, TimerSnapshot } from '../src/types'

function settings(over: Partial<Settings> = {}): Settings {
	return { ...DEFAULT_SETTINGS, ...over }
}

const expiredRecord: SessionRecord = {
	kind: 'focus',
	title: 'Overnight focus',
	startMs: new Date(2026, 11, 1, 10, 0).getTime(),
	endMs: new Date(2026, 11, 1, 10, 25).getTime(),
	durationMinutes: 25,
	status: 'done',
	interruptions: 1,
	taskPath: 'Projects/X.md',
	taskBlockId: 'pomo-abc123',
	author: 'jing',
}

function fakeDeps(userChoice: 'done' | 'abandoned') {
	const written: SessionRecord[] = []
	const shown: SessionRecord[] = []
	return {
		written,
		shown,
		deps: {
			write: async (r: SessionRecord) => {
				written.push(r)
			},
			showModal: async (r: SessionRecord) => {
				shown.push(r)
				return userChoice
			},
		},
	}
}

describe('handleRestart', () => {
	test('prompt-expired-focus + user rules Completed → record written as done', async () => {
		const { written, shown, deps } = fakeDeps('done')
		const resolution: RestartResolution = { action: 'prompt-expired-focus', record: expiredRecord }
		await handleRestart(resolution, deps)
		expect(shown).toEqual([expiredRecord])
		expect(written).toEqual([{ ...expiredRecord, status: 'done' }])
	})

	test('prompt-expired-focus + user rules Abandoned → record written as abandoned', async () => {
		const { written, deps } = fakeDeps('abandoned')
		await handleRestart({ action: 'prompt-expired-focus', record: expiredRecord }, deps)
		expect(written).toEqual([{ ...expiredRecord, status: 'abandoned' }])
	})

	test('expired-focus ruling preserves interruption notes', async () => {
		const { written, deps } = fakeDeps('done')
		const record = {
			...expiredRecord,
			interruptionNotes: [{ text: 'Slack', type: 'external' as const, atMs: expiredRecord.startMs + 60_000 }],
		}
		await handleRestart({ action: 'prompt-expired-focus', record }, deps)
		expect(written).toEqual([{ ...record, status: 'done' }])
	})

	test('silent-idle → no modal, nothing written', async () => {
		const { written, shown, deps } = fakeDeps('done')
		await handleRestart({ action: 'silent-idle' }, deps)
		expect(written).toEqual([])
		expect(shown).toEqual([])
	})

	test('none and restored → nothing happens', async () => {
		const a = fakeDeps('done')
		await handleRestart({ action: 'none' }, a.deps)
		expect(a.written).toEqual([])
		const b = fakeDeps('done')
		await handleRestart({ action: 'restored' }, b.deps)
		expect(b.written).toEqual([])
	})
})

describe('restart backfill dedup (C1 residual: crash between write and snapshot clear)', () => {
	test('record already in the log → ruling still shown, write skipped', async () => {
		const { written, shown, deps } = fakeDeps('done')
		const resolution: RestartResolution = { action: 'prompt-expired-focus', record: expiredRecord }
		await handleRestart(resolution, {
			...deps,
			alreadyRecorded: async () => true,
		})
		expect(shown).toEqual([expiredRecord])
		expect(written).toEqual([])
	})

	test('record not in the log → written as usual', async () => {
		const { written, deps } = fakeDeps('done')
		await handleRestart({ action: 'prompt-expired-focus', record: expiredRecord }, {
			...deps,
			alreadyRecorded: async () => false,
		})
		expect(written).toEqual([{ ...expiredRecord, status: 'done' }])
	})

	test('alreadyHasRecord matches on (startMs, endMs) regardless of status', () => {
		const rows = [{ ...expiredRecord, status: 'abandoned' as const }]
		expect(alreadyHasRecord(rows, expiredRecord)).toBe(true)
		expect(alreadyHasRecord(rows, { ...expiredRecord, endMs: expiredRecord.endMs + 1 })).toBe(false)
		expect(alreadyHasRecord(rows, { ...expiredRecord, startMs: expiredRecord.startMs + 1 })).toBe(false)
		expect(alreadyHasRecord([], expiredRecord)).toBe(false)
	})
})

describe('shouldNotifySystem', () => {
	test('focus-completed follows the systemNotification switch', () => {
		expect(shouldNotifySystem('focus-completed', settings({ systemNotification: true }))).toBe(true)
		expect(shouldNotifySystem('focus-completed', settings({ systemNotification: false }))).toBe(false)
	})

	test('break-completed additionally requires notifyBreakEnd', () => {
		expect(shouldNotifySystem('break-completed', settings({ systemNotification: true, notifyBreakEnd: true }))).toBe(true)
		expect(shouldNotifySystem('break-completed', settings({ systemNotification: true, notifyBreakEnd: false }))).toBe(false)
	})

	test('break-skipped never notifies (a skip is a deliberate user action)', () => {
		expect(shouldNotifySystem('break-skipped', settings({ systemNotification: true }))).toBe(false)
	})

	test('other events never notify', () => {
		expect(shouldNotifySystem('focus-started', settings({ systemNotification: true }))).toBe(false)
		expect(shouldNotifySystem('paused', settings({ systemNotification: true }))).toBe(false)
	})
})

// ---- duration override survival across restart (design 2026-12-14 §5.3) ----
// restore() builds its engine with the real Date.now, so these drive vi fake timers.
const MIN = 60_000
const T0 = 1_700_000_000_000

function cfg(over: Partial<TimerConfig> = {}): TimerConfig {
	return {
		focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15,
		longBreakInterval: 4, autoStartBreak: false, autoStartFocus: false, author: '',
		...over,
	}
}

function baseSnap(over: Partial<TimerSnapshot> = {}): TimerSnapshot {
	return {
		phase: 'idle', running: false, endsAtMs: null, remainingMs: null,
		startedAtMs: null, cycleIndex: 0, cycleFallen: 0, title: '', anchor: null,
		interruptions: 0, ...over,
	}
}

describe('duration override survives restart', () => {
	afterEach(() => { vi.useRealTimers() })

	test('waiting break edited longer survives restart (legacy shape, no sessionTotalMs)', () => {
		vi.useFakeTimers()
		vi.setSystemTime(T0)
		const snap = baseSnap({ phase: 'shortBreak', running: false, remainingMs: 6 * MIN, cycleIndex: 1 })
		const { engine, resolution } = TimerEngine.restore(snap, cfg(), T0)
		expect(resolution.action).toBe('restored')
		expect(engine.plannedTotalMs()).toBe(6 * MIN)
		const events: TimerEvent[] = []
		engine.on((e) => events.push(e))
		engine.start()
		vi.setSystemTime(T0 + 6 * MIN)
		engine.tick()
		const rec = events.find((e) => e.type === 'break-completed')!.record!
		expect(rec.durationMinutes).toBe(6)
	})

	test('running edited break keeps its planned total after restart (Review Focus 4)', () => {
		vi.useFakeTimers()
		vi.setSystemTime(T0)
		const snap = baseSnap({
			phase: 'shortBreak', running: true, endsAtMs: T0 + 4 * MIN,
			remainingMs: null, sessionTotalMs: 6 * MIN, cycleIndex: 1,
		})
		const { engine, resolution } = TimerEngine.restore(snap, cfg(), T0)
		expect(resolution.action).toBe('restored')
		const events: TimerEvent[] = []
		engine.on((e) => events.push(e))
		vi.setSystemTime(T0 + 4 * MIN)
		engine.tick()
		const rec = events.find((e) => e.type === 'break-completed')!.record!
		expect(rec.durationMinutes).toBe(6)
		expect(rec.startMs).toBe(rec.endMs - 6 * MIN)
	})

	test('idle pendingFocusMs override survives restart and is consumed by startFocus', () => {
		vi.useFakeTimers()
		vi.setSystemTime(T0)
		const snap = baseSnap({ phase: 'idle', pendingFocusMs: 30 * MIN })
		const { engine, resolution } = TimerEngine.restore(snap, cfg(), T0)
		expect(resolution.action).toBe('none')
		engine.startFocus({})
		expect(engine.getSnapshot().sessionTotalMs).toBe(30 * MIN)
	})

	test('shortened waiting break is not misjudged as paused after restart', () => {
		vi.useFakeTimers()
		vi.setSystemTime(T0)
		// config short break is 5min; the user shortened this one to 3min before restart
		const snap = baseSnap({ phase: 'shortBreak', running: false, remainingMs: 3 * MIN, sessionTotalMs: 3 * MIN, cycleIndex: 1 })
		const { engine } = TimerEngine.restore(snap, cfg(), T0)
		expect(engine.isDurationEditable()).toBe(true)
		const events: TimerEvent[] = []
		engine.on((e) => events.push(e))
		engine.start()
		expect(events.map((e) => e.type)).toEqual(['break-started'])
	})

	test('legacy snapshots without the new fields keep config-derived behavior', () => {
		vi.useFakeTimers()
		vi.setSystemTime(T0)
		const breakSnap = baseSnap({ phase: 'shortBreak', running: false, remainingMs: 5 * MIN, cycleIndex: 1 })
		const restored = TimerEngine.restore(breakSnap, cfg(), T0).engine
		expect(restored.plannedTotalMs()).toBe(5 * MIN)
		const idle = TimerEngine.restore(baseSnap({ phase: 'idle' }), cfg(), T0).engine
		idle.startFocus({})
		expect(idle.getSnapshot().sessionTotalMs).toBe(25 * MIN)
	})
})
