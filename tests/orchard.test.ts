import { describe, expect, test } from 'vitest'
import {
	FALLEN_CAP,
	ORCHARD_CAP,
	buildOrchardAggregate,
	growthStage,
} from '../src/records/orchard'
import type { IndexedRecord } from '../src/records/index'
import type { SessionRecord } from '../src/types'

function rec(over: Partial<SessionRecord> = {}, sourcePath = 'Apple/2026-12.md'): IndexedRecord {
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
		sourcePath,
		...over,
	}
}

const at = (iso: string): number => new Date(iso).getTime()

describe('growthStage (all-time done thresholds 20/80/200)', () => {
	test.each([
		[0, 0], [19, 0],
		[20, 1], [79, 1],
		[80, 2], [199, 2],
		[200, 3], [5000, 3],
	])('done=%i → stage %i', (n, stage) => {
		expect(growthStage(n)).toBe(stage)
	})
})

describe('buildOrchardAggregate year bucketing (local calendar year of startMs)', () => {
	const boundary = [
		rec({ startMs: at('2025-12-31T23:59:00+08:00'), endMs: at('2026-01-01T00:24:00+08:00') }),
		rec({ startMs: at('2026-01-01T00:00:00+08:00'), endMs: at('2026-01-01T00:25:00+08:00') }),
	]
	test('a session starting 2025-12-31 belongs to 2025 even if it ends in 2026', () => {
		expect(buildOrchardAggregate(boundary, { author: '' }, 2025).doneCount).toBe(1)
		expect(buildOrchardAggregate(boundary, { author: '' }, 2026).doneCount).toBe(1)
	})
})

describe('buildOrchardAggregate author filter (rule A)', () => {
	const rows = [
		rec({ author: 'me' }),
		rec({ author: 'peer' }),
		rec({ author: '' }),
		rec({ author: 'peer', status: 'abandoned' }),
		rec({ author: 'me', status: 'abandoned' }),
	]
	test('own + unsigned count; peer done and peer abandoned excluded', () => {
		const a = buildOrchardAggregate(rows, { author: 'me' }, 2026)
		expect(a.doneCount).toBe(2)
		expect(a.fallenCount).toBe(1)
	})
	test('changing ownAuthor swaps which rows are mine', () => {
		const a = buildOrchardAggregate(rows, { author: 'peer' }, 2026)
		expect(a.doneCount).toBe(2) // peer + unsigned
		expect(a.fallenCount).toBe(1) // peer abandoned
	})
})

describe('buildOrchardAggregate counts and minutes', () => {
	test('sums own done minutes and counts fallen separately', () => {
		const rows = [
			rec({ durationMinutes: 25 }),
			rec({ durationMinutes: 15, startMs: new Date(2026, 11, 1, 12, 0).getTime() }),
			rec({ status: 'abandoned', durationMinutes: 10 }),
			rec({ kind: 'break', durationMinutes: 5 }),
		]
		const a = buildOrchardAggregate(rows, { author: '' }, 2026)
		expect(a.doneCount).toBe(2)
		expect(a.totalMinutes).toBe(40)
		expect(a.fallenCount).toBe(1)
	})
})

describe('buildOrchardAggregate aggregation buckets (cap 120 / fallen cap 60)', () => {
	function many(n: number, status: 'done' | 'abandoned' = 'done'): IndexedRecord[] {
		const base = at('2026-06-01T00:00:00+08:00')
		return Array.from({ length: n }, (_, i) =>
			rec({ status, startMs: base + i * 60_000, endMs: base + i * 60_000 + 25 * 60_000 }))
	}
	test('130 done → per 2, 65 buckets, summary keeps the true 130 and ×2', () => {
		const a = buildOrchardAggregate(many(130), { author: '' }, 2026)
		expect(a.per).toBe(2)
		expect(a.doneBuckets.length).toBe(65)
		expect(a.doneBuckets[0].length).toBe(2)
		expect(a.summaryText).toContain('130 🍎')
		expect(a.summaryText).toContain('×2')
	})
	test('exactly 120 done → per 1, one apple per session', () => {
		const a = buildOrchardAggregate(many(ORCHARD_CAP), { author: '' }, 2026)
		expect(a.per).toBe(1)
		expect(a.doneBuckets.length).toBe(ORCHARD_CAP)
		expect(a.summaryText).not.toContain('×')
	})
	test('61 fallen → fallenPer 2, 31 buckets', () => {
		const a = buildOrchardAggregate(many(61, 'abandoned'), { author: '' }, 2026)
		expect(a.fallenPer).toBe(2)
		expect(a.fallenBuckets.length).toBe(31)
		expect(a.summaryText).toContain('×2')
	})
	test('buckets are prefix-stable time-ordered chunks', () => {
		const a = buildOrchardAggregate(many(130), { author: '' }, 2026)
		const b = buildOrchardAggregate(many(131), { author: '' }, 2026)
		expect(a.doneBuckets[0][0].startMs).toBe(b.doneBuckets[0][0].startMs)
		expect(a.doneBuckets[64][0].startMs).toBe(b.doneBuckets[64][0].startMs)
	})
})

describe('buildOrchardAggregate empty year vs all-time growth', () => {
	test('a year with no own rows is empty but the tree stage still reflects all-time done', () => {
		const old = Array.from({ length: 30 }, (_, i) =>
			rec({ startMs: at('2025-06-01T00:00:00+08:00') + i * 60_000 }))
		const a = buildOrchardAggregate(old, { author: '' }, 2026)
		expect(a.empty).toBe(true)
		expect(a.doneCount).toBe(0)
		expect(a.doneBuckets.length).toBe(0)
		expect(a.summaryText).toContain('0 🍎')
		expect(a.growthCount).toBe(30)
		expect(a.stage).toBe(1)
	})
	test('no records at all → sapling stage 0', () => {
		const a = buildOrchardAggregate([], { author: '' }, 2026)
		expect(a.empty).toBe(true)
		expect(a.stage).toBe(0)
	})
})

describe('constants', () => {
	test('caps match the spec', () => {
		expect(ORCHARD_CAP).toBe(120)
		expect(FALLEN_CAP).toBe(60)
	})
})