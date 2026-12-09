import { dayKey } from '../format/time'
import type { SessionRecord } from '../types'

/** count and total minutes of `done` FOCUS records that started on the same
 *  local day as nowMs — break rows (🍏) never count toward the focus summary.
 *  Rule A (design §5.5): with peer-copied rows sharing the log file, only
 *  unsigned legacy rows and rows carrying `ownAuthor` count toward my today
 *  summary; a peer's copied rows carry their own author and stay out. */
export function todayStats(
	records: SessionRecord[],
	nowMs: number,
	ownAuthor = ''
): { count: number; minutes: number } {
	const key = dayKey(nowMs)
	let count = 0
	let minutes = 0
	for (const r of records) {
		if (r.author !== '' && r.author !== ownAuthor) continue
		if (r.kind === 'focus' && r.status === 'done' && dayKey(r.startMs) === key) {
			count++
			minutes += r.durationMinutes
		}
	}
	return { count, minutes }
}
