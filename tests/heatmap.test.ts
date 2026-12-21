import { describe, expect, test } from 'vitest'
import {
	buildHeatmapModel,
	formatHeatmapTotal,
	heatmapCellTooltip,
	parseStatsBlockParams,
} from '../src/records/heatmap'
import type { HeatmapCell, HeatmapModel, HeatmapSettings } from '../src/records/heatmap'
import type { IndexedRecord } from '../src/records/index'

describe('parseStatsBlockParams', () => {
	const CURRENT_YEAR = new Date().getFullYear()

	test('empty source → defaults without warnings', () => {
		expect(parseStatsBlockParams('')).toEqual({ view: 'heatmap', rangeDays: 90, year: CURRENT_YEAR, warnings: [] })
	})

	test('parses view and range, keys case-insensitive', () => {
		const p = parseStatsBlockParams('View: Heatmap\nRange: 90d')
		expect(p.view).toBe('heatmap')
		expect(p.rangeDays).toBe(90)
		expect(p.warnings).toEqual([])
	})

	test('week unit', () => {
		expect(parseStatsBlockParams('range: 12w').rangeDays).toBe(84)
	})

	test('bare number is days', () => {
		expect(parseStatsBlockParams('range: 30').rangeDays).toBe(30)
	})

	test('range above cap clamps with warning', () => {
		const p = parseStatsBlockParams('range: 5000d')
		expect(p.rangeDays).toBe(730)
		expect(p.warnings.some((w) => w.includes('capped'))).toBe(true)
	})

	test.each(['abc', '0d', '-3d'])('invalid range %s falls back with warning', (v) => {
		const p = parseStatsBlockParams(`range: ${v}`)
		expect(p.rangeDays).toBe(90)
		expect(p.warnings.length).toBe(1)
		expect(p.warnings[0]).toContain('Invalid range')
	})

	test('apple-stats①: a bare empty value is silent for view, range and year alike', () => {
		// empty value = unconfigured key, falls back silently (no "Invalid …" noise)
		expect(parseStatsBlockParams('view:')).toEqual({ view: 'heatmap', rangeDays: 90, year: CURRENT_YEAR, warnings: [] })
		expect(parseStatsBlockParams('range:')).toEqual({ view: 'heatmap', rangeDays: 90, year: CURRENT_YEAR, warnings: [] })
		expect(parseStatsBlockParams('view: orchard\nyear:')).toEqual({ view: 'orchard', rangeDays: 90, year: CURRENT_YEAR, warnings: [] })
	})

	test('apple-stats①: an empty range does not count as present for the orchard ignore-warning', () => {
		expect(parseStatsBlockParams('view: orchard\nrange:').warnings).toEqual([])
		expect(parseStatsBlockParams('view: week\nrange:\nyear:').warnings).toEqual([])
	})

	test('unknown view warns, falls back to heatmap', () => {
		const p = parseStatsBlockParams('view: banana')
		expect(p.view).toBe('heatmap')
		expect(p.warnings.length).toBe(1)
		expect(p.warnings[0]).toContain('Unknown view "banana"')
	})

	test('orchard view accepted with explicit year', () => {
		const p = parseStatsBlockParams('view: orchard\nyear: 2025')
		expect(p.view).toBe('orchard')
		expect(p.year).toBe(2025)
		expect(p.warnings).toEqual([])
	})

	test('orchard without year defaults to current local year', () => {
		expect(parseStatsBlockParams('view: orchard').year).toBe(CURRENT_YEAR)
	})

	test.each(['abc', '123', '2200'])('invalid year %s falls back with warning', (v) => {
		const p = parseStatsBlockParams(`view: orchard\nyear: ${v}`)
		expect(p.year).toBe(CURRENT_YEAR)
		expect(p.warnings.some((w) => w.includes('Invalid year'))).toBe(true)
	})

	test('orchard ignores range with a warning', () => {
		const p = parseStatsBlockParams('view: orchard\nrange: 90d')
		expect(p.warnings.some((w) => w.includes('range ignored for orchard'))).toBe(true)
	})

	test('heatmap keeps range and emits no orchard range warning', () => {
		const p = parseStatsBlockParams('view: heatmap\nrange: 90d')
		expect(p.rangeDays).toBe(90)
		expect(p.warnings.some((w) => w.includes('range ignored for orchard'))).toBe(false)
	})

	test('week view accepted without warnings', () => {
		const p = parseStatsBlockParams('view: week')
		expect(p.view).toBe('week')
		expect(p.warnings).toEqual([])
	})

	test('week ignores range with a warning', () => {
		const p = parseStatsBlockParams('view: week\nrange: 90d')
		expect(p.view).toBe('week')
		expect(p.warnings).toContain('range ignored for week')
	})

	test('week ignores year with a warning', () => {
		const p = parseStatsBlockParams('view: week\nyear: 2025')
		expect(p.view).toBe('week')
		expect(p.warnings).toContain('year ignored for week')
	})

	test('week with both range and year warns for each', () => {
		const p = parseStatsBlockParams('view: week\nrange: 90d\nyear: 2025')
		expect(p.warnings).toContain('range ignored for week')
		expect(p.warnings).toContain('year ignored for week')
	})

	test('calibration view accepted without warnings', () => {
		const p = parseStatsBlockParams('view: calibration')
		expect(p.view).toBe('calibration')
		expect(p.warnings).toEqual([])
	})

	test('calibration ignores range with a warning', () => {
		const p = parseStatsBlockParams('view: calibration\nrange: 90d')
		expect(p.view).toBe('calibration')
		expect(p.warnings).toContain('range ignored for calibration')
	})

	test('calibration ignores year with a warning', () => {
		const p = parseStatsBlockParams('view: calibration\nyear: 2025')
		expect(p.view).toBe('calibration')
		expect(p.warnings).toContain('year ignored for calibration')
	})

	test('heatmap range regression: rangeDays kept, no week warnings', () => {
		const p = parseStatsBlockParams('view: heatmap\nrange: 90d')
		expect(p.rangeDays).toBe(90)
		expect(p.warnings.some((w) => w.includes('ignored for week'))).toBe(false)
	})

	test('orchard range regression: orchard warning kept, no week warnings', () => {
		const p = parseStatsBlockParams('view: orchard\nrange: 90d')
		expect(p.warnings).toContain('range ignored for orchard — the orchard renders a whole year')
		expect(p.warnings.some((w) => w.includes('ignored for week'))).toBe(false)
	})

	test('unknown key warns', () => {
		expect(parseStatsBlockParams('color: red').warnings[0]).toContain('Unknown option "color"')
	})

	test('unrecognized line warns without throwing', () => {
		expect(parseStatsBlockParams(']]garbage[[').warnings[0]).toContain('Unrecognized line')
	})

	test('duplicate keys: last wins', () => {
		expect(parseStatsBlockParams('range: 10d\nrange: 20d').rangeDays).toBe(20)
	})

	test('interruptions view accepted without warnings', () => {
		expect(parseStatsBlockParams('view: interruptions')).toEqual({ view: 'interruptions', rangeDays: 30, year: CURRENT_YEAR, warnings: [] })
	})
	test('interruptions explicit range overrides the 30 default', () => {
		expect(parseStatsBlockParams('view: interruptions\nrange: 7d').rangeDays).toBe(7)
	})
	test('interruptions ignores year with a warning', () => {
		const p = parseStatsBlockParams('view: interruptions\nyear: 2025')
		expect(p.warnings).toContain('year ignored for interruptions')
	})
	test('heatmap default range stays 90', () => {
		expect(parseStatsBlockParams('view: heatmap').rangeDays).toBe(90)
	})
	test('range: year requests the current calendar year (heatmap only)', () => {
		const p = parseStatsBlockParams('view: heatmap\nrange: year')
		expect(p.calendarYear).toBe(true)
		expect(p.warnings).toEqual([])
		expect(parseStatsBlockParams('range: YEAR').calendarYear).toBe(true)
	})
	test('range: year on other views keeps defaults and warns', () => {
		const o = parseStatsBlockParams('view: orchard\nrange: year')
		expect(o.calendarYear).toBeUndefined()
		expect(o.warnings).toContain('range ignored for orchard — the orchard renders a whole year')
		const i = parseStatsBlockParams('view: interruptions\nrange: year')
		expect(i.calendarYear).toBeUndefined()
		expect(i.rangeDays).toBe(30)
		expect(i.warnings.join(' ')).toContain('heatmap')
	})
})

// ---- model fixtures: NOW is Friday 2026-12-11 15:00 local ----

const NOW = new Date(2026, 11, 11, 15, 0).getTime()

function at(day: number, hour = 10, minute = 0): number {
	return new Date(2026, 11, day, hour, minute).getTime()
}

function irec(over: Partial<IndexedRecord> = {}): IndexedRecord {
	return {
		kind: 'focus',
		title: '',
		startMs: at(11),
		endMs: at(11) + 25 * 60_000,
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

function model(
	rangeDays: number,
	records: IndexedRecord[] = [],
	settings: Partial<HeatmapSettings> = {},
	warnings: string[] = []
): HeatmapModel {
	return buildHeatmapModel(
		{ view: 'heatmap', rangeDays, year: 2026, warnings },
		records,
		{ focusMinutes: 25, author: '', ...settings },
		NOW
	)
}

function cellOf(m: HeatmapModel, key: string): HeatmapCell {
	const found = m.weeks.flat().find((c) => c.dayKey === key)
	if (!found) throw new Error(`no cell for ${key}`)
	return found
}

describe('buildHeatmapModel', () => {
	test('grid geometry: 7d ending Friday 2026-12-11', () => {
		const m = model(7)
		expect(m.weeks.length).toBe(2)
		for (const w of m.weeks) expect(w.length).toBe(7)
		// 2026-12-05 is a Saturday → Monday-first leading pad = 5
		expect(m.weeks[0].slice(0, 5).every((c) => !c.inRange && c.dateMs === null && c.dayKey === null)).toBe(true)
		expect(m.weeks[0][5]).toMatchObject({ dayKey: '2026-12-05', inRange: true })
		expect(m.weeks[1][4]).toMatchObject({ dayKey: '2026-12-11', inRange: true })
		expect(m.weeks[1][5].inRange).toBe(false)
		expect(m.weeks[1][6].inRange).toBe(false)
		expect(m.weeks.flat().filter((c) => c.inRange).length).toBe(7)
	})

	test('excludes breaks, abandoned and peer rows; includes legacy unsigned rows', () => {
		const m = model(7, [
			irec({ startMs: at(11) }),                                       // counts
			irec({ kind: 'break', startMs: at(11, 12), durationMinutes: 5 }), // never counts
			irec({ status: 'abandoned', startMs: at(11, 13), durationMinutes: 10 }),
			irec({ author: 'peer', startMs: at(11, 14) }),                   // Rule A
		])
		expect(cellOf(m, '2026-12-11')).toMatchObject({ count: 1, minutes: 25 })

		const mine = model(
			7,
			[
				irec({ author: 'me', startMs: at(11) }),
				irec({ author: '', startMs: at(11, 9) }),   // legacy unsigned counts for me
				irec({ author: 'peer', startMs: at(11, 8) }),
			],
			{ author: 'me' }
		)
		expect(cellOf(mine, '2026-12-11').count).toBe(2)
	})

	test('excludes records before range start and in the future', () => {
		const m = model(7, [irec({ startMs: at(1) }), irec({ startMs: at(12) })])
		expect(m.empty).toBe(true)
		expect(m.weeks.flat().filter((c) => c.inRange).every((c) => c.count === 0)).toBe(true)
	})

	test('buckets same-day records, sourcePath from the first', () => {
		const m = model(7, [
			irec({ startMs: at(11, 9), durationMinutes: 25, sourcePath: 'Apple/a.md' }),
			irec({ startMs: at(11, 14), durationMinutes: 25, sourcePath: 'Apple/b.md' }),
		])
		expect(cellOf(m, '2026-12-11')).toMatchObject({
			count: 2,
			minutes: 50,
			level: 2,
			sourcePath: 'Apple/a.md',
		})
	})

	test.each([
		[25, 1],
		[26, 2],
		[75, 3],
		[100, 4],
		[1000, 4],
	])('level boundaries: %i minutes → level %i', (minutes, level) => {
		const m = model(7, [irec({ startMs: at(11), durationMinutes: minutes })])
		expect(cellOf(m, '2026-12-11').level).toBe(level)
	})

	test('fractional focusMinutes (seconds mode)', () => {
		const m = model(7, [irec({ startMs: at(11), durationMinutes: 1 })], { focusMinutes: 5 / 60 })
		expect(cellOf(m, '2026-12-11').level).toBe(4)
	})

	test.each([0, NaN, -1, -25, -0.5])('corrupt focusMinutes %s never yields NaN levels', (fm) => {
		const m = model(7, [irec({ startMs: at(11), durationMinutes: 25 })], { focusMinutes: fm })
		const level = cellOf(m, '2026-12-11').level
		expect(Number.isFinite(level)).toBe(true)
		expect(level).toBeGreaterThanOrEqual(1)
		expect(level).toBeLessThanOrEqual(4)
	})

	test('midnight boundary buckets into adjacent days', () => {
		const m = model(7, [irec({ startMs: at(10, 23, 59) }), irec({ startMs: at(11, 0, 0) })])
		expect(cellOf(m, '2026-12-10').count).toBe(1)
		expect(cellOf(m, '2026-12-11').count).toBe(1)
	})

	test('month labels for 30d ending 2026-12-11', () => {
		const m = model(30)
		expect(m.weeks.length).toBe(5) // start Thu 2026-11-12 → 3 leading + 30 + 2 trailing = 35
		expect(m.monthLabels).toEqual([
			{ weekIndex: 0, label: 'Nov' },
			{ weekIndex: 3, label: 'Dec' },
		])
		expect(m.weeks[3].some((c) => c.dayKey === '2026-12-01')).toBe(true)
	})

	test('summary text', () => {
		const m = model(7, [irec({ startMs: at(9) }), irec({ startMs: at(10) }), irec({ startMs: at(11) })])
		expect(m.summaryText).toBe('Last 7 days · 3 🍎 · 1h 15m')
		expect(model(1).summaryText.startsWith('Last 1 day ·')).toBe(true)
		expect(formatHeatmapTotal(45)).toBe('45m')
		expect(formatHeatmapTotal(60)).toBe('1h')
		expect(formatHeatmapTotal(90)).toBe('1h 30m')
		expect(formatHeatmapTotal(0)).toBe('0m')
	})

	test('empty model keeps full grid', () => {
		const m = model(7)
		expect(m.empty).toBe(true)
		expect(m.summaryText).toContain('0 🍎')
		expect(m.weeks.flat().length).toBe(14)
	})

	test('warnings pass through', () => {
		expect(model(7, [], {}, ['Range capped at 730 days']).warnings).toEqual(['Range capped at 730 days'])
	})
})

describe('heatmapCellTooltip', () => {
	test('counted day, empty day, out cell', () => {
		const m = model(7, [
			irec({ startMs: at(11, 9), durationMinutes: 25 }),
			irec({ startMs: at(11, 14), durationMinutes: 25 }),
		])
		expect(heatmapCellTooltip(cellOf(m, '2026-12-11'))).toBe('2026-12-11 · 🍎 2 · 50 min')
		expect(heatmapCellTooltip(cellOf(m, '2026-12-05'))).toBe('2026-12-05 · no sessions')
		expect(heatmapCellTooltip(m.weeks[0][0])).toBeNull()
	})
})

describe('buildHeatmapModel calendar year (range: year)', () => {
	const yearParams = { view: 'heatmap', rangeDays: 90, year: 2026, warnings: [] as string[], calendarYear: true }
	const ym = (records: IndexedRecord[] = [], nowMs = NOW): HeatmapModel =>
		buildHeatmapModel(yearParams, records, { focusMinutes: 25, author: '' }, nowMs)

	test('grid spans Jan 1 to Dec 31 of the current year; future days are out cells', () => {
		const m = ym()
		const flat = m.weeks.flat()
		// 2026-01-01 is a Thursday → Monday-first leading pad = 3
		expect(m.weeks[0].slice(0, 3).every((c) => !c.inRange)).toBe(true)
		expect(m.weeks[0][3]).toMatchObject({ dayKey: '2026-01-01', inRange: true })
		expect(cellOf(m, '2026-12-11').inRange).toBe(true)
		expect(flat.filter((c) => c.inRange).length).toBe(345) // Jan 1..Dec 11
		expect(flat.some((c) => c.inRange && c.dayKey !== null && c.dayKey > '2026-12-11')).toBe(false)
		expect(m.weeks.length).toBe(53)
	})

	test('summary names the year, not a day count', () => {
		expect(ym().summaryText).toBe('2026 · 0 🍎 · 0m')
	})

	test('counts records from Jan 1 and excludes last year', () => {
		const jan1 = new Date(2026, 0, 1, 10).getTime()
		const lastYear = new Date(2025, 11, 31, 10).getTime()
		const m = ym([irec({ startMs: jan1 }), irec({ startMs: lastYear })])
		expect(cellOf(m, '2026-01-01')).toMatchObject({ count: 1, minutes: 25 })
		expect(m.summaryText).toBe('2026 · 1 🍎 · 25m')
	})

	test('leap year spans 366 days and follows the render-time year', () => {
		const now2028 = new Date(2028, 11, 31, 15).getTime()
		const m = buildHeatmapModel(yearParams, [], { focusMinutes: 25, author: '' }, now2028)
		expect(m.weeks.flat().filter((c) => c.inRange).length).toBe(366)
		expect(m.summaryText).toContain('2028')
	})
})
