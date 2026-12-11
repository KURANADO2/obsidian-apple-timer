/**
 * Pure model of the `apple-stats` code block (apple-stats design §5–§6):
 * parameter parsing and the heatmap grid. Zero obsidian imports — the DOM
 * renderer lives in src/ui/statsBlock.ts and consumes these shapes.
 */

export interface StatsBlockParams {
	/** normalized lowercase; v1 only ever yields 'heatmap' (unknown values fall back with a warning) */
	view: string
	rangeDays: number
	warnings: string[]
}

const DEFAULT_RANGE_DAYS = 90
const MAX_RANGE_DAYS = 730
const LINE_RE = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/
const RANGE_RE = /^(\d+)(d|w)?$/

/**
 * Lenient `key: value` line parsing (design §5): unknown keys and garbage
 * lines produce user-visible warnings but never throw — an existing block in
 * someone's note must keep rendering after any plugin update.
 */
export function parseStatsBlockParams(source: string): StatsBlockParams {
	const warnings: string[] = []
	let view = 'heatmap'
	let rangeDays = DEFAULT_RANGE_DAYS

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
			if (value !== '' && value !== 'heatmap') {
				warnings.push(`Unknown view "${value}" — showing the heatmap`)
			}
			view = 'heatmap'
		} else if (key === 'range') {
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
		} else {
			warnings.push(`Unknown option "${key}" — ignored`)
		}
	}
	return { view, rangeDays, warnings }
}
