import { expect, test } from 'vitest'
import { buildInterruptionsModel } from '../../src/records/interruptions'
import type { IndexedRecord } from '../../src/records/index'

// Runs ONLY under vitest.dst.config.ts with TZ=America/New_York (see npm test).
// A note on the DST fall-back day buckets by its LOCAL wall hour, and attributes
// to the local calendar day of atMs — not start+24h, not a UTC hour.
test('DST fall-back day note buckets by local wall hour', () => {
	const startMs = new Date(2026, 9, 31, 23, 50).getTime()
	const atMs = new Date(2026, 10, 1, 2, 30).getTime()
	const rec: IndexedRecord = {
		kind: 'focus', title: '', startMs, endMs: startMs + 160 * 60_000, durationMinutes: 25,
		status: 'done', interruptions: 1, taskPath: null, taskBlockId: null, author: '', sourcePath: 'Apple/x.md',
		interruptionNotes: [{ text: 'x', type: null, atMs }],
	}
	const NOW = new Date(2026, 10, 1, 12, 0).getTime()
	const m = buildInterruptionsModel({ view: 'interruptions', rangeDays: 30, year: 2026, warnings: [] }, [rec], NOW)
	expect(m.totalNotes).toBe(1)
	expect(m.hours[2]).toBe(1)
})