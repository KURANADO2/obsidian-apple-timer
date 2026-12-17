import { describe, expect, test } from 'vitest'
import { normalizeReason, buildRecentReasons, buildInterruptionsModel } from '../src/records/interruptions'
import type { IndexedRecord } from '../src/records/index'
import type { InterruptionNote } from '../src/types'

function at(day: number, hour = 10, minute = 0): number { return new Date(2026, 11, day, hour, minute).getTime() }
function irec(over: Partial<IndexedRecord> = {}): IndexedRecord {
	return {
		kind: 'focus', title: '', startMs: at(11), endMs: at(11) + 25 * 60_000, durationMinutes: 25,
		status: 'done', interruptions: 0, taskPath: null, taskBlockId: null, author: '', sourcePath: 'Apple/2026-12.md', ...over,
	}
}
function note(text: string, type: 'internal' | 'external' | null, atMs: number): InterruptionNote { return { text, type, atMs } }

describe('normalizeReason', () => {
	test('trim + lowercase + collapse whitespace (incl full-width space)', () => {
		expect(normalizeReason('  Slack  ')).toBe('slack')
		expect(normalizeReason('刷了会儿\tSlack')).toBe('刷了会儿 slack')
		expect(normalizeReason('Slack　找我')).toBe('slack 找我')
		expect(normalizeReason('   ')).toBe('')
	})
})

describe('buildRecentReasons', () => {
	test('groups case variants, label = most frequent variant (tie → most recent)', () => {
		const recs = [irec({ interruptionNotes: [note('Slack', 'external', at(11, 9)), note('slack', 'internal', at(11, 10)), note('取快递', null, at(11, 11))] })]
		const chips = buildRecentReasons(recs)
		expect(chips[0]).toEqual({ label: 'slack', count: 2, lastUsedMs: at(11, 10) })
		expect(chips[1].label).toBe('取快递')
	})
	test('limit 5; empty-text notes excluded', () => {
		const notes = ['a', 'b', 'c', 'd', 'e', 'f'].map((s, i) => note(s, null, at(11, 9 + i)))
		expect(buildRecentReasons([irec({ interruptionNotes: notes })])).toHaveLength(5)
		expect(buildRecentReasons([irec({ interruptionNotes: [note('', 'external', at(11, 9))] })])).toEqual([])
	})
	test('tie count → most recent first', () => {
		const recs = [irec({ interruptionNotes: [note('old', null, at(11, 9)), note('new', null, at(11, 14))] })]
		expect(buildRecentReasons(recs).map((c) => c.label)).toEqual(['new', 'old'])
	})
})

const NOW = new Date(2026, 11, 11, 15, 0).getTime()
const P = (rangeDays = 30) => ({ view: 'interruptions', rangeDays, year: 2026, warnings: [] })

describe('buildInterruptionsModel', () => {
	const withNotes = (ns: InterruptionNote[], over: Partial<IndexedRecord> = {}) => [irec({ interruptionNotes: ns, ...over })]

	test('empty range', () => {
		const m = buildInterruptionsModel(P(), [], NOW)
		expect(m).toMatchObject({ empty: true, ready: false, totalNotes: 0, remaining: 20, peakHour: null, other: null })
		expect(m.headline).toBe('No interruption notes in this range')
		expect(m.hours).toEqual(new Array(24).fill(0))
		expect(m.ranking).toEqual([])
		expect(m.split).toEqual({ internal: 0, external: 0, unclassified: 0 })
	})
	test('small sample shows ranking but no verdict (gate at 20)', () => {
		const ns = [note('Slack', 'external', at(11, 9)), note('Slack', 'external', at(11, 10)), note('取快递', null, at(11, 11))]
		const m = buildInterruptionsModel(P(), withNotes(ns), NOW)
		expect(m.totalNotes).toBe(3)
		expect(m.ready).toBe(false)
		expect(m.remaining).toBe(17)
		expect(m.ranking.map((r) => r.count)).toEqual([2, 1])
		expect(m.headline).toContain('to go')
		expect(m.headline).not.toContain('interrupts you most')
	})
	test('verdict gate at 20; ranking shows even below it', () => {
		const mk = (n: number) => Array.from({ length: n }, (_, i) => note(`r${i % 6}`, null, at(11, 9)))
		const below = buildInterruptionsModel(P(), withNotes(mk(19)), NOW)
		expect(below.ready).toBe(false)
		expect(below.remaining).toBe(1)
		expect(below.ranking.length).toBeGreaterThan(0)
		const at20 = buildInterruptionsModel(P(), withNotes(mk(20)), NOW)
		expect(at20.ready).toBe(true)
		expect(at20.remaining).toBe(0)
	})
	test('ranking top5 + Other', () => {
		const ns = [7, 6, 5, 4, 3, 2].flatMap((c, i) => Array.from({ length: c }, () => note(`r${i}`, null, at(11, 9 + i))))
		const m = buildInterruptionsModel(P(), withNotes(ns), NOW)
		expect(m.ranking.map((r) => r.count)).toEqual([7, 6, 5, 4, 3])
		expect(m.other).toEqual({ count: 2 })
	})
	test('ranking tie count → most recent first; label = most frequent variant', () => {
		const ns = [note('aa', null, at(11, 9)), note('aa', null, at(11, 9)), note('bb', null, at(11, 14)), note('bb', null, at(11, 14))]
		expect(buildInterruptionsModel(P(), withNotes(ns), NOW).ranking.map((r) => r.label)).toEqual(['bb', 'aa'])
		const variants = [note('Slack', null, at(11, 9)), note('Slack', null, at(11, 10)), note('slack', null, at(11, 11))]
		expect(buildInterruptionsModel(P(), withNotes(variants), NOW).ranking[0].label).toBe('Slack')
	})
	test('hours by local atMs hour; midnight note → next-day hour 0', () => {
		const late = new Date(2026, 11, 11, 23, 50).getTime()
		const nowNextDay = new Date(2026, 11, 12, 15, 0).getTime()
		const m = buildInterruptionsModel(P(), [irec({ startMs: late, interruptionNotes: [note('x', null, at(12, 0, 5))] })], nowNextDay)
		expect(m.hours[0]).toBe(1)
	})
	test('three-way split incl unclassified', () => {
		const ns = [note('a', 'internal', at(11, 9)), note('b', 'internal', at(11, 9)), note('c', 'external', at(11, 9)), note('d', 'external', at(11, 9)), note('e', 'external', at(11, 9)), note('f', null, at(11, 9))]
		expect(buildInterruptionsModel(P(), withNotes(ns), NOW).split).toEqual({ internal: 2, external: 3, unclassified: 1 })
	})
	test('no typed reasons at 20 → peak-hour headline, no残句', () => {
		const ns = Array.from({ length: 20 }, () => note('', 'external', at(11, 15)))
		const m = buildInterruptionsModel(P(), withNotes(ns), NOW)
		expect(m.ranking).toEqual([])
		expect(m.other).toBeNull()
		expect(m.headline).toContain('Peak hour 15:00')
		expect(m.headline).toContain('no typed reasons yet')
		expect(m.headline).not.toContain('undefined')
	})
	test('no typed reasons below 20 → verdict-gate headline, ranking empty', () => {
		const ns = Array.from({ length: 3 }, () => note('', 'external', at(11, 15)))
		const m = buildInterruptionsModel(P(), withNotes(ns), NOW)
		expect(m.ranking).toEqual([])
		expect(m.headline).toContain('to go')
		expect(m.headline).not.toContain('Peak hour')
	})
	test('typed reasons at 20 → headline names top reason and peak hour', () => {
		const ns = Array.from({ length: 20 }, () => note('Slack', 'external', at(11, 15)))
		const m = buildInterruptionsModel(P(), withNotes(ns), NOW)
		expect(m.headline).toContain('Slack interrupts you most (20×)')
		expect(m.headline).toContain('peak hour 15:00 (20×)')
	})
	test('peakHour tie → earliest', () => {
		const ns = [note('a', null, at(11, 9)), note('b', null, at(11, 9)), note('c', null, at(11, 15)), note('d', null, at(11, 15))]
		expect(buildInterruptionsModel(P(), withNotes(ns), NOW).peakHour).toBe(9)
	})
	test('range window by dayKey(atMs): startKey day in, outside out, record-out/note-in counted', () => {
		const m = buildInterruptionsModel(P(7), [
			irec({ startMs: at(4), interruptionNotes: [note('in', null, at(6, 10))] }),
			irec({ interruptionNotes: [note('edge', null, at(5, 10))] }),
			irec({ interruptionNotes: [note('out', null, at(4, 10))] }),
		], NOW)
		expect(m.totalNotes).toBe(2)
	})
	test('abandoned notes counted; legacy bare-at degenerate note → hours+unclassified, no ranking', () => {
		const m = buildInterruptionsModel(P(), [
			irec({ status: 'abandoned', interruptionNotes: [note('x', null, at(11, 10))] }),
			irec({ interruptionNotes: [note('', null, at(11, 10))] }),
		], NOW)
		expect(m.totalNotes).toBe(2)
		expect(m.hours[10]).toBe(2)
		expect(m.split.unclassified).toBe(2)
		expect(m.ranking.map((r) => r.label)).toEqual(['x'])
	})
	test('summaryText singular/plural', () => {
		expect(buildInterruptionsModel(P(), withNotes([note('x', null, at(11, 9))]), NOW).summaryText).toBe('Last 30 days · 1 note')
		expect(buildInterruptionsModel(P(), [], NOW).summaryText).toBe('Last 30 days · 0 notes')
	})
	test('warnings carried from params', () => {
		expect(buildInterruptionsModel({ view: 'interruptions', rangeDays: 30, year: 2026, warnings: ['w'] }, [], NOW).warnings).toEqual(['w'])
	})
})