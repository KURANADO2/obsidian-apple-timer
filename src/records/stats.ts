import { dayKey } from '../format/time'
import type { SessionRecord } from '../types'

/** count and total minutes of `done` FOCUS records that started on the same
 *  local day as nowMs — break rows (🍏) never count toward the focus summary */
export function todayStats(records: SessionRecord[], nowMs: number): { count: number; minutes: number } {
	const key = dayKey(nowMs)
	let count = 0
	let minutes = 0
	for (const r of records) {
		if (r.kind === 'focus' && r.status === 'done' && dayKey(r.startMs) === key) {
			count++
			minutes += r.durationMinutes
		}
	}
	return { count, minutes }
}
