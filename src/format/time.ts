function pad(n: number): string {
	return n < 10 ? `0${n}` : String(n)
}

/** local-timezone `YYYY-MM-DD HH:mm` — record lines and human-facing text */
export function formatDateTime(ms: number): string {
	const d = new Date(ms)
	return (
		`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
		+ `${pad(d.getHours())}:${pad(d.getMinutes())}`
	)
}

/**
 * local-timezone `HH:mm` — the interruption child line's `at` field. Deliberately
 * a plain string, not a date object: the child hangs under a dated record line,
 * and time-of-day grouping (phase 2) works on the string directly.
 */
export function formatTimeOfDay(ms: number): string {
	const d = new Date(ms)
	return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * local-timezone `YYYY-MM-DDTHH:mm:ss±HH:mm` — the timezone-aware record line
 * timestamp (design §5.7). Offset zero renders `+00:00`, never `Z`.
 */
export function formatDateTimeOffset(ms: number): string {
	const d = new Date(ms)
	const offsetMin = -d.getTimezoneOffset()
	const sign = offsetMin < 0 ? '-' : '+'
	const abs = Math.abs(offsetMin)
	return (
		`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
		+ `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
		+ `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
	)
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

/**
 * parse a record timestamp back to epoch ms.
 * New form: `YYYY-MM-DDTHH:mm:ss±HH:mm` or `...Z` (hand-computed via Date.UTC —
 * never delegated to V8's lenient parser). Legacy forms without an offset
 * (`YYYY-MM-DD HH:mm` / `YYYY-MM-DDTHH:mm`) stay local-timezone. Shapes dataview
 * refuses to parse (offset without seconds, space-separated offset) are
 * rejected too (design §3.1).
 */
export function parseDateTime(text: string): number | null {
	const zoned =
		/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})([+-])(\d{2}):(\d{2})$/.exec(text)
		?? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/.exec(text)
	if (zoned) {
		const utc = Date.UTC(
			Number(zoned[1]), Number(zoned[2]) - 1, Number(zoned[3]),
			Number(zoned[4]), Number(zoned[5]), Number(zoned[6])
		)
		const sign: string | undefined = zoned[7]
		if (sign === undefined) return utc // Z form
		const offsetMs = (Number(zoned[8]) * 60 + Number(zoned[9])) * 60_000
		return utc + (sign === '-' ? offsetMs : -offsetMs)
	}
	const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(text)
	if (!m) return null
	return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime()
}
