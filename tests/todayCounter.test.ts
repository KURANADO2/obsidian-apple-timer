/**
 * Today-counter funnel tests (M1/M2, review 2026-12-01): the panel's
 * in-memory today count must follow the LOG, not the attempt — a failed
 * store.write may not increment it (M1), and a midnight baseline reload
 * racing a completion may not clobber it (M2).
 *
 * Plugin shell pattern from panelWiring.test.ts: real handleEngineEvent /
 * getTodayStats / loadTodayBaseline, fake services around them.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest'
import AppleTimerPlugin from '../src/main'
import { DEFAULT_SETTINGS } from '../src/settings'
import type { Settings } from '../src/settings'
import { Notice } from './obsidian-stub'
import { dayKey } from '../src/format/time'
import { formatRecordLine } from '../src/records/format'
import type { SessionRecord, TimerEvent, TimerSnapshot } from '../src/types'

function makeShell(settings: Settings = { ...DEFAULT_SETTINGS }) {
	const plugin = new AppleTimerPlugin({} as never, {} as never)
	const p = plugin as unknown as Record<string, any>
	p.settings = settings
	p.todayStats = { count: 0, minutes: 0 }
	p.statsDay = dayKey(Date.now())
	p.statsBlocks = { markDirty: () => {} }
	p.badges = { markDirty: () => {} }
	p.sound = { playSettingSound: async () => {} }
	p.snapshots = { save: async () => {} }
	p.refreshUI = () => {}
	p.store = {
		write: vi.fn(async () => {}),
		readToday: vi.fn(async () => ''),
	}
	return { plugin, p }
}

function doneRecord(over: Partial<SessionRecord> = {}): SessionRecord {
	// today-relative: computeTodayStats filters by the CURRENT local day
	const end = Date.now() - 5 * 60_000
	return {
		kind: 'focus',
		title: '',
		startMs: end - 25 * 60_000,
		endMs: end,
		durationMinutes: 25,
		status: 'done',
		interruptions: 0,
		taskPath: null,
		taskBlockId: null,
		author: '',
		...over,
	}
}

beforeEach(() => {
	Notice.messages.length = 0
})

/** handleEngineEvent reads event.record, not event.snapshot — an idle snapshot
 * satisfies the TimerEvent shape without affecting the counter funnel */
function idleSnapshot(): TimerSnapshot {
	return {
		phase: 'idle', running: false, endsAtMs: null, remainingMs: null,
		startedAtMs: null, cycleIndex: 0, cycleFallen: 0, title: '', anchor: null, interruptions: 0,
	}
}

describe('M1: today count follows write success, not the attempt', () => {
	test('focus-completed with a successful write increments count and minutes', async () => {
		const { plugin, p } = makeShell()
		const event: TimerEvent = { type: 'focus-completed', snapshot: idleSnapshot(), record: doneRecord() }
		await (plugin as unknown as Record<string, any>).handleEngineEvent(event)
		expect(p.todayStats).toEqual({ count: 1, minutes: 25 })
	})

	test('focus-completed with a FAILED write leaves the count untouched and surfaces a Notice', async () => {
		const { plugin, p } = makeShell()
		p.store.write = vi.fn(async () => { throw new Error('disk full') })
		const event: TimerEvent = { type: 'focus-completed', snapshot: idleSnapshot(), record: doneRecord() }
		await (plugin as unknown as Record<string, any>).handleEngineEvent(event)
		expect(p.todayStats).toEqual({ count: 0, minutes: 0 })
		expect(Notice.messages.some((m) => m.includes('failed to save record'))).toBe(true)
	})

	test('focus-abandoned never increments, write success or not', async () => {
		const { plugin, p } = makeShell()
		const event: TimerEvent = { type: 'focus-abandoned', snapshot: idleSnapshot(), record: doneRecord({ status: 'abandoned' }) }
		await (plugin as unknown as Record<string, any>).handleEngineEvent(event)
		expect(p.todayStats).toEqual({ count: 0, minutes: 0 })
	})
})

describe('M2: midnight baseline reload must not clobber a concurrent completion', () => {
	test('a completion landing mid-reload is re-read into the baseline', async () => {
		const { plugin, p } = makeShell()
		const record = doneRecord()
		// first read blocks; the completion lands while it is in flight
		let releaseFirstRead!: (content: string) => void
		const firstRead = new Promise<string>((resolve) => { releaseFirstRead = resolve })
		let reads = 0
		p.store.readToday = vi.fn(() => {
			reads++
			return reads === 1 ? firstRead : Promise.resolve(`${formatRecordLine(record)}\n`)
		})
		// force the day-change path: stored statsDay is yesterday
		p.statsDay = '1999-01-01'
		expect(plugin.getTodayStats()).toEqual({ count: 0, minutes: 0 })
		// the completion lands mid-read (write succeeds, then the increment)
		await (plugin as unknown as Record<string, any>).handleEngineEvent({ type: 'focus-completed', record })
		expect(p.todayStats).toEqual({ count: 1, minutes: 25 })
		// the stale first read lands LAST — it must not clobber the increment
		releaseFirstRead('')
		await new Promise((resolve) => setTimeout(resolve, 0))
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(p.todayStats).toEqual({ count: 1, minutes: 25 })
		expect(reads).toBeGreaterThanOrEqual(2)
	})
})