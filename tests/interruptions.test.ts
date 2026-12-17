import { describe, expect, test } from 'vitest'
import { normalizeReason, buildRecentReasons } from '../src/records/interruptions'
import type { IndexedRecord } from '../src/records/index'
import type { InterruptionNote } from '../src/types'

function at(day: number, hour = 10, minute = 0): number { return new Date(2026, 11, day, hour, minute).getTime() }
function irec(over: Partial<IndexedRecord> = {}): IndexedRecord {
	return {
		kind: 'focus', title: '', startMs: at(11), endMs: at(11) + 25 * 60_000, durationMinutes: 25,
		status: 'done', interruptions: 0, taskPath: null, taskBlockId: null, author: '', sourcePath: 'Apple/2026-12.md', ...over,
	}
}
function note(text: string, type: 'internal' | 'external' | null, atMs: number): InterruptionNote { return { text, type, atMs } }

describe('normalizeReason', () => {
	test('trim + lowercase + collapse whitespace (incl full-width space)', () => {
		expect(normalizeReason('  Slack  ')).toBe('slack')
		expect(normalizeReason('刷了会儿\tSlack')).toBe('刷了会儿 slack')
		expect(normalizeReason('Slack　找我')).toBe('slack 找我')
		expect(normalizeReason('   ')).toBe('')
	})
})

describe('buildRecentReasons', () => {
	test('groups case variants, label = most frequent variant (tie → most recent)', () => {
		const recs = [irec({ interruptionNotes: [note('Slack', 'external', at(11, 9)), note('slack', 'internal', at(11, 10)), note('取快递', null, at(11, 11))] })]
		const chips = buildRecentReasons(recs)
		expect(chips[0]).toEqual({ label: 'slack', count: 2, lastUsedMs: at(11, 10) })
		expect(chips[1].label).toBe('取快递')
	})
	test('limit 5; empty-text notes excluded', () => {
		const notes = ['a', 'b', 'c', 'd', 'e', 'f'].map((s, i) => note(s, null, at(11, 9 + i)))
		expect(buildRecentReasons([irec({ interruptionNotes: notes })])).toHaveLength(5)
		expect(buildRecentReasons([irec({ interruptionNotes: [note('', 'external', at(11, 9))] })])).toEqual([])
	})
	test('tie count → most recent first', () => {
		const recs = [irec({ interruptionNotes: [note('old', null, at(11, 9)), note('new', null, at(11, 14))] })]
		expect(buildRecentReasons(recs).map((c) => c.label)).toEqual(['new', 'old'])
	})
})