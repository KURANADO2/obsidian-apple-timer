import { describe, expect, test } from 'vitest'
import {
	FALLEN_CAP,
	ORCHARD_CAP,
	ORCHARD_CY,
	ORCHARD_GROUND_Y,
	ORCHARD_RY,
	ORCHARD_TRUNK_D,
	ORCHARD_TRUNK_TOP_Y,
	buildOrchardAggregate,
	buildOrchardModel,
	diffNewKeys,
	growthStage,
	insideCanopy,
	orchardCanopy,
	placeApples,
} from '../src/records/orchard'
import type { StatsBlockParams } from '../src/records/heatmap'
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
	// C①: boundary instants are built from LOCAL wall-clock components, so the
	// year boundary stays meaningful in every runtime TZ (fixed +08:00 literals
	// collapse both rows into one year under e.g. America/New_York)
	const y = 2025
	const boundary = [
		rec({ startMs: new Date(y, 11, 31, 23, 59).getTime(), endMs: new Date(y + 1, 0, 1, 0, 24).getTime() }),
		rec({ startMs: new Date(y + 1, 0, 1, 0, 0).getTime(), endMs: new Date(y + 1, 0, 1, 0, 25).getTime() }),
	]
	test('a session starting Dec 31 belongs to the old year even if it ends in the new one', () => {
		expect(buildOrchardAggregate(boundary, { author: '' }, y).doneCount).toBe(1)
		expect(buildOrchardAggregate(boundary, { author: '' }, y + 1).doneCount).toBe(1)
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

// ---- layout / assembly (Task 3) ----

const PARAMS: StatsBlockParams = { view: 'orchard', rangeDays: 90, year: 2026, warnings: [] }

function manyRows(n: number, status: 'done' | 'abandoned' = 'done'): IndexedRecord[] {
	const base = at('2026-06-01T00:00:00+08:00')
	return Array.from({ length: n }, (_, i) =>
		rec({ status, startMs: base + i * 60_000, endMs: base + i * 60_000 + 25 * 60_000 }))
}

describe('buildOrchardModel determinism', () => {
	test('same input twice → identical apple and fallen coordinates/variants', () => {
		const rows = manyRows(60)
		const a = buildOrchardModel(PARAMS, rows, { author: '' })
		const b = buildOrchardModel(PARAMS, rows, { author: '' })
		expect(a.apples).toEqual(b.apples)
		expect(a.fallen).toEqual(b.fallen)
	})
})

describe('layout never places an apple outside the canopy', () => {
	test.each([[1, 0], [60, 1], [120, 2]])('model with %i apples (stage %i) stays inside', (n, stage) => {
		const m = buildOrchardModel(PARAMS, manyRows(n), { author: '' })
		expect(m.stage).toBe(stage)
		const { blobs } = orchardCanopy(m.stage)
		for (const a of m.apples) expect(insideCanopy(blobs, a.x, a.y, 0)).toBe(true)
	})
	test('adaptive path: 120 apples forced into a sapling canopy still stay inside', () => {
		const { blobs } = orchardCanopy(0)
		const { pts } = placeApples(blobs, 120, 7)
		expect(pts.length).toBe(120)
		for (const [x, y] of pts) expect(insideCanopy(blobs, x, y, 0)).toBe(true)
	})
	test('lush canopy with a full cap stays inside', () => {
		const { blobs } = orchardCanopy(3)
		const { pts } = placeApples(blobs, 120, 7)
		for (const [x, y] of pts) expect(insideCanopy(blobs, x, y, 0)).toBe(true)
	})
})

describe('depth perspective and variant stability', () => {
	test('nearer apples (larger y) are never smaller than farther ones', () => {
		const m = buildOrchardModel(PARAMS, manyRows(60), { author: '' })
		const sorted = [...m.apples].sort((a, b) => a.y - b.y)
		for (let i = 1; i < sorted.length; i++) {
			expect(sorted[i].k).toBeGreaterThanOrEqual(sorted[i - 1].k - 1e-9)
		}
	})
	test('variant and rotation are keyed to the record, stable across builds', () => {
		const rows = manyRows(40)
		const a = buildOrchardModel(PARAMS, rows, { author: '' })
		const b = buildOrchardModel(PARAMS, rows, { author: '' })
		expect(a.apples.map((x) => [x.key, x.variant, x.rot]))
			.toEqual(b.apples.map((x) => [x.key, x.variant, x.rot]))
	})
})

describe('fallen fruit two depth rows', () => {
	test('back row is smaller and behind the ground line; front row larger and in front', () => {
		const m = buildOrchardModel(PARAMS, manyRows(10, 'abandoned'), { author: '' })
		const back = m.fallen.filter((f) => f.row === 'back')
		const front = m.fallen.filter((f) => f.row === 'front')
		expect(back.length).toBeGreaterThan(0)
		expect(front.length).toBeGreaterThan(0)
		for (const f of back) { expect(f.k).toBeLessThan(0.8); expect(f.y).toBeLessThan(ORCHARD_GROUND_Y) }
		for (const f of front) { expect(f.k).toBeGreaterThanOrEqual(0.9); expect(f.y).toBeGreaterThan(ORCHARD_GROUND_Y) }
	})
})

describe('aggregate apple keys are prefix-stable', () => {
	test('appending one session leaves earlier bucket keys unchanged', () => {
		const a = buildOrchardModel(PARAMS, manyRows(130), { author: '' })
		const b = buildOrchardModel(PARAMS, manyRows(131), { author: '' })
		expect(a.apples.length).toBe(65)
		expect(b.apples.length).toBe(66)
		expect(a.apples[0].key).toBe(b.apples[0].key)
		expect(a.apples[64].key).toBe(b.apples[64].key)
		expect(a.apples[0].represents).toBe(2)
	})
})

describe('diffNewKeys (only genuinely-new fruit animates)', () => {
	test('first open (no cache) animates nothing', () => {
		expect(diffNewKeys(null, ['a', 'b'], false)).toEqual([])
	})
	test('a re-bucketing (per changed) animates nothing', () => {
		expect(diffNewKeys(new Set(['a']), ['a', 'b'], true)).toEqual([])
	})
	test('only keys absent from the cache are new', () => {
		expect(diffNewKeys(new Set(['a']), ['a', 'b'], false)).toEqual(['b'])
	})
	test('unchanged keys animate nothing', () => {
		expect(diffNewKeys(new Set(['a']), ['a'], false)).toEqual([])
	})
	test('a mass re-bucketing (most keys replaced) animates nothing even if per is unchanged', () => {
		// sync/backfill/delete/author-change re-slices buckets: nearly every key is "new"
		expect(diffNewKeys(new Set(['a', 'b']), ['c', 'd', 'e'], false)).toEqual([])
	})
	test('a minority of new keys still animates', () => {
		expect(diffNewKeys(new Set(['a', 'b']), ['a', 'b', 'c'], false)).toEqual(['c'])
	})
})

describe('diffNewKeys allowFirstFruit (week-view opt-in; year tree default unchanged)', () => {
	test('the first fruit of an empty day animates when opted in', () => {
		expect(diffNewKeys(new Set(), ['a'], false, true)).toEqual(['a'])
	})
	test('a minority of new keys still animates with opt-in', () => {
		expect(diffNewKeys(new Set(['a']), ['a', 'b'], false, true)).toEqual(['b'])
	})
	test('non-empty prev mass turnover stays silent even with opt-in', () => {
		expect(diffNewKeys(new Set(['a', 'b']), ['c', 'd', 'e'], false, true)).toEqual([])
	})
	test('default (no fourth arg) keeps year-tree behavior: empty prev animates nothing', () => {
		expect(diffNewKeys(new Set(), ['a'], false)).toEqual([])
	})
	test('first frame (prev null) animates nothing even with opt-in', () => {
		expect(diffNewKeys(null, ['a'], false, true)).toEqual([])
	})
	test('re-bucketing (perChanged) animates nothing even with opt-in', () => {
		expect(diffNewKeys(new Set(), ['a'], true, true)).toEqual([])
	})
})

describe('layout primitives are exported for week-view reuse', () => {
	test('mulberry32/hash/byTime/chunk are importable with unchanged behavior', async () => {
		const { mulberry32, hash, byTime, chunk } = await import('../src/records/orchard')
		const r1 = mulberry32(42)
		const r2 = mulberry32(42)
		const v = r1()
		expect(v).toBe(r2())
		expect(v).toBeGreaterThanOrEqual(0)
		expect(v).toBeLessThan(1)
		expect(hash('apple')).not.toBe(hash('orange'))
		const early = rec({ startMs: 1, endMs: 2 })
		const late = rec({ startMs: 3, endMs: 4 })
		expect(byTime(early, late)).toBeLessThan(0)
		expect(chunk([early, late, early], 2)).toEqual([[early, late], [early]])
	})
})

describe('layout coordinates are stable as the year fills up', () => {
	test('adding apples across spacing tiers never moves or resizes the existing ones', () => {
		const { blobs } = orchardCanopy(0)
		const base = placeApples(blobs, 50, 7)
		for (let n = 51; n <= 90; n++) {
			const cur = placeApples(blobs, n, 7)
			expect(cur.pts.slice(0, 50)).toEqual(base.pts)
			expect(cur.kFactor).toBe(base.kFactor)
		}
	})
})

describe('animation class carries the orchard prefix (spec §3.2)', () => {
	test('pop class is namespaced', async () => {
		const { ORCHARD_POP_CLASS } = await import('../src/ui/orchardBlock')
		expect(ORCHARD_POP_CLASS.startsWith('at-orchard-')).toBe(true)
	})
})

describe('lruSet (animation cache eviction, spec §9.4 LRU)', () => {
	test('a hit refreshes recency so active blocks are not evicted first', async () => {
		const { lruSet } = await import('../src/records/orchard')
		const m = new Map<string, number>()
		lruSet(m, 'a', 1, 2)
		lruSet(m, 'b', 2, 2)
		lruSet(m, 'a', 3, 2) // touch a → b becomes oldest
		lruSet(m, 'c', 4, 2) // evicts b, not a
		expect([...m.keys()]).toEqual(['a', 'c'])
		expect(m.get('a')).toBe(3)
	})
})
describe('fallen front geometry stays inside the viewBox (C②, stage3 worst case)', () => {
	// 250 all-time done (stage3) + 200 abandoned in the shown year; sweep years
	// so the deterministic frnd stream produces many front-row samples
	const growth: IndexedRecord[] = Array.from({ length: 250 }, (_, i) =>
		rec({ startMs: new Date(2024, 0, 1, 0, i).getTime(), endMs: new Date(2024, 0, 1, 0, i + 25).getTime() }))
	const abandonedFor = (year: number): IndexedRecord[] => Array.from({ length: 200 }, (_, i) =>
		rec({ status: 'abandoned', startMs: new Date(year, 5, 1, 0, i).getTime(), endMs: new Date(year, 5, 1, 0, i + 25).getTime() }))
	test('front fallen satisfy y<=GY+8, k<=1.0 and leaf tip inside viewBox at scale 1.1', () => {
		let frontSamples = 0
		for (let year = 2020; year <= 2030; year++) {
			const records = [...growth, ...abandonedFor(year)]
			const model = buildOrchardModel({ view: 'orchard', rangeDays: 90, year, warnings: [] }, records, { author: '' })
			expect(model.stage).toBe(3)
			for (const f of model.fallen) {
				if (f.row !== 'front') continue
				frontSamples++
				expect(f.y).toBeLessThanOrEqual(ORCHARD_GROUND_Y + 8)
				expect(f.k).toBeLessThanOrEqual(1.0)
				// worst-case leaf extent ~12.5 local units, scaled about the ground point
				const tip = 334 + ((f.y - 334) + 12.5 * f.k) * 1.1
				expect(tip).toBeLessThanOrEqual(360)
			}
		}
		expect(frontSamples).toBeGreaterThan(100)
	})
})

describe('phyllotaxis fallback stays inside the canopy (C③, relaxed margin)', () => {
	test('tiny canopy forces the fallback; every point inside union', () => {
		const blobs: [number, number, number, number][] = [[180, 148, 7, 7]]
		const { pts, kFactor } = placeApples(blobs, ORCHARD_CAP, 42)
		expect(kFactor).toBe(0.5) // ladder failed → fallback path taken
		expect(pts).toHaveLength(ORCHARD_CAP)
		for (const [x, y] of pts) expect(insideCanopy(blobs, x, y, 0)).toBe(true)
	})
})

describe('trunk top stays buried in the canopy at every stage (no exposed flat top)', () => {
	test.each([0, 1, 2, 3] as const)('stage %i: trunk top center is inside the canopy union', (stage) => {
		const { blobs } = orchardCanopy(stage)
		expect(insideCanopy(blobs, 180, ORCHARD_TRUNK_TOP_Y, 0)).toBe(true)
	})
	test('trunk top is above the always-present center blob bottom', () => {
		// center blob = (CX, CY-10, RX*0.62, RY*0.62); its bottom is the shallowest
		// canopy coverage over the trunk, present at every stage
		const centerBottom = 138 + 82 * 0.62
		expect(ORCHARD_TRUNK_TOP_Y).toBeLessThan(centerBottom)
	})
	test('trunk path is a single closed tapered shape using the buried top', () => {
		expect(ORCHARD_TRUNK_D).toContain(`176 ${ORCHARD_TRUNK_TOP_Y}`)
		expect(ORCHARD_TRUNK_D).toContain(`186 ${ORCHARD_TRUNK_TOP_Y}`)
		expect(ORCHARD_TRUNK_D.trim().endsWith('Z')).toBe(true)
	})
})

describe('full-cap layout reaches the canopy edge (no empty green rim)', () => {
	test('outer band is populated at interior-like density, not a dense ring', () => {
		const { blobs } = orchardCanopy(3)
		const { pts } = placeApples(blobs, ORCHARD_CAP, 7)
		const edge = pts.filter(([x, y]) => !insideCanopy(blobs, x, y, 10)).length
		expect(edge).toBeGreaterThanOrEqual(8)   // 空绿边时为 0 → 失败
		expect(edge).toBeLessThanOrEqual(60)     // 防回归成「密鼓包圈」
	})
})

// Worst-case leaf/stem tip reach per direction, in local apple units, measured
// from the glyph (leaf endpoint (11,-9.5)+stroke, stem (2.2,-11.5)+stroke) over
// the tree rot range ±9°. The old scalar 12.5 was only the stem-tip radius and
// under-covered right/up, so the guard was looser than the viewBox constraint.
const LEAF_ENV = { right: 12.85, left: 11.37, up: 13.24, down: 7.79 }
const VIEWBOX_SEEDS = [7, 11, 42, 2026, 3407022297]

describe('edge-bulging apples stay inside the viewBox at every stage', () => {
	test('guard leaf envelope covers the true glyph tip reach', () => {
		expect(LEAF_ENV.right).toBeGreaterThanOrEqual(12.85)
		expect(LEAF_ENV.left).toBeGreaterThanOrEqual(11.37)
		expect(LEAF_ENV.up).toBeGreaterThanOrEqual(13.24)
		expect(LEAF_ENV.down).toBeGreaterThanOrEqual(7.79)
	})
	test.each([0, 1, 2, 3] as const)('stage %i full cap leaf tips within 0..360 across seeds', (stage) => {
		const { scale, blobs } = orchardCanopy(stage)
		for (const seed of VIEWBOX_SEEDS) {
			const { pts, kFactor } = placeApples(blobs, ORCHARD_CAP, seed)
			for (const [x, y] of pts) {
				const depth = (y - (ORCHARD_CY - ORCHARD_RY)) / (2 * ORCHARD_RY)
				const k = (0.72 + 0.45 * depth) * kFactor
				const cx = 180 + (x - 180) * scale, cy = 334 + (y - 334) * scale
				expect(cx - LEAF_ENV.left * k * scale).toBeGreaterThanOrEqual(0)
				expect(cx + LEAF_ENV.right * k * scale).toBeLessThanOrEqual(360)
				expect(cy - LEAF_ENV.up * k * scale).toBeGreaterThanOrEqual(0)
				expect(cy + LEAF_ENV.down * k * scale).toBeLessThanOrEqual(360)
			}
		}
	})
})
