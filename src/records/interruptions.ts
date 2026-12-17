import { dayKey } from '../format/time'
import type { StatsBlockParams } from './heatmap'
import type { IndexedRecord } from './index'

/**
 * Interruption stats phase 2 (design 2026-12-17). Pure model — zero obsidian
 * imports. Feeds on SessionRecord.interruptionNotes via RecordIndex; the view
 * (src/ui/interruptionsBlock.ts) renders the model, chips reuse buildRecentReasons.
 */

/** grouping key for free-text reasons: trim + lowercase + collapse whitespace
 * (incl. full-width space U+3000). Never rewrites stored text — grouping only. */
export function normalizeReason(text: string): string {
	return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

export interface ReasonChip {
	/** most frequent original variant in the group (tie → most recently used) */
	label: string
	count: number
	lastUsedMs: number
}

interface ReasonGroup {
	count: number
	lastUsedMs: number
	variants: Map<string, { count: number; lastUsedMs: number }>
}

function tally(groups: Map<string, ReasonGroup>, text: string, atMs: number): void {
	const key = normalizeReason(text)
	if (key === '') return
	let g = groups.get(key)
	if (g === undefined) {
		g = { count: 0, lastUsedMs: -Infinity, variants: new Map() }
		groups.set(key, g)
	}
	g.count++
	if (atMs > g.lastUsedMs) g.lastUsedMs = atMs
	const v = g.variants.get(text) ?? { count: 0, lastUsedMs: -Infinity }
	v.count++
	if (atMs > v.lastUsedMs) v.lastUsedMs = atMs
	g.variants.set(text, v)
}

/** display label = most frequent variant (tie → most recent) */
function groupLabel(g: ReasonGroup): string {
	let label = ''
	let bestCount = -1
	let bestLast = -Infinity
	for (const [text, v] of g.variants) {
		if (v.count > bestCount || (v.count === bestCount && v.lastUsedMs > bestLast)) {
			label = text
			bestCount = v.count
			bestLast = v.lastUsedMs
		}
	}
	return label
}

function byCountThenRecency(a: ReasonGroup, b: ReasonGroup): number {
	return b.count - a.count || b.lastUsedMs - a.lastUsedMs
}

/** Recent-reason chips for the quick-note row: whole history (not range-bound),
 * normalized grouping, top `limit` by count then recency. Empty-text notes excluded. */
export function buildRecentReasons(records: readonly IndexedRecord[], limit = 5): ReasonChip[] {
	const groups = new Map<string, ReasonGroup>()
	for (const r of records) {
		for (const n of r.interruptionNotes ?? []) tally(groups, n.text, n.atMs)
	}
	return [...groups.values()]
		.sort(byCountThenRecency)
		.slice(0, limit)
		.map((g) => ({ label: groupLabel(g), count: g.count, lastUsedMs: g.lastUsedMs }))
}

/** notes in range before the headline verdict is shown; the ranking bars always
 * render regardless (design 2026-12-17 §10, user refinement 2026-12-17) */
export const INTERRUPTIONS_THRESHOLD = 20

export interface RankingRow {
	label: string
	count: number
}

export interface InterruptionsModel {
	empty: boolean
	/** totalNotes reached the verdict threshold; gates the headline only, not the ranking */
	ready: boolean
	/** notes still needed for the verdict; 0 once ready */
	remaining: number
	totalNotes: number
	summaryText: string
	headline: string
	/** top 5 reasons by count then recency; empty when no typed reasons */
	ranking: RankingRow[]
	/** aggregated count of reasons ranked 6th+; null when none */
	other: { count: number } | null
	/** 24 local-hour buckets of note atMs */
	hours: number[]
	/** busiest hour (tie → earliest); null when empty */
	peakHour: number | null
	split: { internal: number; external: number; unclassified: number }
	warnings: string[]
}

/**
 * Interruption stats model (design 2026-12-17 §4–5). Notes-only: reads
 * interruptionNotes, never the interruptions count field (skipped notes have no
 * reason/instant to attribute). A note belongs to the local day of its atMs
 * (midnight-crossing sessions attribute to the actual day), windowed like the
 * heatmap via Date-component arithmetic (DST-safe). No author/status/kind filter:
 * notes structurally exist only on local focus rows, abandoned included.
 */
export function buildInterruptionsModel(
	params: StatsBlockParams,
	records: readonly IndexedRecord[],
	nowMs: number
): InterruptionsModel {
	const now = new Date(nowMs)
	const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (params.rangeDays - 1))
	const startKey = dayKey(start.getTime())
	const todayKey = dayKey(nowMs)

	const hours = new Array<number>(24).fill(0)
	const split = { internal: 0, external: 0, unclassified: 0 }
	const groups = new Map<string, ReasonGroup>()
	let totalNotes = 0
	for (const r of records) {
		for (const n of r.interruptionNotes ?? []) {
			const k = dayKey(n.atMs)
			if (k < startKey || k > todayKey) continue
			totalNotes++
			hours[new Date(n.atMs).getHours()]++
			if (n.type === 'internal') split.internal++
			else if (n.type === 'external') split.external++
			else split.unclassified++
			tally(groups, n.text, n.atMs)
		}
	}

	const empty = totalNotes === 0
	const ready = totalNotes >= INTERRUPTIONS_THRESHOLD
	const remaining = ready ? 0 : INTERRUPTIONS_THRESHOLD - totalNotes

	let peakHour: number | null = null
	if (!empty) {
		let best = -1
		for (let h = 0; h < 24; h++) {
			if (hours[h] > best) {
				best = hours[h]
				peakHour = h
			}
		}
	}

	const sorted = [...groups.values()].sort(byCountThenRecency)
	const ranking: RankingRow[] = sorted.slice(0, 5).map((g) => ({ label: groupLabel(g), count: g.count }))
	const restCount = sorted.slice(5).reduce((sum, g) => sum + g.count, 0)
	const other = restCount > 0 ? { count: restCount } : null

	const dayWord = params.rangeDays === 1 ? 'day' : 'days'
	const noteWord = totalNotes === 1 ? 'note' : 'notes'
	const summaryText = `Last ${params.rangeDays} ${dayWord} · ${totalNotes} ${noteWord}`

	const hh = peakHour === null ? '' : String(peakHour).padStart(2, '0')
	const peakCount = peakHour === null ? 0 : hours[peakHour]
	let headline: string
	if (empty) {
		headline = 'No interruption notes in this range'
	} else if (!ready) {
		// ranking bars still render below; only the confident verdict is gated
		headline = `Verdict unlocks at ${INTERRUPTIONS_THRESHOLD} notes — ${remaining} to go`
	} else if (ranking.length > 0) {
		headline = `${ranking[0].label} interrupts you most (${ranking[0].count}×) · peak hour ${hh}:00 (${peakCount}×)`
	} else {
		headline = `Peak hour ${hh}:00 (${peakCount}×) · no typed reasons yet — jot a few to unlock the ranking`
	}

	return { empty, ready, remaining, totalNotes, summaryText, headline, ranking, other, hours, peakHour, split, warnings: [...params.warnings] }
}