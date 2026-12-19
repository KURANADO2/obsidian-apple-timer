/**
 * StatsBlockRegistry animation-memory tests (D1, followup 2026-12-14):
 * the same apple-stats block mounted twice (reading + live preview) must
 * animate new fruit in BOTH copies — the shared per-source cache used to let
 * the first-rendered mount consume the diff, leaving the visible twin calm.
 *
 * Registry-level reproduction with the rich panel DOM stub; pop assertions
 * count the pop class the SVG builders set on the inner apple group.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { StatsBlockRegistry } from '../src/ui/statsBlock'
import { ORCHARD_POP_CLASS } from '../src/ui/orchardBlock'
import { AT_WEEK_POP_CLASS } from '../src/ui/weekOrchardBlock'
import { DEFAULT_SETTINGS } from '../src/settings'
import { makePanelEl, findAll } from './panelDomStub'
import { TFile } from './obsidian-stub'
import type { IndexedRecord } from '../src/records/index'
import type { SessionRecord } from '../src/types'

function rec(over: Partial<SessionRecord> = {}): IndexedRecord {
	return {
		kind: 'focus' as const,
		title: '',
		startMs: new Date(2026, 11, 1, 10, 0).getTime(),
		endMs: new Date(2026, 11, 1, 10, 25).getTime(),
		durationMinutes: 25,
		status: 'done',
		interruptions: 0,
		taskPath: null,
		taskBlockId: null,
		author: '',
		sourcePath: 'Apple/2026-12.md',
		...over,
	}
}

/** the SVG builders set the pop class via setAttribute('class', …), which the
 * panel stub keeps in attrs (not the classes set) — walk both representations */
function popCount(root: any, cls: string): number {
	let n = 0
	const walk = (el: any): void => {
		if (el.attrs?.class === cls || el.classes?.has(cls)) n++
		for (const ch of el.children ?? []) walk(ch)
	}
	walk(root)
	return n
}

function makeEl(): any {
	const el = makePanelEl('div')
	el.isConnected = true
	return el
}

function makeRegistry(records: IndexedRecord[]): StatsBlockRegistry {
	return new StatsBlockRegistry({
		app: {} as any,
		index: { getAllRecords: async () => records } as any,
		taskFacts: { getFacts: async () => new Map() } as any,
		getSettings: () => ({ ...DEFAULT_SETTINGS }),
	})
}

const ORCHARD_SOURCE = 'view: orchard\nyear: 2026'
const WEEK_SOURCE = 'view: week'

beforeEach(() => {
	vi.useFakeTimers()
	// Wednesday 2026-12-16 noon — week model renders Mon 14th .. Sun 20th
	vi.setSystemTime(new Date(2026, 11, 16, 12, 0))
})

afterEach(() => {
	vi.useRealTimers()
})

async function flushDirty(registry: StatsBlockRegistry): Promise<void> {
	registry.markDirty()
	await vi.advanceTimersByTimeAsync(600)
}

describe('D1: dual mount (reading + live preview) of the same orchard block', () => {
	test('a new done record pops in BOTH mounts, not just the first-rendered one', async () => {
		const records = [
			rec(),
			rec({ startMs: new Date(2026, 11, 1, 11, 0).getTime(), endMs: new Date(2026, 11, 1, 11, 25).getTime() }),
		]
		const registry = makeRegistry(records)
		const liveEl = makeEl()
		const readingEl = makeEl()
		// live preview attaches first — it used to consume the shared diff
		const live = registry.mount(ORCHARD_SOURCE, liveEl)
		const reading = registry.mount(ORCHARD_SOURCE, readingEl)
		live.onload()
		reading.onload()
		await vi.advanceTimersByTimeAsync(0)
		// first frame is calm in both copies
		expect(popCount(liveEl, ORCHARD_POP_CLASS)).toBe(0)
		expect(popCount(readingEl, ORCHARD_POP_CLASS)).toBe(0)

		records.push(rec({ startMs: new Date(2026, 11, 1, 12, 0).getTime(), endMs: new Date(2026, 11, 1, 12, 25).getTime() }))
		await flushDirty(registry)

		expect(popCount(liveEl, ORCHARD_POP_CLASS)).toBe(1)
		expect(popCount(readingEl, ORCHARD_POP_CLASS)).toBe(1)
		registry.dispose()
	})

	test('week orchard: a new done record pops in BOTH mounts', async () => {
		const day = (h: number): Partial<SessionRecord> => ({
			startMs: new Date(2026, 11, 16, h, 0).getTime(),
			endMs: new Date(2026, 11, 16, h, 25).getTime(),
		})
		const records = [rec(day(9)), rec(day(10))]
		const registry = makeRegistry(records)
		const liveEl = makeEl()
		const readingEl = makeEl()
		const live = registry.mount(WEEK_SOURCE, liveEl)
		const reading = registry.mount(WEEK_SOURCE, readingEl)
		live.onload()
		reading.onload()
		await vi.advanceTimersByTimeAsync(0)
		expect(popCount(liveEl, AT_WEEK_POP_CLASS)).toBe(0)
		expect(popCount(readingEl, AT_WEEK_POP_CLASS)).toBe(0)

		records.push(rec(day(11)))
		await flushDirty(registry)

		expect(popCount(liveEl, AT_WEEK_POP_CLASS)).toBe(1)
		expect(popCount(readingEl, AT_WEEK_POP_CLASS)).toBe(1)
		registry.dispose()
	})
})

describe('animation memory must not regress (single mount + remount)', () => {
	test('single mount: a new done record pops', async () => {
		const records = [rec()]
		const registry = makeRegistry(records)
		const el = makeEl()
		const child = registry.mount(ORCHARD_SOURCE, el)
		child.onload()
		await vi.advanceTimersByTimeAsync(0)
		expect(popCount(el, ORCHARD_POP_CLASS)).toBe(0)

		records.push(rec({ startMs: new Date(2026, 11, 1, 11, 0).getTime(), endMs: new Date(2026, 11, 1, 11, 25).getTime() }))
		await flushDirty(registry)
		expect(popCount(el, ORCHARD_POP_CLASS)).toBe(1)
		registry.dispose()
	})

	test('remount inherits the shared cache: fruit added while unmounted pops on the fresh mount (design §9.4)', async () => {
		const records = [rec()]
		const registry = makeRegistry(records)
		const el1 = makeEl()
		const child1 = registry.mount(ORCHARD_SOURCE, el1)
		child1.onload()
		await vi.advanceTimersByTimeAsync(0)

		// widget goes away (CM viewport / mode switch), fruit arrives meanwhile
		child1.onunload()
		el1.isConnected = false
		records.push(rec({ startMs: new Date(2026, 11, 1, 11, 0).getTime(), endMs: new Date(2026, 11, 1, 11, 25).getTime() }))

		const el2 = makeEl()
		const child2 = registry.mount(ORCHARD_SOURCE, el2)
		child2.onload()
		await vi.advanceTimersByTimeAsync(0)
		expect(popCount(el2, ORCHARD_POP_CLASS)).toBe(1)
		registry.dispose()
	})

	test('a mount that attaches after the flush renders its first frame calm', async () => {
		const records = [rec()]
		const registry = makeRegistry(records)
		const el1 = makeEl()
		const child1 = registry.mount(ORCHARD_SOURCE, el1)
		child1.onload()
		await vi.advanceTimersByTimeAsync(0)

		records.push(rec({ startMs: new Date(2026, 11, 1, 11, 0).getTime(), endMs: new Date(2026, 11, 1, 11, 25).getTime() }))
		await flushDirty(registry)
		expect(popCount(el1, ORCHARD_POP_CLASS)).toBe(1)

		// second copy attaches later: current state is its first frame — no replay
		const el2 = makeEl()
		const child2 = registry.mount(ORCHARD_SOURCE, el2)
		child2.onload()
		await vi.advanceTimersByTimeAsync(0)
		expect(popCount(el2, ORCHARD_POP_CLASS)).toBe(0)

		// …but the NEXT increment pops in both
		records.push(rec({ startMs: new Date(2026, 11, 1, 12, 0).getTime(), endMs: new Date(2026, 11, 1, 12, 25).getTime() }))
		await flushDirty(registry)
		expect(popCount(el1, ORCHARD_POP_CLASS)).toBe(1)
		expect(popCount(el2, ORCHARD_POP_CLASS)).toBe(1)
		registry.dispose()
	})
})

describe('apple-stats③: a rejected day-log open degrades quietly (click vs external-delete race)', () => {
	test('heatmap cell click whose openFile rejects warns instead of leaving an unhandled rejection', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const file = new TFile()
		file.path = 'Apple/2026-12.md'
		const registry = new StatsBlockRegistry({
			app: {
				vault: { getAbstractFileByPath: () => file },
				workspace: { getLeaf: () => ({ openFile: () => Promise.reject(new Error('file gone')) }) },
			} as any,
			index: { getAllRecords: async () => [rec()] } as any,
			taskFacts: { getFacts: async () => new Map() } as any,
			getSettings: () => ({ ...DEFAULT_SETTINGS }),
		})
		const el = makeEl()
		const child = registry.mount('', el) // empty source → default heatmap
		child.onload()
		await vi.advanceTimersByTimeAsync(0)
		const cells = findAll(el, 'at-stats-clickable')
		expect(cells.length).toBeGreaterThan(0)
		cells[0].listeners.click[0]() // fire the click handler
		await vi.advanceTimersByTimeAsync(0) // let the rejected promise settle
		expect(warn).toHaveBeenCalledWith('Apple Timer: could not open the day log', expect.anything())
		warn.mockRestore()
		registry.dispose()
	})
})

describe('apple-stats⑥: rendered warnings are capped at 3 + "and N more"', () => {
	test('a heatmap block with five warnings renders three plus a tail line', async () => {
		const registry = makeRegistry([])
		const el = makeEl()
		// five unknown options → five parse warnings
		const child = registry.mount('color: red\nfoo: 1\nbar: 2\nbaz: 3\nqux: 4', el)
		child.onload()
		await vi.advanceTimersByTimeAsync(0)
		const warnDivs = findAll(el, 'at-stats-warn')
		expect(warnDivs.length).toBe(4)
		expect(warnDivs[3].text).toBe('and 2 more')
		registry.dispose()
	})
})