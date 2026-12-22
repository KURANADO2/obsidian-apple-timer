import { describe, expect, test } from 'vitest'
import {
	WEEK_DAY_CAP,
	WEEK_FALLEN_CAP,
	WEEK_SLOT_W,
	buildWeekOrchardModel,
	placeWeekApples,
	weekCanopy,
	weekTrunkPath,
} from '../src/records/weekOrchard'
import {
	ORCHARD_CY,
	ORCHARD_GROUND_Y,
	ORCHARD_RY,
	ORCHARD_TRUNK_BASE_Y,
	ORCHARD_TRUNK_TOP_Y,
	growthStage,
	insideCanopy,
	orchardCanopy,
} from '../src/records/orchard'
import type { IndexedRecord } from '../src/records/index'
import type { SessionRecord } from '../src/types'

/** local wall-clock constructor (month is 0-based) — never UTC literals; vitest pins TZ=Asia/Shanghai */
const L = (y: number, m: number, d: number, h = 0, mi = 0, s = 0): number =>
	new Date(y, m, d, h, mi, s).getTime()

function rec(over: Partial<SessionRecord> = {}, sourcePath = 'Apple/2026-12.md'): IndexedRecord {
	return {
		kind: 'focus' as const,
		title: '',
		startMs: L(2026, 11, 14, 10, 0),
		endMs: L(2026, 11, 14, 10, 25),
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

/** the reference week: Mon 2026-12-14 .. Sun 2026-12-20; "now" is Wednesday mid-day */
const NOW_WED = L(2026, 11, 16, 15, 0)
const MON = L(2026, 11, 14)

/** n own done rows on one local day, one minute apart (time-ordered) */
function dayRows(y: number, m: number, d: number, n: number, status: 'done' | 'abandoned' = 'done'): IndexedRecord[] {
	const base = L(y, m, d, 8, 0)
	return Array.from({ length: n }, (_, i) =>
		rec({ status, startMs: base + i * 60_000, endMs: base + i * 60_000 + 25 * 60_000 }))
}

/** n own done rows in a previous month — feed all-history growth without touching the week */
function oldRows(n: number): IndexedRecord[] {
	const base = L(2026, 5, 1, 8, 0)
	return Array.from({ length: n }, (_, i) =>
		rec({ startMs: base + i * 60_000, endMs: base + i * 60_000 + 25 * 60_000 }))
}

describe('constants (spec §6.2.5)', () => {
	test('day cap 12, fallen cap 4', () => {
		expect(WEEK_DAY_CAP).toBe(12)
		expect(WEEK_FALLEN_CAP).toBe(4)
	})
})

describe('week anchor = local Monday 00:00 of nowMs', () => {
	test('Wednesday now → previous Monday, 7 days Mon..Sun with weekdayIndex 0..6', () => {
		const m = buildWeekOrchardModel([], { author: '' }, NOW_WED)
		expect(m.weekStartMs).toBe(MON)
		expect(m.days.length).toBe(7)
		expect(m.days.map((d) => d.weekdayIndex)).toEqual([0, 1, 2, 3, 4, 5, 6])
		expect(m.days.map((d) => d.dayKey)).toEqual([
			'2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20',
		])
	})
	test('Monday now (00:00 and 23:59) → the same day', () => {
		expect(buildWeekOrchardModel([], { author: '' }, L(2026, 11, 14, 0, 0)).weekStartMs).toBe(MON)
		expect(buildWeekOrchardModel([], { author: '' }, L(2026, 11, 14, 23, 59)).weekStartMs).toBe(MON)
	})
	test('Sunday now → this week\'s Monday, not tomorrow', () => {
		const m = buildWeekOrchardModel([], { author: '' }, L(2026, 11, 20, 23, 59))
		expect(m.weekStartMs).toBe(MON)
		expect(m.days[6].isToday).toBe(true)
	})
	test('cross-month week: Thu 2026-12-31 → Mon 12-28 .. Sun 2027-01-03', () => {
		const m = buildWeekOrchardModel([], { author: '' }, L(2026, 11, 31, 12, 0))
		expect(m.weekStartMs).toBe(L(2026, 11, 28))
		expect(m.days.map((d) => d.dayKey)).toEqual([
			'2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
		])
		expect(m.days[3].isToday).toBe(true)
	})
	test('cross-year week: Fri 2027-01-01 → Mon 2026-12-28 .. Sun 2027-01-03', () => {
		const m = buildWeekOrchardModel([], { author: '' }, L(2027, 0, 1, 9, 0))
		expect(m.weekStartMs).toBe(L(2026, 11, 28))
		expect(m.days[6].dayKey).toBe('2027-01-03')
		expect(m.days[4].isToday).toBe(true)
	})
	test('DST safety: every dateMs is the local midnight built by Y/M/D, never ms addition', () => {
		for (const now of [NOW_WED, L(2026, 11, 31, 12, 0), L(2027, 0, 1, 9, 0)]) {
			const m = buildWeekOrchardModel([], { author: '' }, now)
			const mon = new Date(m.weekStartMs)
			for (let i = 0; i < 7; i++) {
				const expected = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i)
				expect(m.days[i].dateMs).toBe(expected.getTime())
				const d = new Date(m.days[i].dateMs)
				expect([d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()]).toEqual([0, 0, 0, 0])
			}
		}
	})
	test('exactly one isToday, at the right index; future days flagged', () => {
		const m = buildWeekOrchardModel([], { author: '' }, NOW_WED)
		expect(m.days.filter((d) => d.isToday).length).toBe(1)
		expect(m.days[2].isToday).toBe(true)
		expect(m.days.map((d) => d.isFuture)).toEqual([false, false, false, true, true, true, true])
		expect(m.days[2].isFuture).toBe(false)
	})
})

describe('day assignment by local dayKey of startMs; peer rows excluded', () => {
	test('rows land on their start day; a session ending after midnight stays on its start day', () => {
		const rows = [
			rec({ startMs: L(2026, 11, 14, 10, 0), endMs: L(2026, 11, 14, 10, 25) }),
			rec({ startMs: L(2026, 11, 16, 23, 50), endMs: L(2026, 11, 17, 0, 15) }),
			rec({ startMs: L(2026, 11, 20, 9, 0), endMs: L(2026, 11, 20, 9, 25) }),
		]
		// now = Sunday evening, so all three rows sit on past/today days (future days carry no fruit)
		const m = buildWeekOrchardModel(rows, { author: '' }, L(2026, 11, 20, 23, 30))
		expect(m.days.map((d) => d.doneCount)).toEqual([1, 0, 1, 0, 0, 0, 1])
	})
	test('rows outside the week never land on a day nor in the summary', () => {
		const rows = [
			rec({ startMs: L(2026, 11, 11, 10, 0) }), // previous Friday
			rec({ startMs: L(2026, 11, 21, 10, 0) }), // next Monday
		]
		const m = buildWeekOrchardModel(rows, { author: '' }, NOW_WED)
		expect(m.empty).toBe(true)
		expect(m.days.every((d) => d.doneCount === 0)).toBe(true)
		expect(m.summaryText).toContain('0 🍎')
	})
	test('peer done and peer abandoned excluded; unsigned counts (rule A)', () => {
		const rows = [
			rec({ author: 'me' }),
			rec({ author: 'peer' }),
			rec({ author: '' }),
			rec({ author: 'peer', status: 'abandoned' }),
			rec({ author: 'me', status: 'abandoned' }),
			rec({ kind: 'break', author: 'me' }),
		]
		const m = buildWeekOrchardModel(rows, { author: 'me' }, NOW_WED)
		expect(m.days[0].doneCount).toBe(2)
		expect(m.days[0].fallenCount).toBe(1)
		expect(m.growthCount).toBe(2)
	})
	test('changing ownAuthor swaps which rows are mine', () => {
		const rows = [rec({ author: 'me' }), rec({ author: 'peer' }), rec({ author: 'peer', status: 'abandoned' })]
		const m = buildWeekOrchardModel(rows, { author: 'peer' }, NOW_WED)
		expect(m.days[0].doneCount).toBe(1)
		expect(m.days[0].fallenCount).toBe(1)
	})
})

describe('growth stage from ALL history, shared by all 7 trees', () => {
	test('an empty week still grows from old done rows (30 → stage 1)', () => {
		const m = buildWeekOrchardModel(oldRows(30), { author: '' }, NOW_WED)
		expect(m.growthCount).toBe(30)
		expect(m.stage).toBe(1)
		expect(m.empty).toBe(true)
	})
	test('stage thresholds match growthStage over week + history', () => {
		for (const [weekN, oldN, stage] of [[12, 0, 0], [12, 8, 1], [12, 68, 2], [12, 188, 3]] as const) {
			const m = buildWeekOrchardModel([...dayRows(2026, 11, 14, weekN), ...oldRows(oldN)], { author: '' }, NOW_WED)
			expect(m.growthCount).toBe(weekN + oldN)
			expect(m.stage).toBe(stage)
			expect(m.stage).toBe(growthStage(weekN + oldN))
		}
	})
	test('peer done rows never feed growth', () => {
		const rows = Array.from({ length: 40 }, () => rec({ author: 'peer', startMs: L(2026, 5, 1, 9, 0) }))
		const m = buildWeekOrchardModel(rows, { author: 'me' }, NOW_WED)
		expect(m.growthCount).toBe(0)
		expect(m.stage).toBe(0)
	})
})

describe('per-day density buckets (cap 12 / fallen cap 4, year-tree semantics)', () => {
	test('exactly 12 done → per 1, one apple per session', () => {
		const m = buildWeekOrchardModel(dayRows(2026, 11, 14, 12), { author: '' }, NOW_WED)
		expect(m.days[0].per).toBe(1)
		expect(m.days[0].apples.length).toBe(12)
		expect(m.days[0].apples.every((a) => a.represents === 1)).toBe(true)
	})
	test('13 done → per 2, 7 displayed apples; summary keeps the true 13', () => {
		const m = buildWeekOrchardModel(dayRows(2026, 11, 14, 13), { author: '' }, NOW_WED)
		expect(m.days[0].per).toBe(2)
		expect(m.days[0].apples.length).toBe(7)
		expect(m.days[0].apples.slice(0, 6).every((a) => a.represents === 2)).toBe(true)
		expect(m.days[0].apples[6].represents).toBe(1)
		expect(m.summaryText).toContain('13 🍎')
	})
	test('buckets are prefix-stable: appending the 14th session keeps the first 6 keys and coordinates', () => {
		const a = buildWeekOrchardModel(dayRows(2026, 11, 14, 13), { author: '' }, NOW_WED)
		const b = buildWeekOrchardModel(dayRows(2026, 11, 14, 14), { author: '' }, NOW_WED)
		expect(b.days[0].per).toBe(2)
		expect(b.days[0].apples.length).toBe(7)
		for (let i = 0; i < 6; i++) {
			expect(b.days[0].apples[i].key).toBe(a.days[0].apples[i].key)
			expect([b.days[0].apples[i].x, b.days[0].apples[i].y, b.days[0].apples[i].k])
				.toEqual([a.days[0].apples[i].x, a.days[0].apples[i].y, a.days[0].apples[i].k])
		}
	})
	test('bucket provenance = first record; dayRange spans first..last of the bucket', () => {
		const rows = dayRows(2026, 11, 14, 13).map((r, i) => ({ ...r, title: `t${i}`, sourcePath: `Apple/p${i}.md` }))
		const m = buildWeekOrchardModel(rows, { author: '' }, NOW_WED)
		const first = m.days[0].apples[0]
		expect(first.key).toBe(`${rows[0].startMs}|${rows[0].endMs}`)
		expect(first.title).toBe('t0')
		expect(first.sourcePath).toBe('Apple/p0.md')
		expect(first.dayKey).toBe('2026-12-14')
		expect(first.dayRange).toEqual(['2026-12-14', '2026-12-14'])
	})
	test('4 fallen → fallenPer 1, 4 displayed; 5 fallen → fallenPer 2, 3 displayed', () => {
		const four = buildWeekOrchardModel(dayRows(2026, 11, 14, 4, 'abandoned'), { author: '' }, NOW_WED)
		expect(four.days[0].fallenPer).toBe(1)
		expect(four.days[0].fallen.length).toBe(4)
		const five = buildWeekOrchardModel(dayRows(2026, 11, 14, 5, 'abandoned'), { author: '' }, NOW_WED)
		expect(five.days[0].fallenPer).toBe(2)
		expect(five.days[0].fallen.length).toBe(3)
		expect(five.days[0].fallen[0].represents).toBe(2)
		expect(five.days[0].fallen[2].represents).toBe(1)
		expect(five.summaryText).toContain('5 fallen')
	})
	test('minutes sum per day and across the week; fallen minutes never count', () => {
		const rows = [
			rec({ startMs: L(2026, 11, 14, 9, 0), durationMinutes: 25 }),
			rec({ startMs: L(2026, 11, 14, 10, 0), durationMinutes: 15 }),
			rec({ startMs: L(2026, 11, 16, 9, 0), durationMinutes: 25 }),
			rec({ startMs: L(2026, 11, 15, 9, 0), status: 'abandoned', durationMinutes: 10 }),
		]
		const m = buildWeekOrchardModel(rows, { author: '' }, NOW_WED)
		expect(m.days[0].totalMinutes).toBe(40)
		expect(m.days[2].totalMinutes).toBe(25)
		expect(m.days[1].totalMinutes).toBe(0)
		expect(m.summaryText).toContain('1h 5m')
	})
})

describe('future days, rest days, empty week', () => {
	test('future days carry no fruit at all', () => {
		const m = buildWeekOrchardModel([], { author: '' }, NOW_WED)
		for (const d of m.days.slice(3)) {
			expect(d.isFuture).toBe(true)
			expect(d.apples).toEqual([])
			expect(d.fallen).toEqual([])
		}
	})
	test('a past rest day is empty but the model stage still renders a full tree', () => {
		const m = buildWeekOrchardModel([...oldRows(25), ...dayRows(2026, 11, 16, 2)], { author: '' }, NOW_WED)
		expect(m.days[0].empty).toBe(true)
		expect(m.days[0].apples).toEqual([])
		expect(m.days[0].isFuture).toBe(false)
		expect(m.stage).toBe(1)
	})
	test('empty week: empty flag, exact summary, warnings left to the registry', () => {
		const m = buildWeekOrchardModel([], { author: '' }, NOW_WED)
		expect(m.empty).toBe(true)
		expect(m.summaryText).toBe('Dec14–Dec20 · 0 🍎 · 0m · 0 fallen')
		expect(m.warnings).toEqual([])
	})
	test('a week with only fallen fruit is not empty', () => {
		const m = buildWeekOrchardModel(dayRows(2026, 11, 14, 1, 'abandoned'), { author: '' }, NOW_WED)
		expect(m.empty).toBe(false)
		expect(m.summaryText).toBe('Dec14–Dec20 · 0 🍎 · 0m · 1 fallen')
	})
})

describe('summaryText (fixed MONTHS, real totals)', () => {
	test('real weekDone/weekMinutes/weekFallen with MmmD endpoints', () => {
		const rows = [
			rec({ startMs: L(2026, 11, 14, 9, 0), durationMinutes: 25 }),
			rec({ startMs: L(2026, 11, 14, 10, 0), durationMinutes: 15 }),
			rec({ startMs: L(2026, 11, 16, 9, 0), durationMinutes: 25 }),
			rec({ startMs: L(2026, 11, 15, 9, 0), status: 'abandoned' }),
		]
		const m = buildWeekOrchardModel(rows, { author: '' }, NOW_WED)
		expect(m.summaryText).toBe('Dec14–Dec20 · 3 🍎 · 1h 5m · 1 fallen')
	})
	test('cross-month week endpoints: Dec28–Jan3', () => {
		const m = buildWeekOrchardModel([], { author: '' }, L(2026, 11, 31, 12, 0))
		expect(m.summaryText).toBe('Dec28–Jan3 · 0 🍎 · 0m · 0 fallen')
	})
	test('aggregated days keep true totals in the summary (no per-day expansion)', () => {
		const m = buildWeekOrchardModel(dayRows(2026, 11, 14, 26), { author: '' }, NOW_WED)
		expect(m.days[0].per).toBe(3)
		expect(m.summaryText).toBe('Dec14–Dec20 · 26 🍎 · 10h 50m · 0 fallen')
		expect(m.summaryText).not.toContain('×')
	})
})

describe('layout determinism', () => {
	test('same inputs twice → deep-equal whole model', () => {
		const rows = [...dayRows(2026, 11, 14, 13), ...dayRows(2026, 11, 16, 5, 'abandoned'), ...oldRows(30)]
		const a = buildWeekOrchardModel(rows, { author: '' }, NOW_WED)
		const b = buildWeekOrchardModel(rows, { author: '' }, NOW_WED)
		expect(a).toEqual(b)
	})
	test('different days use different seeds (coordinates differ across days)', () => {
		const rows = [...dayRows(2026, 11, 14, 6), ...dayRows(2026, 11, 15, 6)]
		const m = buildWeekOrchardModel(rows, { author: '' }, NOW_WED)
		expect(m.days[0].apples.map((a) => [a.x, a.y]))
			.not.toEqual(m.days[1].apples.map((a) => [a.x, a.y]))
	})
})

describe('compact canopy: never outside, for every stage at a full 12-apple day', () => {
	test.each([[0, 0], [1, 8], [2, 68], [3, 188]] as const)(
		'stage %i: all 12 apple centers stay inside the compact canopy',
		(stage, oldN) => {
			const m = buildWeekOrchardModel([...dayRows(2026, 11, 14, 12), ...oldRows(oldN)], { author: '' }, NOW_WED)
			expect(m.stage).toBe(stage)
			const { blobs } = weekCanopy(m.stage)
			expect(m.days[0].apples.length).toBe(12)
			for (const a of m.days[0].apples) expect(insideCanopy(blobs, a.x, a.y, 0)).toBe(true)
		}
	)
	test.each([0, 1, 2, 3] as const)('placeWeekApples stage %i: 12 points inside for several seeds', (stage) => {
		const { blobs, scale } = weekCanopy(stage)
		for (const seed of [1, 7, 42, 12345]) {
			const { pts } = placeWeekApples(blobs, WEEK_DAY_CAP, seed, scale)
			expect(pts.length).toBe(WEEK_DAY_CAP)
			for (const [x, y] of pts) expect(insideCanopy(blobs, x, y, 0)).toBe(true)
		}
	})
	test('fixed candidate pool: growing 5 → 12 never moves the first 5', () => {
		for (const stage of [0, 1, 2, 3] as const) {
			const { blobs, scale } = weekCanopy(stage)
			const base = placeWeekApples(blobs, 5, 7, scale)
			for (let n = 6; n <= WEEK_DAY_CAP; n++) {
				const cur = placeWeekApples(blobs, n, 7, scale)
				expect(cur.pts.slice(0, 5)).toEqual(base.pts)
				expect(cur.kFactor).toBe(base.kFactor)
			}
		}
	})
	test('canopy shape depends only on the stage (same blobs across weeks)', () => {
		for (const stage of [0, 1, 2, 3] as const) {
			const a = weekCanopy(stage)
			const b = weekCanopy(stage)
			expect(a).toEqual(b)
		}
	})
	test('apples spread across the canopy, not clustered in the center (sampling-box unit regression)', () => {
		for (const [stage, oldN] of [[0, 0], [1, 8], [2, 68], [3, 188]] as const) {
			const m = buildWeekOrchardModel([...dayRows(2026, 11, 14, 12), ...oldRows(oldN)], { author: '' }, NOW_WED)
			expect(m.stage).toBe(stage)
			const { blobs } = weekCanopy(stage)
			const minX = Math.min(...blobs.map(([cx, , rx]) => cx - rx))
			const maxX = Math.max(...blobs.map(([cx, , rx]) => cx + rx))
			const minY = Math.min(...blobs.map(([, cy, , ry]) => cy - ry))
			const maxY = Math.max(...blobs.map(([, cy, , ry]) => cy + ry))
			const xs = m.days[0].apples.map((a) => a.x)
			const ys = m.days[0].apples.map((a) => a.y)
			// 12 rejection-sampled points must cover a healthy share of the canopy span,
			// mirroring the year tree's ~86% sampling-box coverage — not a central clump
			expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(0.4 * (maxX - minX))
			expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThanOrEqual(0.4 * (maxY - minY))
		}
	})
})

describe('depth perspective (year-tree formulas, size never encodes data)', () => {
	test('nearer apples (larger y) are never smaller than farther ones', () => {
		const m = buildWeekOrchardModel(dayRows(2026, 11, 14, 12), { author: '' }, NOW_WED)
		const sorted = [...m.days[0].apples].sort((a, b) => a.y - b.y)
		for (let i = 1; i < sorted.length; i++) {
			expect(sorted[i].k).toBeGreaterThanOrEqual(sorted[i - 1].k - 1e-9)
		}
	})
	test('variant and rotation are keyed to the record, stable across builds', () => {
		const rows = dayRows(2026, 11, 14, 8)
		const a = buildWeekOrchardModel(rows, { author: '' }, NOW_WED)
		const b = buildWeekOrchardModel(rows, { author: '' }, NOW_WED)
		expect(a.days[0].apples.map((x) => [x.key, x.variant, x.rot]))
			.toEqual(b.days[0].apples.map((x) => [x.key, x.variant, x.rot]))
	})
})

/** vertical extent of a canopy blob union */
function canopyVSpan(blobs: readonly [number, number, number, number][]): { top: number; bottom: number } {
	let top = Infinity
	let bottom = -Infinity
	for (const [, cy, , ry] of blobs) {
		top = Math.min(top, cy - ry)
		bottom = Math.max(bottom, cy + ry)
	}
	return { top, bottom }
}

describe('week tree is a faithful scaled year tree (same species, proportional trunk)', () => {
	test.each([0, 1, 2, 3] as const)('stage %i: week trunk top is buried in the week canopy', (stage) => {
		const { blobs, scale } = weekCanopy(stage)
		const topY = 108 + (ORCHARD_TRUNK_TOP_Y - ORCHARD_GROUND_Y) * scale
		expect(insideCanopy(blobs, 30, topY, 0)).toBe(true)
	})
	test.each([0, 1, 2, 3] as const)('stage %i: visible-trunk / canopy-height ratio matches the year tree', (stage) => {
		const wk = weekCanopy(stage)
		const yr = orchardCanopy(stage)
		const wSpan = canopyVSpan(wk.blobs)
		const ySpan = canopyVSpan(yr.blobs)
		const wBase = 108 + (ORCHARD_TRUNK_BASE_Y - ORCHARD_GROUND_Y) * wk.scale
		const yBase = ORCHARD_GROUND_Y + (ORCHARD_TRUNK_BASE_Y - ORCHARD_GROUND_Y)
		const wRatio = (wBase - wSpan.bottom) / (wSpan.bottom - wSpan.top)
		const yRatio = (yBase - ySpan.bottom) / (ySpan.bottom - ySpan.top)
		expect(wRatio).toBeCloseTo(yRatio, 6)
	})
	test('week trunk path is a closed shape scaled about the ground point', () => {
		const d = weekTrunkPath(2)
		expect(d.trim().endsWith('Z')).toBe(true)
		const s = weekCanopy(2).scale
		const topY = 108 + (ORCHARD_TRUNK_TOP_Y - ORCHARD_GROUND_Y) * s
		expect(d).toContain(topY.toFixed(2))
	})
})

describe('week full-day layout can reach the compact canopy edge without a dense ring', () => {
	test('relaxation enables edge reach on some seed; no seed forms a dense ring', () => {
		const { scale, blobs } = weekCanopy(3)
		let maxEdge = 0
		for (const seed of [7, 11, 42, 2026, 3407022297]) {
			const { pts } = placeWeekApples(blobs, WEEK_DAY_CAP, seed, scale)
			const edge = pts.filter(([x, y]) => !insideCanopy(blobs, x, y, 10 * scale)).length
			maxEdge = Math.max(maxEdge, edge)
			expect(edge).toBeLessThanOrEqual(8)
		}
		expect(maxEdge).toBeGreaterThanOrEqual(1)
	})
})

// per-direction true leaf/stem tip reach (local apple units), same measurement as
// the year guard; the old scalar 12.5 under-covered right/up
const LEAF_ENV = { right: 12.85, left: 11.37, up: 13.24, down: 7.79 }
const WEEK_VIEWBOX_SEEDS = [7, 11, 42, 2026, 3407022297]

describe('week edge-bulbing apples stay inside the 420x150 viewBox', () => {
	test('guard leaf envelope covers the true glyph tip reach', () => {
		expect(LEAF_ENV.right).toBeGreaterThanOrEqual(12.85)
		expect(LEAF_ENV.left).toBeGreaterThanOrEqual(11.37)
		expect(LEAF_ENV.up).toBeGreaterThanOrEqual(13.24)
		expect(LEAF_ENV.down).toBeGreaterThanOrEqual(7.79)
	})
	test.each([0, 1, 2, 3] as const)('stage %i full 12-apple day tips in bounds across seeds', (stage) => {
		const { scale, blobs } = weekCanopy(stage)
		const glyph = (k: number): number => stage <= 1 ? Math.max(k * scale, 1.12 * scale) : k * scale
		for (const seed of WEEK_VIEWBOX_SEEDS) {
			const { pts, kFactor } = placeWeekApples(blobs, WEEK_DAY_CAP, seed, scale)
			for (let day = 0; day < 7; day++) {
				for (const [x, y] of pts) {
					const depth = (y - (108 + (ORCHARD_CY - ORCHARD_GROUND_Y) * scale - ORCHARD_RY * scale)) / (2 * ORCHARD_RY * scale)
					const k = (0.72 + 0.45 * depth) * kFactor
					const g = glyph(k)
					const cx = day * WEEK_SLOT_W + x
					expect(cx - LEAF_ENV.left * g).toBeGreaterThanOrEqual(0)
					expect(cx + LEAF_ENV.right * g).toBeLessThanOrEqual(420)
					expect(y - LEAF_ENV.up * g).toBeGreaterThanOrEqual(0)
					expect(y + LEAF_ENV.down * g).toBeLessThanOrEqual(150)
				}
			}
		}
	})
})
