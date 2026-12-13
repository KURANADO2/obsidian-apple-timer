import { describe, expect, test } from 'vitest'
import { isOwnAbandonedFocus, isOwnDoneFocus, todayStats } from '../src/records/stats'
import type { SessionRecord } from '../src/types'

function rec(over: Partial<SessionRecord> = {}): SessionRecord {
	return {
		kind: 'focus' as const,
		title: '',
		startMs: new Date(2026, 11, 1, 10, 0).getTime(),
		endMs: new Date(2026, 11, 1, 10, 25).getTime(),
		durationMinutes: 25,
		status: 'done',
		interruptions: 0,
		taskPath: null,
		taskBlockId: null,
		author: '',
		...over,
	}
}

describe('todayStats', () => {
	test('empty list → zeros', () => {
		expect(todayStats([], new Date(2026, 11, 1, 18, 0).getTime())).toEqual({ count: 0, minutes: 0 })
	})

	test('counts only done records started today and sums their minutes', () => {
		const now = new Date(2026, 11, 1, 18, 0).getTime()
		const records = [
			rec({ durationMinutes: 25 }),
			rec({ startMs: new Date(2026, 11, 1, 14, 0).getTime(), durationMinutes: 15 }),
			rec({ status: 'abandoned', durationMinutes: 10 }), // excluded: abandoned
			rec({ startMs: new Date(2026, 10, 30, 23, 0).getTime(), durationMinutes: 50 }), // excluded: yesterday
		]
		expect(todayStats(records, now)).toEqual({ count: 2, minutes: 40 })
	})

	test('break rows never count toward today stats (focus-only summary)', () => {
		const now = new Date(2026, 11, 1, 18, 0).getTime()
		const records = [
			rec({ durationMinutes: 25 }),
			rec({ kind: 'break', durationMinutes: 5 }),
			rec({ kind: 'break', durationMinutes: 15 }),
		]
		expect(todayStats(records, now)).toEqual({ count: 1, minutes: 25 })
	})

	test('a record ending after midnight still counts on its start day', () => {
		const records = [
			rec({
				startMs: new Date(2026, 11, 1, 23, 50).getTime(),
				endMs: new Date(2026, 11, 2, 0, 15).getTime(),
			}),
		]
		expect(todayStats(records, new Date(2026, 11, 1, 23, 59).getTime())).toEqual({ count: 1, minutes: 25 })
		expect(todayStats(records, new Date(2026, 11, 2, 0, 30).getTime())).toEqual({ count: 0, minutes: 0 })
	})
})

describe('todayStats author filter (rule A, design §5.5)', () => {
	const NOW = new Date(2026, 11, 1, 18, 0).getTime()
	const mine = rec({ author: 'jing', startMs: new Date(2026, 11, 1, 11, 36).getTime() })
	const peer = rec({ author: 'xiaoming', startMs: new Date(2026, 11, 1, 12, 10).getTime() })
	const legacyNoAuthor = rec({ author: '', startMs: new Date(2026, 11, 1, 9, 0).getTime(), durationMinutes: 15 })

	test('own-author and unsigned legacy rows count; peer rows do not', () => {
		expect(todayStats([mine, peer, legacyNoAuthor], NOW, 'jing')).toEqual({ count: 2, minutes: 25 + 15 })
	})

	test('empty ownAuthor counts only unsigned rows', () => {
		expect(todayStats([mine, peer], NOW, '')).toEqual({ count: 0, minutes: 0 })
		expect(todayStats([legacyNoAuthor], NOW, '')).toEqual({ count: 1, minutes: 15 })
	})
})

describe('isOwnDoneFocus', () => {
	test('own and legacy unsigned done focus rows count; everything else does not', () => {
		expect(isOwnDoneFocus(rec(), '')).toBe(true)                       // legacy 空 author
		expect(isOwnDoneFocus(rec({ author: 'me' }), 'me')).toBe(true)
		expect(isOwnDoneFocus(rec({ author: 'peer' }), 'me')).toBe(false)  // 规则 A：peer 行不计
		expect(isOwnDoneFocus(rec({ kind: 'break' }), '')).toBe(false)
		expect(isOwnDoneFocus(rec({ status: 'abandoned' }), '')).toBe(false)
	})
})

describe('isOwnAbandonedFocus (orchard fallen fruit, rule A)', () => {
	test('own and legacy unsigned abandoned focus rows count; everything else does not', () => {
		expect(isOwnAbandonedFocus(rec({ status: 'abandoned' }), '')).toBe(true)
		expect(isOwnAbandonedFocus(rec({ status: 'abandoned', author: 'me' }), 'me')).toBe(true)
		expect(isOwnAbandonedFocus(rec({ status: 'abandoned', author: 'peer' }), 'me')).toBe(false)
		expect(isOwnAbandonedFocus(rec({ status: 'done' }), '')).toBe(false)
		expect(isOwnAbandonedFocus(rec({ status: 'abandoned', kind: 'break' }), '')).toBe(false)
	})
})
