import { describe, expect, test } from 'vitest'
import { formatRecordLine, parseRecordLines } from '../../src/records/format'
import type { SessionRecord } from '../../src/types'

// Runs ONLY under vitest.dst.config.ts with TZ=America/New_York (see npm test).
// A session crossing a DST switch night: the child line's `at:: HH:mm` must
// rebuild to the next CALENDAR day at that wall time, not start+24h.
function rec(over: Partial<SessionRecord> = {}): SessionRecord {
	return {
		kind: 'focus',
		title: '',
		startMs: 0,
		endMs: 0,
		durationMinutes: 25,
		status: 'done',
		interruptions: 0,
		taskPath: null,
		taskBlockId: null,
		author: '',
		...over,
	}
}

describe('midnight rollover across DST switch nights (America/New_York)', () => {
	test('fall-back night: Oct 31 23:50 EDT → Nov 1 02:30 EST (after the 2am switch)', () => {
		const startMs = new Date(2026, 9, 31, 23, 50).getTime()
		const r = rec({ startMs, endMs: startMs + 160 * 60_000, interruptions: 1 })
		const content = `${formatRecordLine(r)}\n\t- (distraction:: x) (at:: 02:30)\n`
		expect(parseRecordLines(content)[0].interruptionNotes![0].atMs)
			.toBe(new Date(2026, 10, 1, 2, 30).getTime())
	})

	test('spring-forward night: Mar 7 23:50 EST → Mar 8 03:00 EDT (after the 2am switch)', () => {
		const startMs = new Date(2026, 2, 7, 23, 50).getTime()
		const r = rec({ startMs, endMs: startMs + 200 * 60_000, interruptions: 1 })
		const content = `${formatRecordLine(r)}\n\t- (distraction:: x) (at:: 03:00)\n`
		expect(parseRecordLines(content)[0].interruptionNotes![0].atMs)
			.toBe(new Date(2026, 2, 8, 3, 0).getTime())
	})
})