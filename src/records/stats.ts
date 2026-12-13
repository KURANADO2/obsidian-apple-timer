import { dayKey } from '../format/time'
import type { SessionRecord } from '../types'

/**
 * Shared "counts toward my focus summary" predicate (apple-stats design §6.4):
 * `done` FOCUS rows only — break rows (🍏) never count — under Rule A
 * (design §5.5): with peer-copied rows sharing the log file, only unsigned
 * legacy rows and rows carrying `ownAuthor` are mine; a peer's copied rows
 * carry their own author and stay out. todayStats and the apple-stats heatmap
 * aggregate through this one function, so the panel's today summary and the
 * heatmap can never drift apart on which rows count.
 */
export function isOwnDoneFocus(r: SessionRecord, ownAuthor: string): boolean {
	return r.kind === 'focus' && r.status === 'done' && (r.author === '' || r.author === ownAuthor)
}

/**
 * Shared "counts as my fallen fruit" predicate (orchard design §6.2): the
 * abandoned counterpart of isOwnDoneFocus under the same Rule A author filter.
 * The orchard renders these as fallen fruit on the ground — never as apples,
 * and never shrinking the tree (fallen fruit does not punish).
 */
export function isOwnAbandonedFocus(r: SessionRecord, ownAuthor: string): boolean {
	return r.kind === 'focus' && r.status === 'abandoned' && (r.author === '' || r.author === ownAuthor)
}

/** count and total minutes of my `done` FOCUS records that started on the same
 *  local day as nowMs (see isOwnDoneFocus for the row filter). */
export function todayStats(
	records: SessionRecord[],
	nowMs: number,
	ownAuthor = ''
): { count: number; minutes: number } {
	const key = dayKey(nowMs)
	let count = 0
	let minutes = 0
	for (const r of records) {
		if (isOwnDoneFocus(r, ownAuthor) && dayKey(r.startMs) === key) {
			count++
			minutes += r.durationMinutes
		}
	}
	return { count, minutes }
}
