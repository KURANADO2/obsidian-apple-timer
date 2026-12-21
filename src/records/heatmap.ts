/**
 * Pure model of the `apple-stats` code block (apple-stats design §5–§6):
 * parameter parsing and the heatmap grid. Zero obsidian imports — the DOM
 * renderer lives in src/ui/statsBlock.ts and consumes these shapes.
 */
import { dayKey } from '../format/time'
import { isOwnDoneFocus } from './stats'
import type { IndexedRecord } from './index'
import type { Settings } from '../settings'

export interface StatsBlockParams {
	/** normalized lowercase; 'heatmap' (default), 'orchard' or 'week'; unknown values fall back to heatmap with a warning */
	view: string
	rangeDays: number
	/** orchard: the calendar year to render; defaults to the current local year; ignored by week */
	year: number
	/** `range: year` (heatmap only): render the current calendar year Jan 1–Dec 31,
	 * future days as empty cells; rolls over with the render-time year. Absent otherwise */
	calendarYear?: boolean
	warnings: string[]
}

const DEFAULT_RANGE_DAYS = 90
const MAX_RANGE_DAYS = 730
const MIN_YEAR = 1970
const MAX_YEAR = 2100
const LINE_RE = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/
const RANGE_RE = /^(\d+)(d|w)?$/
const YEAR_RE = /^\d{4}$/

/**
 * Lenient `key: value` line parsing (design §5): unknown keys and garbage
 * lines produce user-visible warnings but never throw — an existing block in
 * someone's note must keep rendering after any plugin update.
 */
export function parseStatsBlockParams(source: string): StatsBlockParams {
	const warnings: string[] = []
	const defaultYear = new Date().getFullYear()
	let view = 'heatmap'
	let rangeDays = DEFAULT_RANGE_DAYS
	let year = defaultYear
	let rangePresent = false
	let yearPresent = false
	let yearRangeRequested = false

	for (const rawLine of source.split(/\r?\n/)) {
		const line = rawLine.trim()
		if (line === '') continue
		const m = LINE_RE.exec(line)
		if (!m) {
			warnings.push(`Unrecognized line "${line}" — ignored`)
			continue
		}
		const key = m[1].toLowerCase()
		const value = m[2].trim().toLowerCase()
		if (key === 'view') {
			if (value === 'heatmap' || value === 'orchard' || value === 'week' || value === 'calibration' || value === 'interruptions') {
				view = value
			} else {
				if (value !== '') warnings.push(`Unknown view "${value}" — showing the heatmap`)
				view = 'heatmap'
			}
		} else if (key === 'range') {
			// apple-stats①: an empty value is an unconfigured key — fall back
			// silently, exactly like an empty `view:` (no "Invalid range" noise,
			// and it does not count as present for the orchard/week ignore-warning)
			if (value === '') continue
			rangePresent = true
			// `range: year` — the current calendar year, heatmap only (2026-12-21)
			if (value === 'year') {
				yearRangeRequested = true
				continue
			}
			const r = RANGE_RE.exec(value)
			const n = r ? Number(r[1]) : 0
			if (!r || n === 0) {
				rangeDays = DEFAULT_RANGE_DAYS
				warnings.push(`Invalid range "${value}" — using the default of ${DEFAULT_RANGE_DAYS} days`)
				continue
			}
			const days = n * (r[2] === 'w' ? 7 : 1)
			if (days > MAX_RANGE_DAYS) {
				rangeDays = MAX_RANGE_DAYS
				warnings.push(`Range capped at ${MAX_RANGE_DAYS} days`)
			} else {
				rangeDays = days
			}
		} else if (key === 'year') {
			// apple-stats①: empty value = unconfigured, silent default (matches view/range)
			if (value === '') continue
			yearPresent = true
			const y = Number(value)
			if (YEAR_RE.test(value) && y >= MIN_YEAR && y <= MAX_YEAR) {
				year = y
			} else {
				year = defaultYear
				warnings.push(`Invalid year "${value}" — using ${defaultYear}`)
			}
		} else {
			warnings.push(`Unknown option "${key}" — ignored`)
		}
	}
	if (view === 'orchard' && rangePresent) {
		warnings.push('range ignored for orchard — the orchard renders a whole year')
	}
	if (view === 'week') {
		if (rangePresent) warnings.push('range ignored for week')
		if (yearPresent) warnings.push('year ignored for week')
	}
	if (view === 'calibration') {
		if (rangePresent) warnings.push('range ignored for calibration')
		if (yearPresent) warnings.push('year ignored for calibration')
	}
	if (view === 'interruptions') {
		// view-aware default: recent behavior window, tighter than the heatmap's 90
		if (yearRangeRequested) {
			rangeDays = 30
			warnings.push('range: year applies to the heatmap only — using the default of 30 days')
		} else if (!rangePresent) {
			rangeDays = 30
		}
		if (yearPresent) warnings.push('year ignored for interruptions')
	}
	const result: StatsBlockParams = { view, rangeDays, year, warnings }
	if (view === 'heatmap' && yearRangeRequested) result.calendarYear = true
	return result
}

// ---- heatmap model (design §6, §8.1) ----

export type HeatmapSettings = Pick<Settings, 'focusMinutes' | 'author'>

export interface HeatmapCell {
	/** local midnight of the cell's day; null for out-of-range filler */
	dateMs: number | null
	dayKey: string | null
	count: number
	minutes: number
	/** 0 = no sessions; 1..4 = ceil(minutes / focusMinutes), capped */
	level: number
	inRange: boolean
	/** first provenance file holding this day's records — click fallback (design §8.3) */
	sourcePath: string | null
}

export interface MonthLabel {
	weekIndex: number
	label: string
}

export interface HeatmapModel {
	/** Monday-first weeks of exactly 7 cells; leading/trailing out cells pad the rectangle */
	weeks: HeatmapCell[][]
	monthLabels: MonthLabel[]
	summaryText: string
	warnings: string[]
	empty: boolean
}

/** fixed English month names — never toLocaleString, so CI renders the same in every locale */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function outCell(): HeatmapCell {
	return { dateMs: null, dayKey: null, count: 0, minutes: 0, level: 0, inRange: false, sourcePath: null }
}

/** `45m` / `1h` / `1h 30m` (design §6.6) */
export function formatHeatmapTotal(minutes: number): string {
	const h = Math.floor(minutes / 60)
	const rem = minutes % 60
	if (h === 0) return `${minutes}m`
	if (rem === 0) return `${h}h`
	return `${h}h ${rem}m`
}

/** native title-attribute tooltip; out cells get none */
export function heatmapCellTooltip(cell: HeatmapCell): string | null {
	if (!cell.inRange || cell.dayKey === null) return null
	if (cell.count > 0) return `${cell.dayKey} · 🍎 ${cell.count} · ${cell.minutes} min`
	return `${cell.dayKey} · no sessions`
}

/**
 * Aggregate own done focus records (isOwnDoneFocus — the same predicate the
 * panel's today summary uses, design §6.4) into a Monday-first week grid
 * ending at today. Day arithmetic goes through Date component normalization,
 * never raw ±86400000, so DST transitions keep local midnights correct.
 */
export function buildHeatmapModel(
	params: StatsBlockParams,
	records: readonly IndexedRecord[],
	settings: HeatmapSettings,
	nowMs: number
): HeatmapModel {
	const now = new Date(nowMs)
	const todayKey = dayKey(nowMs)
	const calendarYear = params.calendarYear === true
	const renderYear = now.getFullYear()
	const start = calendarYear
		? new Date(renderYear, 0, 1)
		: new Date(now.getFullYear(), now.getMonth(), now.getDate() - (params.rangeDays - 1))
	const isLeap = (renderYear % 4 === 0 && renderYear % 100 !== 0) || renderYear % 400 === 0
	const totalDays = calendarYear ? (isLeap ? 366 : 365) : params.rangeDays
	const startKey = dayKey(start.getTime())
	// corrupt data.json (0/NaN/negative) must never produce NaN levels
	const per = Number.isFinite(settings.focusMinutes) && settings.focusMinutes > 0
		? settings.focusMinutes
		: 25

	// bucket by local day — YYYY-MM-DD keys compare lexicographically in time order
	const buckets = new Map<string, { count: number; minutes: number; sourcePath: string }>()
	let totalCount = 0
	let totalMinutes = 0
	for (const r of records) {
		if (!isOwnDoneFocus(r, settings.author)) continue
		const k = dayKey(r.startMs)
		if (k < startKey || k > todayKey) continue
		const b = buckets.get(k)
		if (b) {
			b.count++
			b.minutes += r.durationMinutes
		} else {
			buckets.set(k, { count: 1, minutes: r.durationMinutes, sourcePath: r.sourcePath })
		}
		totalCount++
		totalMinutes += r.durationMinutes
	}

	// grid: leading pad aligns the start day to Monday ((getDay()+6)%7),
	// trailing pad completes the final week to a rectangle
	const leadPad = (start.getDay() + 6) % 7
	const cells: HeatmapCell[] = []
	for (let i = 0; i < leadPad; i++) cells.push(outCell())
	const sy = start.getFullYear()
	const sm = start.getMonth()
	const sd = start.getDate()
	for (let i = 0; i < totalDays; i++) {
		const dateMs = new Date(sy, sm, sd + i).getTime()
		const k = dayKey(dateMs)
		// calendar-year mode: future days stay empty filler, like the year orchard
		if (calendarYear && k > todayKey) {
			cells.push(outCell())
			continue
		}
		const b = buckets.get(k)
		const minutes = b?.minutes ?? 0
		cells.push({
			dateMs,
			dayKey: k,
			count: b?.count ?? 0,
			minutes,
			level: minutes === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(minutes / per))),
			inRange: true,
			sourcePath: b?.sourcePath ?? null,
		})
	}
	while (cells.length % 7 !== 0) cells.push(outCell())
	const weeks: HeatmapCell[][] = []
	for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))

	// month labels (design §8.1): a week containing the 1st labels that month;
	// otherwise the week's first in-range day; emitted only on change
	const monthLabels: MonthLabel[] = []
	let lastLabel: string | null = null
	for (let w = 0; w < weeks.length; w++) {
		const week = weeks[w]
		const firstInRange = week.find((c) => c.inRange && c.dateMs !== null)
		if (!firstInRange || firstInRange.dateMs === null) continue
		const firstOfMonth = week.find(
			(c) => c.inRange && c.dateMs !== null && new Date(c.dateMs).getDate() === 1
		)
		const ref = firstOfMonth ?? firstInRange
		if (ref.dateMs === null) continue
		const label = MONTHS[new Date(ref.dateMs).getMonth()]
		if (lastLabel === null || label !== lastLabel) {
			monthLabels.push({ weekIndex: w, label })
			lastLabel = label
		}
	}

	const dayWord = params.rangeDays === 1 ? 'day' : 'days'
	const summaryText = calendarYear
		? `${renderYear} · ${totalCount} 🍎 · ${formatHeatmapTotal(totalMinutes)}`
		: `Last ${params.rangeDays} ${dayWord} · ${totalCount} 🍎 · ${formatHeatmapTotal(totalMinutes)}`
	return { weeks, monthLabels, summaryText, warnings: [...params.warnings], empty: totalCount === 0 }
}
