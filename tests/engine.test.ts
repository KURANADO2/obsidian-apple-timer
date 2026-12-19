import { beforeEach, describe, expect, test } from 'vitest'
import { TimerEngine } from '../src/timer/engine'
import type { Anchor, RestartResolution, SessionRecord, TimerConfig, TimerEvent, TimerSnapshot } from '../src/types'

const MIN = 60_000

let t: number
const now = (): number => t

function config(over: Partial<TimerConfig> = {}): TimerConfig {
	return {
		focusMinutes: 25,
		shortBreakMinutes: 5,
		longBreakMinutes: 15,
		longBreakInterval: 4,
		autoStartBreak: false,
		autoStartFocus: false,
		author: '',
		...over,
	}
}

function engineWith(over: Partial<TimerConfig> = {}): { engine: TimerEngine; events: TimerEvent[] } {
	const engine = new TimerEngine(config(over), now)
	const events: TimerEvent[] = []
	engine.on((e) => events.push(e))
	return { engine, events }
}

const taskAnchor: Anchor = { kind: 'task', path: 'Projects/X.md', blockId: 'pomo-abc123', display: 'write docs' }

function idleSnapshot(): TimerSnapshot {
	return {
		phase: 'idle',
		running: false,
		endsAtMs: null,
		remainingMs: null,
		startedAtMs: null,
		cycleIndex: 0,
		cycleFallen: 0,
		title: '',
		anchor: null,
		interruptions: 0,
	}
}

function types(events: TimerEvent[]): string[] {
	return events.map((e) => e.type)
}

beforeEach(() => {
	t = 1_700_000_000_000
})

describe('behavior 1: startFocus', () => {
	test('from idle sets absolute end time, running, and emits focus-started', () => {
		const { engine, events } = engineWith()
		const start = t
		engine.startFocus({ title: 'Deep work', anchor: taskAnchor })
		expect(engine.getSnapshot()).toEqual({
			phase: 'focus',
			running: true,
			endsAtMs: start + 25 * MIN,
			remainingMs: null,
			startedAtMs: start,
			cycleIndex: 0,
			cycleFallen: 0,
			title: 'Deep work',
			anchor: taskAnchor,
			interruptions: 0,
			sessionTotalMs: 25 * MIN,
		})
		expect(types(events)).toEqual(['focus-started'])
	})

	test('clears interruptions from a previous session', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		engine.registerInterruption()
		engine.registerInterruption()
		engine.abandon()
		engine.startFocus({})
		expect(engine.getSnapshot().interruptions).toBe(0)
	})

	test('while focusing is ignored', () => {
		const { engine, events } = engineWith()
		engine.startFocus({ title: 'A' })
		t += 5 * MIN
		engine.startFocus({ title: 'B' })
		expect(engine.getSnapshot().title).toBe('A')
		expect(engine.getSnapshot().endsAtMs).toBe(t - 5 * MIN + 25 * MIN)
		expect(types(events)).toEqual(['focus-started'])
	})

	test('during break is ignored', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		expect(engine.getSnapshot().phase).toBe('shortBreak')
		engine.startFocus({ title: 'nope' })
		expect(engine.getSnapshot().phase).toBe('shortBreak')
		expect(engine.getSnapshot().title).not.toBe('nope')
		expect(types(events)).toEqual(['focus-started', 'focus-completed'])
	})
})

describe('behavior 2: pause / start', () => {
	test('pause stores remaining time and emits paused', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 5 * MIN
		engine.pause()
		const snap = engine.getSnapshot()
		expect(snap.running).toBe(false)
		expect(snap.remainingMs).toBe(20 * MIN)
		expect(snap.endsAtMs).toBeNull()
		expect(types(events)).toEqual(['focus-started', 'paused'])
	})

	test('start after pause resumes with recalculated end time and emits resumed', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 5 * MIN
		engine.pause()
		t += 7 * MIN // paused time does not count
		engine.start()
		const snap = engine.getSnapshot()
		expect(snap.running).toBe(true)
		expect(snap.endsAtMs).toBe(t + 20 * MIN)
		expect(snap.remainingMs).toBeNull()
		expect(types(events)).toEqual(['focus-started', 'paused', 'resumed'])
	})

	test('pause and resume work during a running break', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		engine.start() // begin the pending break
		t += 2 * MIN
		engine.pause()
		expect(engine.getSnapshot().remainingMs).toBe(3 * MIN)
		t += 10 * MIN
		engine.start()
		expect(engine.getSnapshot().endsAtMs).toBe(t + 3 * MIN)
		expect(engine.getSnapshot().running).toBe(true)
		expect(types(events)).toEqual([
			'focus-started', 'focus-completed', 'break-started', 'paused', 'resumed',
		])
	})

	test('pause when idle or pending is ignored', () => {
		const { engine, events } = engineWith()
		engine.pause() // idle
		engine.startFocus({})
		t += 25 * MIN
		engine.tick() // break pending
		engine.pause() // pending, not running
		expect(engine.getSnapshot().remainingMs).toBe(5 * MIN)
		expect(types(events)).toEqual(['focus-started', 'focus-completed'])
	})

	test('start when idle or already running is ignored', () => {
		const { engine, events } = engineWith()
		engine.start() // idle
		engine.startFocus({})
		engine.start() // already running
		expect(engine.getSnapshot().running).toBe(true)
		expect(types(events)).toEqual(['focus-started'])
	})
})

describe('behavior 3: tick expiry', () => {
	test('focus expiry emits focus-completed with full record and queues short break', () => {
		const { engine, events } = engineWith({ author: 'jing' })
		const start = t
		engine.startFocus({ title: 'Deep work', anchor: taskAnchor })
		engine.registerInterruption()
		engine.registerInterruption()
		t += 25 * MIN
		engine.tick()

		const completed = events.find((e) => e.type === 'focus-completed')
		expect(completed).toBeDefined()
		expect(completed!.record).toEqual({
			kind: 'focus',
			title: 'Deep work',
			startMs: start,
			endMs: start + 25 * MIN,
			durationMinutes: 25,
			status: 'done',
			interruptions: 2,
			taskPath: 'Projects/X.md',
			taskBlockId: 'pomo-abc123',
			author: 'jing',
		} satisfies SessionRecord)

		const snap = engine.getSnapshot()
		expect(snap.phase).toBe('shortBreak')
		expect(snap.running).toBe(false)
		expect(snap.remainingMs).toBe(5 * MIN)
		expect(snap.cycleIndex).toBe(1)
		expect(types(events)).toEqual(['focus-started', 'interruption', 'interruption', 'focus-completed'])
	})

	test('every Nth completed focus queues a long break', () => {
		const { engine } = engineWith({ longBreakInterval: 2 })
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		expect(engine.getSnapshot().phase).toBe('shortBreak')
		expect(engine.getSnapshot().cycleIndex).toBe(1)
		engine.skipBreak()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		expect(engine.getSnapshot().phase).toBe('longBreak')
		expect(engine.getSnapshot().cycleIndex).toBe(2)
		expect(engine.getSnapshot().remainingMs).toBe(15 * MIN)
	})

	test('autoStartBreak starts the break countdown immediately after focus-completed', () => {
		const { engine, events } = engineWith({ autoStartBreak: true })
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		const snap = engine.getSnapshot()
		expect(snap.phase).toBe('shortBreak')
		expect(snap.running).toBe(true)
		expect(snap.endsAtMs).toBe(t + 5 * MIN)
		expect(types(events)).toEqual(['focus-started', 'focus-completed', 'break-started'])
	})

	test('break expiry emits break-completed and returns to idle keeping cycleIndex', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		engine.start()
		t += 5 * MIN
		engine.tick()
		expect(engine.getSnapshot().phase).toBe('idle')
		expect(engine.getSnapshot().cycleIndex).toBe(1)
		expect(types(events)).toEqual(['focus-started', 'focus-completed', 'break-started', 'break-completed'])
	})

	test('break-completed carries a green-apple break record', () => {
		const { engine, events } = engineWith({ author: 'jing' })
		engine.startFocus({ title: 'T', anchor: taskAnchor })
		t += 25 * MIN
		engine.tick()
		engine.start()
		const breakEnd = t + 5 * MIN
		t += 5 * MIN
		engine.tick()
		const completed = events.find((e) => e.type === 'break-completed')
		expect(completed!.record).toEqual({
			kind: 'break',
			title: '',
			startMs: breakEnd - 5 * MIN,
			endMs: breakEnd,
			durationMinutes: 5,
			status: 'done',
			interruptions: 0,
			taskPath: null,
			taskBlockId: null,
			author: 'jing',
		})
	})

	test('long break record carries the long duration', () => {
		const { engine, events } = engineWith({ longBreakInterval: 2 })
		for (let i = 0; i < 2; i++) {
			engine.startFocus({})
			t += 25 * MIN
			engine.tick()
			engine.start()
			const isLong = engine.getSnapshot().phase === 'longBreak'
			t += isLong ? 15 * MIN : 5 * MIN
			engine.tick()
		}
		const breaks = events.filter((e) => e.type === 'break-completed')
		expect(breaks).toHaveLength(2)
		expect(breaks[0].record!.durationMinutes).toBe(5)
		expect(breaks[1].record!.kind).toBe('break')
		expect(breaks[1].record!.durationMinutes).toBe(15)
	})

	test('long break completion resets cycleIndex to zero', () => {
		const { engine } = engineWith({ longBreakInterval: 2 })
		for (let i = 0; i < 2; i++) {
			engine.startFocus({})
			t += 25 * MIN
			engine.tick()
			engine.start()
			const breakMs = engine.getSnapshot().phase === 'longBreak' ? 15 * MIN : 5 * MIN
			t += breakMs
			engine.tick()
		}
		expect(engine.getSnapshot().phase).toBe('idle')
		expect(engine.getSnapshot().cycleIndex).toBe(0)
	})

	test('autoStartFocus inherits title and anchor from the last completed focus', () => {
		const { engine, events } = engineWith({ autoStartBreak: true, autoStartFocus: true })
		engine.startFocus({ title: 'Deep work', anchor: taskAnchor })
		t += 25 * MIN
		engine.tick() // focus-completed + break-started
		t += 5 * MIN
		engine.tick() // break-completed + auto focus-started

		const snap = engine.getSnapshot()
		expect(snap.phase).toBe('focus')
		expect(snap.running).toBe(true)
		expect(snap.title).toBe('Deep work')
		expect(snap.anchor).toEqual(taskAnchor)
		expect(snap.endsAtMs).toBe(t + 25 * MIN)
		expect(snap.interruptions).toBe(0)
		expect(types(events)).toEqual([
			'focus-started', 'focus-completed', 'break-started', 'break-completed', 'focus-started',
		])
	})

	test('tick before expiry does nothing', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 24 * MIN
		engine.tick()
		expect(engine.getSnapshot().phase).toBe('focus')
		expect(engine.getSnapshot().running).toBe(true)
		expect(types(events)).toEqual(['focus-started'])
	})

	test('tick does not expire a pending (not running) break', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		t += 60 * MIN
		engine.tick()
		expect(engine.getSnapshot().phase).toBe('shortBreak')
		expect(engine.getSnapshot().running).toBe(false)
		expect(engine.getSnapshot().remainingMs).toBe(5 * MIN)
		expect(types(events)).toEqual(['focus-started', 'focus-completed'])
	})
})

describe('behavior 4: abandon', () => {
	test('during running focus records abandoned with elapsed whole minutes', () => {
		const { engine, events } = engineWith({ author: 'jing' })
		const start = t
		engine.startFocus({ title: 'Distracted', anchor: taskAnchor })
		t += 10 * MIN + 30_000 // 10.5 minutes
		engine.abandon()

		const abandoned = events.find((e) => e.type === 'focus-abandoned')
		expect(abandoned).toBeDefined()
		expect(abandoned!.record).toEqual({
			kind: 'focus',
			title: 'Distracted',
			startMs: start,
			endMs: start + 10 * MIN + 30_000,
			durationMinutes: 10,
			status: 'abandoned',
			interruptions: 0,
			taskPath: 'Projects/X.md',
			taskBlockId: 'pomo-abc123',
			author: 'jing',
		} satisfies SessionRecord)

		const snap = engine.getSnapshot()
		expect(snap.phase).toBe('idle')
		expect(snap.running).toBe(false)
		expect(snap.cycleIndex).toBe(0)
	})

	test('while paused counts active minutes only (paused time excluded)', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 5 * MIN
		engine.pause()
		t += 20 * MIN
		engine.abandon()
		expect(events.find((e) => e.type === 'focus-abandoned')!.record!.durationMinutes).toBe(5)
		expect(engine.getSnapshot().phase).toBe('idle')
	})

	test('keeps cycleIndex unchanged', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		engine.skipBreak()
		expect(engine.getSnapshot().cycleIndex).toBe(1)
		engine.startFocus({})
		t += 3 * MIN
		engine.abandon()
		expect(engine.getSnapshot().cycleIndex).toBe(1)
	})

	test('during break or idle is ignored', () => {
		const { engine, events } = engineWith()
		engine.abandon() // idle
		engine.startFocus({})
		t += 25 * MIN
		engine.tick() // break pending
		engine.abandon() // break
		expect(engine.getSnapshot().phase).toBe('shortBreak')
		expect(types(events)).toEqual(['focus-started', 'focus-completed'])
	})
})

describe('behavior 5: skipBreak', () => {
	test('on pending break returns to idle with break-skipped', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		engine.skipBreak()
		expect(engine.getSnapshot().phase).toBe('idle')
		expect(engine.getSnapshot().cycleIndex).toBe(1)
		expect(types(events)).toEqual(['focus-started', 'focus-completed', 'break-skipped'])
	})

	test('skipBreak(false) suppresses auto-start so a new anchored focus can start', () => {
		const { engine } = engineWith({ autoStartFocus: true })
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		engine.skipBreak(false)
		expect(engine.getSnapshot().phase).toBe('idle')
		engine.startFocus({ anchor: { kind: 'note', path: 'X.md', display: 'X' } })
		expect(engine.getSnapshot().phase).toBe('focus')
		expect(engine.getSnapshot().anchor?.path).toBe('X.md')
	})

	test('on running long break resets cycleIndex', () => {
		const { engine } = engineWith({ longBreakInterval: 2 })
		for (let i = 0; i < 2; i++) {
			engine.startFocus({})
			t += 25 * MIN
			engine.tick()
			if (i === 0) {
				engine.skipBreak()
			}
		}
		expect(engine.getSnapshot().phase).toBe('longBreak')
		engine.start()
		engine.skipBreak()
		expect(engine.getSnapshot().phase).toBe('idle')
		expect(engine.getSnapshot().cycleIndex).toBe(0)
	})

	test('with autoStartFocus starts an inherited focus', () => {
		const { engine, events } = engineWith({ autoStartFocus: true })
		engine.startFocus({ title: 'Chained', anchor: taskAnchor })
		t += 25 * MIN
		engine.tick() // break pending
		engine.skipBreak()
		const snap = engine.getSnapshot()
		expect(snap.phase).toBe('focus')
		expect(snap.running).toBe(true)
		expect(snap.title).toBe('Chained')
		expect(snap.anchor).toEqual(taskAnchor)
		expect(types(events)).toEqual([
			'focus-started', 'focus-completed', 'break-skipped', 'focus-started',
		])
	})

	test('during focus or idle is ignored', () => {
		const { engine, events } = engineWith()
		engine.skipBreak() // idle
		engine.startFocus({})
		engine.skipBreak() // focus
		expect(engine.getSnapshot().phase).toBe('focus')
		expect(engine.getSnapshot().running).toBe(true)
		expect(types(events)).toEqual(['focus-started'])
	})
})

describe('behavior 6: registerInterruption', () => {
	test('increments and emits during running and paused focus', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		engine.registerInterruption()
		engine.pause()
		engine.registerInterruption()
		expect(engine.getSnapshot().interruptions).toBe(2)
		expect(types(events)).toEqual(['focus-started', 'interruption', 'paused', 'interruption'])
	})

	test('ignored outside focus', () => {
		const { engine, events } = engineWith()
		engine.registerInterruption() // idle
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		engine.registerInterruption() // break
		expect(types(events)).toEqual(['focus-started', 'focus-completed'])
	})
})

describe('behavior 7: restore', () => {
	test('null snapshot resolves none with idle engine', () => {
		const { engine, resolution } = TimerEngine.restore(null, config(), t)
		expect(resolution).toEqual({ action: 'none' } satisfies RestartResolution)
		expect(engine.getSnapshot()).toEqual(idleSnapshot())
	})

	test('idle snapshot resolves none', () => {
		const { resolution } = TimerEngine.restore(idleSnapshot(), config(), t)
		expect(resolution).toEqual({ action: 'none' })
	})

	test('paused focus resolves restored, snapshot loaded as-is', () => {
		const snap: TimerSnapshot = {
			phase: 'focus',
			running: false,
			endsAtMs: null,
			remainingMs: 12 * MIN,
			startedAtMs: t - 13 * MIN,
			cycleIndex: 2,
			cycleFallen: 1,
			title: 'Resumed work',
			anchor: taskAnchor,
			interruptions: 1,
			sessionTotalMs: 25 * MIN,
		}
		const { engine, resolution } = TimerEngine.restore(snap, config(), t)
		expect(resolution).toEqual({ action: 'restored' })
		expect(engine.getSnapshot()).toEqual(snap)
	})

	test('pending break resolves restored and starts on demand with break-started', () => {
		const snap: TimerSnapshot = {
			phase: 'shortBreak',
			running: false,
			endsAtMs: null,
			remainingMs: 5 * MIN,
			startedAtMs: null,
			cycleIndex: 1,
			cycleFallen: 2,
			title: 'Done work',
			anchor: null,
			interruptions: 0,
			sessionTotalMs: 5 * MIN,
		}
		const { engine, resolution } = TimerEngine.restore(snap, config(), t)
		expect(resolution).toEqual({ action: 'restored' })
		expect(engine.getSnapshot()).toEqual(snap)
		const events: TimerEvent[] = []
		engine.on((e) => events.push(e))
		engine.start()
		expect(engine.getSnapshot().running).toBe(true)
		expect(types(events)).toEqual(['break-started'])
	})

	test('unexpired running focus resolves restored and keeps its end time', () => {
		const snap: TimerSnapshot = {
			phase: 'focus',
			running: true,
			endsAtMs: t + 10 * MIN,
			remainingMs: null,
			startedAtMs: t - 15 * MIN,
			cycleIndex: 0,
			cycleFallen: 0,
			title: 'Still going',
			anchor: null,
			interruptions: 0,
			sessionTotalMs: 25 * MIN,
		}
		const { engine, resolution } = TimerEngine.restore(snap, config(), t)
		expect(resolution).toEqual({ action: 'restored' })
		expect(engine.getSnapshot()).toEqual(snap)
	})

	test('expired running focus resolves prompt-expired-focus with a done record', () => {
		const snap: TimerSnapshot = {
			phase: 'focus',
			running: true,
			endsAtMs: t - MIN,
			remainingMs: null,
			startedAtMs: t - 26 * MIN,
			cycleIndex: 1,
			cycleFallen: 3,
			title: 'Overnight focus',
			anchor: taskAnchor,
			interruptions: 3,
		}
		const { engine, resolution } = TimerEngine.restore(snap, config({ author: 'jing' }), t)
		expect(resolution.action).toBe('prompt-expired-focus')
		expect(resolution).toEqual({
			action: 'prompt-expired-focus',
			record: {
				kind: 'focus',
				title: 'Overnight focus',
				startMs: t - 26 * MIN,
				endMs: t - MIN,
				durationMinutes: 25,
				status: 'done',
				interruptions: 3,
				taskPath: 'Projects/X.md',
				taskBlockId: 'pomo-abc123',
				author: 'jing',
			} satisfies SessionRecord,
		} satisfies RestartResolution)
		expect(engine.getSnapshot().phase).toBe('idle')
		// spec §8.1: expired restore hands back a brand-new engine with fresh counters
		expect(engine.getSnapshot().cycleFallen).toBe(0)
		expect(engine.getSnapshot().cycleIndex).toBe(0)
	})

	test('expired legacy focus rules with the ACTUAL span, not the current config (M6)', () => {
		// legacy snapshot: startedAtMs present, sessionTotalMs absent; the user
		// changed focusMinutes (25→50) before quitting — the backfilled record
		// must reflect the 25 minutes actually scheduled, not today's config
		const snap: TimerSnapshot = {
			phase: 'focus',
			running: true,
			endsAtMs: t - MIN,
			remainingMs: null,
			startedAtMs: t - 26 * MIN,
			cycleIndex: 1,
			cycleFallen: 0,
			title: 'Legacy overnight',
			anchor: null,
			interruptions: 0,
		}
		const { resolution } = TimerEngine.restore(snap, config({ focusMinutes: 50 }), t)
		expect(resolution).toMatchObject({
			action: 'prompt-expired-focus',
			record: { durationMinutes: 25, startMs: t - 26 * MIN, endMs: t - MIN },
		})
	})

	test('expired PAUSED focus rules with active minutes, not the pause-inflated span (M6 follow-up)', () => {
		// 25-min focus started 55 min ago, paused ~30 min mid-way, resumed so
		// endsAtMs shifted to t-1min. The wall span (54 min) includes the pause;
		// the backfill must carry the 25 ACTIVE minutes, matching completeFocus
		// (which uses sessionTotalMs), not inflate the log with pause time.
		const snap: TimerSnapshot = {
			phase: 'focus', running: true, endsAtMs: t - MIN, remainingMs: null,
			startedAtMs: t - 55 * MIN, cycleIndex: 1, cycleFallen: 0, title: 'Paused overnight',
			anchor: null, interruptions: 0, sessionTotalMs: 25 * MIN,
		}
		const { resolution } = TimerEngine.restore(snap, config({ focusMinutes: 50 }), t)
		expect(resolution).toMatchObject({
			action: 'prompt-expired-focus',
			record: { durationMinutes: 25, startMs: t - 55 * MIN, endMs: t - MIN },
		})
	})

	test('expired running break resolves silent-idle', () => {
		const snap: TimerSnapshot = {
			phase: 'longBreak',
			running: true,
			endsAtMs: t - 5 * MIN,
			remainingMs: null,
			startedAtMs: null,
			cycleIndex: 4,
			cycleFallen: 4,
			title: '',
			anchor: null,
			interruptions: 0,
		}
		const { engine, resolution } = TimerEngine.restore(snap, config(), t)
		expect(resolution).toEqual({ action: 'silent-idle' })
		expect(engine.getSnapshot().phase).toBe('idle')
		// spec §8.1: expired restore hands back a brand-new engine with fresh counters
		expect(engine.getSnapshot().cycleFallen).toBe(0)
		expect(engine.getSnapshot().cycleIndex).toBe(0)
	})
})

describe('behavior 8: cycleFallen (per-cycle fallen counter)', () => {
	test('abandon increments cycleFallen by 1 and keeps cycleIndex unchanged', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick() // cycleIndex 1, shortBreak pending
		engine.skipBreak()
		engine.startFocus({})
		t += 3 * MIN
		engine.abandon()
		const snap = engine.getSnapshot()
		expect(snap.cycleFallen).toBe(1)
		expect(snap.cycleIndex).toBe(1)
	})

	test('two abandons with a startFocus in between accumulate to 2', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		t += 3 * MIN
		engine.abandon()
		engine.startFocus({})
		t += 4 * MIN
		engine.abandon()
		expect(engine.getSnapshot().cycleFallen).toBe(2)
		expect(engine.getSnapshot().cycleIndex).toBe(0)
	})

	test('long break completed via tick resets cycleFallen and cycleIndex to 0', () => {
		const { engine } = engineWith({ longBreakInterval: 2 })
		engine.startFocus({})
		t += 2 * MIN
		engine.abandon()
		expect(engine.getSnapshot().cycleFallen).toBe(1)
		for (let i = 0; i < 2; i++) {
			engine.startFocus({})
			t += 25 * MIN
			engine.tick()
			if (i === 0) {
				engine.start()
				t += 5 * MIN
				engine.tick() // short break completed — the counter must survive
				expect(engine.getSnapshot().cycleFallen).toBe(1)
			}
		}
		expect(engine.getSnapshot().phase).toBe('longBreak')
		expect(engine.getSnapshot().cycleFallen).toBe(1)
		engine.start()
		t += 15 * MIN
		engine.tick()
		const snap = engine.getSnapshot()
		expect(snap.phase).toBe('idle')
		expect(snap.cycleFallen).toBe(0)
		expect(snap.cycleIndex).toBe(0)
	})

	test('skipBreak on long break resets cycleFallen; on short break keeps it', () => {
		const { engine } = engineWith({ longBreakInterval: 2 })
		engine.startFocus({})
		t += 2 * MIN
		engine.abandon()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick() // shortBreak pending, cycleIndex 1
		engine.skipBreak()
		expect(engine.getSnapshot().cycleFallen).toBe(1)
		engine.startFocus({})
		t += 25 * MIN
		engine.tick() // longBreak pending, cycleIndex 2
		expect(engine.getSnapshot().phase).toBe('longBreak')
		engine.skipBreak()
		expect(engine.getSnapshot().cycleFallen).toBe(0)
		expect(engine.getSnapshot().cycleIndex).toBe(0)
	})

	test('abandon during break or idle is ignored — cycleFallen unchanged', () => {
		const { engine } = engineWith()
		engine.abandon() // idle
		expect(engine.getSnapshot().cycleFallen).toBe(0)
		engine.startFocus({})
		t += 3 * MIN
		engine.abandon() // fallen 1
		engine.startFocus({})
		t += 25 * MIN
		engine.tick() // shortBreak pending
		engine.abandon() // ignored during break
		expect(engine.getSnapshot().phase).toBe('shortBreak')
		expect(engine.getSnapshot().cycleFallen).toBe(1)
	})

	test('restoring a legacy snapshot without cycleFallen falls back to 0 (?? 0)', () => {
		const legacy = {
			phase: 'focus',
			running: false,
			endsAtMs: null,
			remainingMs: 12 * MIN,
			startedAtMs: t - 13 * MIN,
			cycleIndex: 2,
			title: 'Pre-cycleFallen snapshot',
			anchor: null,
			interruptions: 0,
		} as TimerSnapshot // persisted before the field existed
		const { engine, resolution } = TimerEngine.restore(legacy, config(), t)
		expect(resolution).toEqual({ action: 'restored' })
		expect(engine.getSnapshot().cycleFallen).toBe(0)
		expect(engine.getSnapshot().cycleIndex).toBe(2)
	})
})

describe('title and config', () => {
	test('setTitle updates the snapshot title and lands in the completed record', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		engine.setTitle('Renamed mid-flight')
		expect(engine.getSnapshot().title).toBe('Renamed mid-flight')
		t += 25 * MIN
		engine.tick()
		expect(events.find((e) => e.type === 'focus-completed')!.record!.title).toBe('Renamed mid-flight')
	})

	test('setConfig affects only subsequent phases', () => {
		const { engine, events } = engineWith()
		const start = t
		engine.startFocus({})
		engine.setConfig(config({ focusMinutes: 30 }))
		t += 25 * MIN
		engine.tick() // original 25-minute schedule still governs
		expect(events.find((e) => e.type === 'focus-completed')!.record!.durationMinutes).toBe(25)
		expect(events.find((e) => e.type === 'focus-completed')!.record!.endMs).toBe(start + 25 * MIN)
		engine.skipBreak()
		engine.startFocus({})
		expect(engine.getSnapshot().endsAtMs).toBe(t + 30 * MIN)
	})
})

describe('event hygiene', () => {
	test('snapshots handed out are copies — mutating them does not touch engine state', () => {
		const { engine, events } = engineWith()
		engine.startFocus({ title: 'Original', anchor: taskAnchor })
		const snap = engine.getSnapshot()
		snap.title = 'Mutated'
		snap.anchor!.display = 'Mutated'
		expect(engine.getSnapshot().title).toBe('Original')
		expect(engine.getSnapshot().anchor!.display).toBe('write docs')

		const emitted = events[0].snapshot
		emitted.title = 'Also mutated'
		expect(engine.getSnapshot().title).toBe('Original')
	})

	test('on() returns a working unsubscribe', () => {
		const engine = new TimerEngine(config(), now)
		const seen: TimerEvent[] = []
		const off = engine.on((e) => seen.push(e))
		engine.startFocus({})
		off()
		engine.pause()
		expect(types(seen)).toEqual(['focus-started'])
	})
})

describe('idle hygiene (review I3)', () => {
	test('completing a full cycle back to idle clears title, anchor and interruptions', () => {
		const { engine } = engineWith()
		engine.startFocus({ title: 'T', anchor: taskAnchor })
		engine.registerInterruption()
		t += 25 * MIN
		engine.tick()
		// during the break the completed session's context is still visible
		expect(engine.getSnapshot().title).toBe('T')
		expect(engine.getSnapshot().anchor).toEqual(taskAnchor)
		engine.start()
		t += 5 * MIN
		engine.tick()
		const idle = engine.getSnapshot()
		expect(idle.phase).toBe('idle')
		expect(idle.title).toBe('')
		expect(idle.anchor).toBeNull()
		expect(idle.interruptions).toBe(0)
	})

	test('abandon also returns to a clean idle', () => {
		const { engine } = engineWith()
		engine.startFocus({ title: 'Doomed', anchor: taskAnchor })
		engine.registerInterruption()
		t += 3 * MIN
		engine.abandon()
		const idle = engine.getSnapshot()
		expect(idle.phase).toBe('idle')
		expect(idle.title).toBe('')
		expect(idle.anchor).toBeNull()
		expect(idle.interruptions).toBe(0)
	})

	test('auto-start inheritance still works after idle clearing (lastCompleted is separate)', () => {
		const { engine } = engineWith({ autoStartBreak: true, autoStartFocus: true })
		engine.startFocus({ title: 'Chained', anchor: taskAnchor })
		t += 25 * MIN
		engine.tick()
		t += 5 * MIN
		engine.tick()
		expect(engine.getSnapshot().title).toBe('Chained')
		expect(engine.getSnapshot().anchor).toEqual(taskAnchor)
	})
})

describe('duration override (design 2026-12-14)', () => {
	test('idle edit sets a one-shot focus override, consumed by the next startFocus', () => {
		const { engine, events } = engineWith()
		engine.editPendingDuration(6 * MIN)
		expect(engine.plannedTotalMs()).toBe(6 * MIN)
		expect(engine.getSnapshot().pendingFocusMs).toBe(6 * MIN)
		expect(types(events)).toEqual(['duration-edited'])
		engine.startFocus({})
		expect(engine.getSnapshot().sessionTotalMs).toBe(6 * MIN)
		expect(engine.getSnapshot().pendingFocusMs).toBeUndefined()
		expect(engine.getSnapshot().endsAtMs).toBe(t + 6 * MIN)
		engine.abandon()
		engine.startFocus({})
		expect(engine.getSnapshot().sessionTotalMs).toBe(25 * MIN) // one-shot: back to config
	})

	test('waiting break edit rewrites remaining and planned total; record uses the edited length', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick() // shortBreak pending
		engine.editPendingDuration(6 * MIN)
		expect(engine.getSnapshot().remainingMs).toBe(6 * MIN)
		expect(engine.plannedTotalMs()).toBe(6 * MIN)
		engine.start()
		expect(types(events)).toEqual(['focus-started', 'focus-completed', 'duration-edited', 'break-started'])
		const breakEnd = t + 6 * MIN
		t += 6 * MIN
		engine.tick()
		const rec = events.find((e) => e.type === 'break-completed')!.record!
		expect(rec.durationMinutes).toBe(6)
		expect(rec.startMs).toBe(breakEnd - 6 * MIN)
		expect(rec.endMs).toBe(breakEnd)
	})

	test('long break edit follows the same path', () => {
		const { engine, events } = engineWith({ longBreakInterval: 1 })
		engine.startFocus({})
		t += 25 * MIN
		engine.tick() // longBreak pending
		expect(engine.getSnapshot().phase).toBe('longBreak')
		engine.editPendingDuration(20 * MIN)
		engine.start()
		t += 20 * MIN
		engine.tick()
		const rec = events.find((e) => e.type === 'break-completed')!.record!
		expect(rec.durationMinutes).toBe(20)
	})

	test('edit is a silent no-op in running/paused focus and running/paused break', () => {
		const setups: Array<(e: TimerEngine) => void> = [
			(e) => e.startFocus({}), // running focus
			(e) => { e.startFocus({}); t += 5 * MIN; e.pause() }, // paused focus
			(e) => { e.startFocus({}); t += 25 * MIN; e.tick(); e.start() }, // running break
			(e) => { e.startFocus({}); t += 25 * MIN; e.tick(); e.start(); t += 2 * MIN; e.pause() }, // paused break
		]
		for (const setup of setups) {
			const { engine, events } = engineWith()
			setup(engine)
			const before = engine.getSnapshot()
			const count = events.length
			engine.editPendingDuration(9 * MIN)
			expect(engine.getSnapshot()).toEqual(before)
			expect(events.length).toBe(count)
		}
	})

	test('isDurationEditable: idle and waiting break true; running/paused phases false', () => {
		const { engine } = engineWith()
		expect(engine.isDurationEditable()).toBe(true) // idle
		engine.startFocus({})
		expect(engine.isDurationEditable()).toBe(false) // running focus
		engine.pause()
		expect(engine.isDurationEditable()).toBe(false) // paused focus
		engine.start()
		t += 25 * MIN
		engine.tick()
		expect(engine.isDurationEditable()).toBe(true) // waiting break
		engine.start()
		expect(engine.isDurationEditable()).toBe(false) // running break
		engine.pause()
		expect(engine.isDurationEditable()).toBe(false) // paused break
	})

	test('non-positive or non-finite ms is a no-op even when editable', () => {
		const { engine, events } = engineWith()
		for (const bad of [0, -1000, NaN, Infinity]) {
			engine.editPendingDuration(bad)
		}
		expect(engine.getSnapshot()).toEqual(idleSnapshot())
		expect(events).toHaveLength(0)
	})

	test('break edit does not leak into the next focus after skipBreak', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		t += 25 * MIN
		engine.tick()
		engine.editPendingDuration(9 * MIN)
		engine.skipBreak()
		expect(engine.getSnapshot().phase).toBe('idle')
		expect(engine.plannedTotalMs()).toBe(25 * MIN)
	})

	test('expired EDITED focus rules with the edited length, not config (spec goal 4)', () => {
		// running focus always carries sessionTotalMs; an overnight 30-min edited
		// focus that expired while closed must rule as 30, not the config 25
		const snap: TimerSnapshot = {
			phase: 'focus', running: true, endsAtMs: t - MIN, remainingMs: null,
			startedAtMs: null, cycleIndex: 1, cycleFallen: 0, title: 'Edited overnight',
			anchor: null, interruptions: 0, sessionTotalMs: 30 * MIN,
		}
		const { resolution } = TimerEngine.restore(snap, config(), t)
		expect(resolution).toMatchObject({
			action: 'prompt-expired-focus',
			record: { durationMinutes: 30, startMs: t - MIN - 30 * MIN, endMs: t - MIN },
		})
	})
})

describe('interruption quick-note', () => {
	test('noteInterruption attaches text/type and the CLICK instant, emits interruption-noted', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		t += 3 * MIN
		engine.registerInterruption()
		const clickAt = t
		t += 40_000 // 打字耗时：速记记的是点击时刻，不是提交时刻
		engine.noteInterruption('Slack 找我', 'external')
		expect(engine.getSnapshot().interruptionNotes).toEqual([
			{ text: 'Slack 找我', type: 'external', atMs: clickAt },
		])
		expect(types(events)).toEqual(['focus-started', 'interruption', 'interruption-noted'])
	})

	test('second submit without a new click is a no-op (two panels race)', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		engine.registerInterruption()
		engine.noteInterruption('first', 'internal')
		engine.noteInterruption('second', 'external')
		expect(engine.getSnapshot().interruptionNotes).toHaveLength(1)
		expect(engine.getSnapshot().interruptions).toBe(1)
	})

	test('noteInterruption outside focus is a silent no-op', () => {
		const { engine, events } = engineWith()
		engine.noteInterruption('x', null)
		expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
		expect(types(events)).toEqual([])
	})

	test('text is trimmed; empty text keeps the type; null type is allowed', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		engine.registerInterruption()
		engine.noteInterruption('  想起快递  ', 'internal')
		engine.registerInterruption()
		engine.noteInterruption('', 'external')
		engine.registerInterruption()
		engine.noteInterruption('no type', null)
		const notes = engine.getSnapshot().interruptionNotes!
		expect(notes.map((n) => [n.text, n.type])).toEqual([
			['想起快递', 'internal'], ['', 'external'], ['no type', null],
		])
	})

	test('startFocus clears notes from the previous session', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		engine.registerInterruption()
		engine.noteInterruption('x', null)
		engine.abandon()
		engine.startFocus({})
		expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
	})

	test('completeFocus clears notes before the break snapshot', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		engine.registerInterruption()
		engine.noteInterruption('x', null)
		t += 25 * MIN
		engine.tick()
		expect(engine.getSnapshot().phase).toBe('shortBreak')
		expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
	})

	test('done and abandoned records carry the notes; break records never do', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		engine.registerInterruption()
		engine.noteInterruption('x', 'external')
		engine.abandon()
		engine.startFocus({})
		engine.registerInterruption()
		engine.noteInterruption('y', null)
		t += 25 * MIN
		engine.tick()
		engine.start() // break 等待开始：tick 只完成 running 的 phase
		t += 5 * MIN
		engine.tick()
		const abandoned = events.find((e) => e.type === 'focus-abandoned')!.record!
		const done = events.find((e) => e.type === 'focus-completed')!.record!
		const breakRec = events.find((e) => e.type === 'break-completed')!.record!
		expect(abandoned.interruptionNotes).toEqual([{ text: 'x', type: 'external', atMs: abandoned.startMs }])
		expect(done.interruptionNotes).toEqual([{ text: 'y', type: null, atMs: done.startMs }])
		expect(breakRec.interruptionNotes).toBeUndefined()
	})

	test('snapshot omits the field when empty; restore keeps notes; unsubmitted click survives as count only', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
		engine.registerInterruption()
		engine.noteInterruption('x', 'internal')
		engine.registerInterruption() // 第二次点击未提交
		engine.pause()
		const snap = engine.getSnapshot()
		expect(snap.interruptions).toBe(2)
		expect(snap.interruptionNotes).toHaveLength(1)
		const restored = TimerEngine.restore(snap, config(), t)
		expect(restored.engine.getSnapshot().interruptionNotes).toEqual(snap.interruptionNotes)
		expect(restored.engine.getSnapshot().interruptions).toBe(2)
	})

	test('expired-focus ruling record carries the snapshot notes', () => {
		const notes = [{ text: 'x', type: 'external' as const, atMs: t }]
		const snap: TimerSnapshot = {
			phase: 'focus', running: true, endsAtMs: t - 1000, remainingMs: null,
			startedAtMs: t - 26 * MIN, cycleIndex: 0, cycleFallen: 0,
			title: '', anchor: null, interruptions: 1, interruptionNotes: notes,
		}
		const { resolution } = TimerEngine.restore(snap, config(), t)
		expect(resolution.action).toBe('prompt-expired-focus')
		if (resolution.action === 'prompt-expired-focus') {
			expect(resolution.record.interruptionNotes).toEqual(notes)
		}
	})

	test('legacy snapshot without the field restores with no notes', () => {
		const snap: TimerSnapshot = {
			phase: 'focus', running: false, endsAtMs: null, remainingMs: 10 * MIN,
			startedAtMs: t - 15 * MIN, cycleIndex: 0, cycleFallen: 0,
			title: '', anchor: null, interruptions: 2,
		}
		const { engine } = TimerEngine.restore(snap, config(), t)
		expect(engine.getSnapshot().interruptions).toBe(2)
		expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
	})

	test('degenerate submit (empty text + null type) consumes pending, adds no note, emits nothing', () => {
		const { engine, events } = engineWith()
		engine.startFocus({})
		engine.registerInterruption()
		engine.noteInterruption('', null)
		engine.noteInterruption('   ', null)
		expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
		expect(engine.getSnapshot().interruptions).toBe(1)
		expect(types(events)).toEqual(['focus-started', 'interruption'])
		engine.noteInterruption('late', 'external') // pending 已消耗 → no-op
		expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
	})

	test('empty text WITH type is kept; non-whitespace text with null type is kept (engine stores raw trim)', () => {
		const { engine } = engineWith()
		engine.startFocus({})
		engine.registerInterruption()
		engine.noteInterruption('', 'external')
		engine.registerInterruption()
		engine.noteInterruption(':::', null)
		expect(engine.getSnapshot().interruptionNotes!.map((n) => [n.text, n.type])).toEqual([['', 'external'], [':::', null]])
	})
})
