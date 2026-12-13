import { expect, it } from 'vitest'
import {
	buildBadgeModel,
	collectBadgeTasks,
	noteBadgeText,
	noteBadgeTooltip,
	taskBadgeText,
	taskBadgeTooltip,
} from '../src/records/badges'
import type { SessionRecord } from '../src/types'

const row = (over: Partial<SessionRecord> = {}): SessionRecord => ({
	kind: 'focus', title: '', startMs: 0, endMs: 0, durationMinutes: 25,
	status: 'done', interruptions: 0, taskPath: null, taskBlockId: null, author: '', ...over,
})

it('sums note-level and task-level anchors into the note total', () => {
	const m = buildBadgeModel([
		row({ taskPath: 'A.md', durationMinutes: 25 }),
		row({ taskPath: 'A.md', taskBlockId: 'apple-x', durationMinutes: 25 }),
		row({ taskPath: 'A.md', taskBlockId: 'apple-x', durationMinutes: 10 }),
	], 'me')
	expect(m.get('A.md')).toEqual({ minutes: 60, count: 3, tasks: new Map([['apple-x', { count: 2, minutes: 35 }]]) })
})

it('excludes peer, abandoned and break rows', () => {
	const m = buildBadgeModel([
		row({ taskPath: 'A.md', author: 'someone-else' }),
		row({ taskPath: 'A.md', status: 'abandoned' }),
		row({ taskPath: 'A.md', kind: 'break' }),
	], 'me')
	expect(m.size).toBe(0)
})

it('counts legacy pomo- block ids like apple- ids', () => {
	const m = buildBadgeModel([row({ taskPath: 'A.md', taskBlockId: 'pomo-3zxx84' })], 'me')
	expect(m.get('A.md')?.tasks.get('pomo-3zxx84')).toEqual({ count: 1, minutes: 25 })
})

it('ignores rows without an anchor path', () => {
	const m = buildBadgeModel([row({ durationMinutes: 25 })], 'me')
	expect(m.size).toBe(0)
})

it('formats the note badge text with the heatmap total format', () => {
	expect(noteBadgeText({ minutes: 200, count: 8, tasks: new Map() })).toBe('🍎 3h 20m')
	expect(noteBadgeText({ minutes: 45, count: 2, tasks: new Map() })).toBe('🍎 45m')
	expect(noteBadgeText({ minutes: 0, count: 1, tasks: new Map() })).toBe('🍎 0m')
})

it('formats multiplier style with a times sign', () => {
	expect(taskBadgeText({ count: 3, minutes: 75 })).toBe('🍎×3')
	expect(taskBadgeText({ count: 3, minutes: 75 }, 'multiplier')).toBe('🍎×3')
})

it('formats repeat style as one apple per session', () => {
	expect(taskBadgeText({ count: 3, minutes: 75 }, 'repeat')).toBe('🍎🍎🍎')
	expect(taskBadgeText({ count: 60, minutes: 1500 }, 'repeat')).toBe('🍎'.repeat(60))
})

it('formats the note tooltip as sessions plus total', () => {
	expect(noteBadgeTooltip({ minutes: 200, count: 8, tasks: new Map() })).toBe('8 focus sessions · 3h 20m')
})

it('formats the task tooltip as sessions plus minutes', () => {
	expect(taskBadgeTooltip({ count: 3, minutes: 75 })).toBe('3 sessions · 75m')
})

it('skips fake task lines inside code fences', () => {
	const m = buildBadgeModel([row({ taskPath: 'A.md', taskBlockId: 'apple-x' })], 'me')
	const lines = ['```', '- [ ] fake ^apple-x', '```']
	expect(collectBadgeTasks(lines, m, 'A.md')).toEqual([])
})

it('skips task lines without a block id', () => {
	const m = buildBadgeModel([row({ taskPath: 'A.md', taskBlockId: 'apple-x' })], 'me')
	expect(collectBadgeTasks(['- [ ] plain task'], m, 'A.md')).toEqual([])
})

it('skips block ids with no count in the model', () => {
	const m = buildBadgeModel([row({ taskPath: 'A.md', taskBlockId: 'apple-x' })], 'me')
	expect(collectBadgeTasks(['- [ ] other ^apple-z'], m, 'A.md')).toEqual([])
})

it('returns lineNo, blockId and badge for anchored task lines', () => {
	const m = buildBadgeModel([row({ taskPath: 'A.md', taskBlockId: 'apple-x' })], 'me')
	const lines = ['intro', '- [ ] real ^apple-x']
	expect(collectBadgeTasks(lines, m, 'A.md')).toEqual([
		{ lineNo: 1, blockId: 'apple-x', badge: { count: 1, minutes: 25 } },
	])
})