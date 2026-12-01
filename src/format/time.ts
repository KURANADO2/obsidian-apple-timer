function pad(n: number): string {
	return n < 10 ? `0${n}` : String(n)
}

/** local-timezone `YYYY-MM-DD HH:mm` — human-facing text (dialogs, docs) */
export function formatDateTime(ms: number): string {
	const d = new Date(ms)
	return (
		`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
		+ `${pad(d.getHours())}:${pad(d.getMinutes())}`
	)
}

/**
 * local-timezone `YYYY-MM-DDTHH:mm` — record-line variant. Live dataview
 * testing (spec §8.4 rule 6) showed the space-separated form parses as a
 * plain string; the ISO-T form parses as a datetime.
 */
export function formatRecordDateTime(ms: number): string {
	return formatDateTime(ms).replace(' ', 'T')
}

/** `MM:SS`; minutes are not truncated past 60 (e.g. 75 minutes → `75:00`) */
export function formatClock(ms: number): string {
	const totalSeconds = Math.max(0, Math.floor(ms / 1000))
	const minutes = Math.floor(totalSeconds / 60)
	const seconds = totalSeconds % 60
	return `${pad(minutes)}:${pad(seconds)}`
}

/** local-timezone `YYYY-MM-DD` */
export function dayKey(ms: number): string {
	const d = new Date(ms)
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** parse a local `YYYY-MM-DD HH:mm` or `YYYY-MM-DDTHH:mm` string back to epoch ms */
export function parseDateTime(text: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(text)
	if (!m) return null
	return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime()
}
