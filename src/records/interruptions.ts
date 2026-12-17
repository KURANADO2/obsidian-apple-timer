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