import { describe, expect, test } from 'vitest'
import {
	fileHeaderLine,
	formatInterruptionChildLines,
	formatNoteChildLine,
	formatRecordLine,
	formatTaskChildLine,
	isAppleChildLine,
	parseRecordLines,
	rotationFilePath,
	sanitizeTitle,
	taskLink,
} from '../src/records/format'
import type { SessionRecord } from '../src/types'

const start = new Date(2026, 11, 1, 10, 0).getTime()
const end = new Date(2026, 11, 1, 10, 25).getTime()

function rec(over: Partial<SessionRecord> = {}): SessionRecord {
	return {
		kind: 'focus' as const,
		title: '',
		startMs: start,
		endMs: end,
		durationMinutes: 25,
		status: 'done',
		interruptions: 0,
		taskPath: null,
		taskBlockId: null,
		author: '',
		...over,
	}
}

describe('rotationFilePath', () => {
	test('monthly → YYYY-MM.md', () => {
		expect(rotationFilePath('Pomodoro', 'monthly', start)).toBe('Pomodoro/2026-12.md')
	})
	test('daily → YYYY-MM-DD.md', () => {
		expect(rotationFilePath('Pomodoro', 'daily', start)).toBe('Pomodoro/2026-12-01.md')
	})
	test('yearly → YYYY.md', () => {
		expect(rotationFilePath('Pomodoro', 'yearly', start)).toBe('Pomodoro/2026.md')
	})
	test('none → fixed apple-log.md', () => {
		expect(rotationFilePath('Pomodoro', 'none', start)).toBe('Pomodoro/apple-log.md')
	})
	test('date is taken in local time (just before midnight stays on the same day)', () => {
		const late = new Date(2026, 11, 1, 23, 59).getTime()
		expect(rotationFilePath('Logs/Pomo', 'daily', late)).toBe('Logs/Pomo/2026-12-01.md')
	})
})

describe('fileHeaderLine', () => {
	test('monthly', () => {
		expect(fileHeaderLine('monthly', start)).toBe('# Apple Timer Log 2026-12')
	})
	test('daily', () => {
		expect(fileHeaderLine('daily', start)).toBe('# Apple Timer Log 2026-12-01')
	})
	test('yearly', () => {
		expect(fileHeaderLine('yearly', start)).toBe('# Apple Timer Log 2026')
	})
	test('none has no date suffix', () => {
		expect(fileHeaderLine('none', start)).toBe('# Apple Timer Log')
	})
})

describe('taskLink', () => {
	test('strips .md extension', () => {
		expect(taskLink('Projects/X.md', null)).toBe('Projects/X')
	})
	test('appends block reference with ^ prefix', () => {
		expect(taskLink('Projects/X.md', 'pomo-a1b2c3')).toBe('Projects/X#^pomo-a1b2c3')
	})
})

describe('sanitizeTitle', () => {
	test('replaces :: with ": " so dataview cannot misread the title as a field', () => {
		expect(sanitizeTitle('Fix::this')).toBe('Fix: this')
		// literal '::' → ': ' replacement: an original space after :: yields a double space
		expect(sanitizeTitle('Fix:: this')).toBe('Fix:  this')
	})
	test('multiple occurrences are all replaced', () => {
		expect(sanitizeTitle('a::b::c')).toBe('a: b: c')
	})
	test('trims surrounding whitespace', () => {
		expect(sanitizeTitle('  padded  ')).toBe('padded')
	})

	test('closing parens become full-width so the paren-wrapped field cannot terminate early', () => {
		expect(sanitizeTitle('Fix (edge) case')).toBe('Fix （edge） case')
	})
})

describe('formatRecordLine', () => {
	test('full record matches spec section 8.4 example shape', () => {
		const r = rec({
			title: '写设计文档',
			interruptions: 1,
			taskPath: 'ProjectX.md',
			taskBlockId: 'pomo-a1b2c3',
			author: 'jing',
		})
		expect(formatRecordLine(r)).toBe(
			'- 🍎 (title:: 写设计文档) (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus)'
			+ ' (interruptions:: 1) (anchor:: [[ProjectX#^pomo-a1b2c3]]) (author:: jing)'
		)
	})

	test('empty title → fields follow the 🍎 directly', () => {
		expect(formatRecordLine(rec())).toBe(
			'- 🍎 (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus)'
		)
	})

	test('omits optional fields when interruptions=0 / no task / no author', () => {
		const line = formatRecordLine(rec({ title: 'Plain' }))
		expect(line).toContain('(title:: Plain)')
		expect(line).not.toContain('interruptions')
		expect(line).not.toContain('anchor::')
		expect(line).not.toContain('author')
	})

	test('title with :: is sanitized inside the line', () => {
		expect(formatRecordLine(rec({ title: 'Fix::this' }))).toBe(
			'- 🍎 (title:: Fix: this) (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 25) (status:: done) (kind:: focus)'
		)
	})

	test('note-level anchor writes anchor field without block reference', () => {
		const line = formatRecordLine(rec({ taskPath: 'Notes/Deep Note.md', taskBlockId: null }))
		expect(line).toContain('(anchor:: [[Notes/Deep Note]])')
	})
})

describe('timezone-aware record lines (design §5.7)', () => {
	test('start/end carry seconds and the local UTC offset', () => {
		expect(formatRecordLine(rec())).toMatch(
			/\(start:: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}\) \(end:: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}\)/
		)
	})

	test('new-format line round-trips to the exact record', () => {
		const r = rec({ title: '写设计文档', interruptions: 2, author: 'jing', taskPath: 'Projects/X.md', taskBlockId: 'apple-a1b2c3' })
		expect(parseRecordLines(formatRecordLine(r))[0]).toEqual(r)
	})

	test('legacy space-format lines still parse as local time', () => {
		const legacy = '- 🍎 (start:: 2026-12-09 11:36) (end:: 2026-12-09 12:01) (dur:: 25) (status:: done) (kind:: focus) (author:: jing)'
		expect(parseRecordLines(legacy)[0]).toMatchObject({
			startMs: new Date(2026, 11, 9, 11, 36).getTime(),
			endMs: new Date(2026, 11, 9, 12, 1).getTime(),
			author: 'jing',
		})
	})
})

describe('break rows (green apple)', () => {
	test('break record formats with 🍏 marker and explicit kind field', () => {
		expect(formatRecordLine(rec({ kind: 'break', durationMinutes: 5 }))).toBe(
			'- 🍏 (start:: 2026-12-01T10:00:00+08:00) (end:: 2026-12-01T10:25:00+08:00) (dur:: 5) (status:: done) (kind:: break)'
		)
	})

	test('parse maps the 🍏 marker to kind break', () => {
		const parsed = parseRecordLines(
			'- 🍏 (start:: 2026-12-01 10:00) (end:: 2026-12-01 10:25) (dur:: 5) (status:: done) (kind:: break)'
		)
		expect(parsed).toHaveLength(1)
		expect(parsed[0]).toMatchObject({ kind: 'break', durationMinutes: 5, status: 'done' })
	})

	test('🍎 rows parse as focus even without a kind field (legacy rows)', () => {
		const parsed = parseRecordLines(
			'- 🍎 (start:: 2026-12-01 10:00) (end:: 2026-12-01 10:25) (dur:: 25) (status:: done) (kind:: focus)'
		)
		expect(parsed[0].kind).toBe('focus')
	})
})

describe('formatTaskChildLine', () => {
	test('tab-indented child line with m suffix and from/to fields', () => {
		expect(formatTaskChildLine(rec())).toBe(
			'\t- [🍎:: 25m] (from:: 2026-12-01 10:00) - (to:: 2026-12-01 10:25)'
		)
	})
})

describe('isAppleChildLine', () => {
	test('recognizes apple child lines only', () => {
		expect(isAppleChildLine('\t- [🍎:: 0m] (from:: 2026-12-13 10:53) - (to:: 2026-12-13 10:54)')).toBe(true)
		expect(isAppleChildLine('- [🍎:: 25m] (from:: x) - (to:: y)')).toBe(true)
		expect(isAppleChildLine('- 🍎 (title:: s) (start:: x) (end:: y) (dur:: 25) (status:: done) (kind:: focus)')).toBe(false)
		expect(isAppleChildLine('- [ ] task ^apple-abc123')).toBe(false)
		expect(isAppleChildLine('- [x] done ^apple-abc123')).toBe(false)
	})
})

describe('parseRecordLines', () => {
	test('parses a full record line back into a SessionRecord', () => {
		const line = '- 🍎 (title:: 写设计文档) (start:: 2026-12-01 10:00) (end:: 2026-12-01 10:25) (dur:: 25) (status:: done) (kind:: focus)'
			+ '(interruptions:: 1)(task:: [[ProjectX#^pomo-a1b2c3]])(author:: jing)'
		expect(parseRecordLines(line)).toEqual([
			rec({
				title: '写设计文档',
				interruptions: 1,
				taskPath: 'ProjectX.md',
				taskBlockId: 'pomo-a1b2c3',
				author: 'jing',
			}),
		])
	})

	test('missing optional fields restore as 0 / null / empty string', () => {
		const parsed = parseRecordLines(
			'- 🍎 (start:: 2026-12-01 10:00) (end:: 2026-12-01 10:25) (dur:: 25) (status:: done) (kind:: focus)'
		)
		expect(parsed).toEqual([rec()])
		expect(parsed[0]).toMatchObject({ title: '', interruptions: 0, taskPath: null, taskBlockId: null, author: '' })
	})

	test('legacy adjacent-paren rows still parse', () => {
		const parsed = parseRecordLines(
			'- 🍎 old row (start:: 2026-12-01 09:00)(end:: 2026-12-01 09:25)(dur:: 25)(status:: done)'
		)
		expect(parsed).toHaveLength(1)
		expect(parsed[0]).toMatchObject({
			title: 'old row',
			startMs: new Date(2026, 11, 1, 9, 0).getTime(),
			endMs: new Date(2026, 11, 1, 9, 25).getTime(),
			durationMinutes: 25,
			status: 'done',
		})
	})

	test('legacy adjacent-paren rows with the old task:: key still parse', () => {
		const parsed = parseRecordLines(
			'- 🍎 (start:: 2026-12-01 09:00)(end:: 2026-12-01 09:25)(dur:: 25)(status:: done)(task:: [[Projects/X#^pomo-abc123]])'
		)
		expect(parsed).toHaveLength(1)
		expect(parsed[0]).toMatchObject({
			taskPath: 'Projects/X.md',
			taskBlockId: 'pomo-abc123',
		})
	})

	test('legacy ISO-T rows (short-lived T-format build) still parse', () => {
		const parsed = parseRecordLines(
			'- 🍎 trow (start:: 2026-12-01T09:00) (end:: 2026-12-01T09:25) (dur:: 25) (status:: done) (anchor:: [[Projects/X#^pomo-abc123]])'
		)
		expect(parsed).toHaveLength(1)
		expect(parsed[0]).toMatchObject({
			title: 'trow',
			startMs: new Date(2026, 11, 1, 9, 0).getTime(),
			taskPath: 'Projects/X.md',
			taskBlockId: 'pomo-abc123',
		})
	})

	test('non-record lines are skipped', () => {
		const content = [
			'# Apple Timer Log 2026-12',
			'',
			'- plain list item',
			'\t- [🍎:: 25m] (from:: 2026-12-01 10:00) - (to:: 2026-12-01 10:25)',
			'- 🍎 broken line without fields',
			formatRecordLine(rec({ title: 'Real' })),
		].join('\n')
		const parsed = parseRecordLines(content)
		expect(parsed).toHaveLength(1)
		expect(parsed[0].title).toBe('Real')
	})

	test('note-level task link parses back to path with .md and null blockId', () => {
		const parsed = parseRecordLines(formatRecordLine(rec({ taskPath: 'Notes/Deep Note.md', taskBlockId: null })))
		expect(parsed[0].taskPath).toBe('Notes/Deep Note.md')
		expect(parsed[0].taskBlockId).toBeNull()
	})
})

describe('format → parse round-trip', () => {
	const cases: [string, SessionRecord][] = [
		['no title', rec()],
		['with title', rec({ title: 'Write the design doc' })],
		[
			'title with :: parentheses and wikilink chars',
			rec({ title: 'Fix:: parser (edge) [[case]]' }),
		],
		[
			'task-level anchor',
			rec({ title: 'Task work', taskPath: 'Projects/ProjectX.md', taskBlockId: 'pomo-a1b2c3' }),
		],
		['note-level anchor', rec({ taskPath: 'Notes/Deep Note.md', taskBlockId: null })],
		['interruptions=3', rec({ interruptions: 3 })],
		['author empty', rec({ author: '' })],
		['author set', rec({ author: 'jing' })],
		[
			'abandoned partial session',
			rec({ title: 'Distracted', durationMinutes: 10, status: 'abandoned', interruptions: 2, author: 'jing' }),
		],
		['break session', rec({ kind: 'break', durationMinutes: 5 })],
	]

	test.each(cases)('round-trips: %s', (_name, record) => {
		const parsed = parseRecordLines(formatRecordLine(record))
		expect(parsed).toHaveLength(1)
		const got = parsed[0]
		// title passes through sanitizeTitle on write, so compare against the sanitized value
		expect(got.title).toBe(sanitizeTitle(record.title))
		expect(got.startMs).toBe(record.startMs)
		expect(got.endMs).toBe(record.endMs)
		expect(got.durationMinutes).toBe(record.durationMinutes)
		expect(got.status).toBe(record.status)
		expect(got.interruptions).toBe(record.interruptions)
		expect(got.taskPath).toBe(record.taskPath)
		expect(got.taskBlockId).toBe(record.taskBlockId)
		expect(got.author).toBe(record.author)
	})
})

describe('formatInterruptionChildLines', () => {
	const at = new Date(2026, 11, 1, 10, 5).getTime()
	test('full note → tab child, three space-separated fields in fixed order', () => {
		const r = rec({ interruptions: 1, interruptionNotes: [{ text: 'Slack 找我', type: 'external', atMs: at }] })
		expect(formatInterruptionChildLines(r)).toEqual([
			'\t- (distraction:: Slack 找我) (type:: external) (at:: 10:05)',
		])
	})
	test('empty text omits distraction; null type omits type; at always present', () => {
		expect(formatInterruptionChildLines(rec({ interruptionNotes: [{ text: '', type: 'external', atMs: at }] })))
			.toEqual(['\t- (type:: external) (at:: 10:05)'])
		expect(formatInterruptionChildLines(rec({ interruptionNotes: [{ text: 'x', type: null, atMs: at }] })))
			.toEqual(['\t- (distraction:: x) (at:: 10:05)'])
	})
	test('text is sanitized (:: and parens defused) like titles', () => {
		const r = rec({ interruptionNotes: [{ text: 'Fix::(edge)', type: null, atMs: at }] })
		expect(formatInterruptionChildLines(r)).toEqual(['\t- (distraction:: Fix: （edge）) (at:: 10:05)'])
	})
	test('no notes / undefined → empty array', () => {
		expect(formatInterruptionChildLines(rec())).toEqual([])
		expect(formatInterruptionChildLines(rec({ interruptionNotes: [] }))).toEqual([])
	})
	test('degenerate note (empty text + null type) produces no child line', () => {
		expect(formatInterruptionChildLines(rec({ interruptionNotes: [{ text: '', type: null, atMs: at }] }))).toEqual([])
		expect(formatInterruptionChildLines(rec({ interruptionNotes: [{ text: '', type: null, atMs: at }, { text: 'x', type: 'external', atMs: at }] })))
			.toEqual(['\t- (distraction:: x) (type:: external) (at:: 10:05)'])
	})
	test('round-trip: degenerate note yields no children, parse gives no notes', () => {
		const r = rec({ interruptions: 1, interruptionNotes: [{ text: '', type: null, atMs: at }] })
		const content = `${formatRecordLine(r)}\n${formatInterruptionChildLines(r).join('\n')}\n`
		expect(parseRecordLines(content)[0].interruptionNotes).toBeUndefined()
	})
})

describe('parseRecordLines: interruption children', () => {
	test('children attach to the preceding record with reconstructed atMs', () => {
		const content = formatRecordLine(rec({ interruptions: 2 })) + '\n'
			+ '\t- (distraction:: Slack) (type:: external) (at:: 10:05)\n'
			+ '\t- (type:: internal) (at:: 10:17)\n'
		const [r] = parseRecordLines(content)
		expect(r.interruptionNotes).toEqual([
			{ text: 'Slack', type: 'external', atMs: new Date(2026, 11, 1, 10, 5).getTime() },
			{ text: '', type: 'internal', atMs: new Date(2026, 11, 1, 10, 17).getTime() },
		])
	})
	test('round-trip: format → parse preserves notes', () => {
		const r = rec({
			interruptions: 2,
			interruptionNotes: [
				{ text: 'Slack 找我', type: 'external', atMs: new Date(2026, 11, 1, 10, 5).getTime() },
				{ text: '想起快递', type: null, atMs: new Date(2026, 11, 1, 10, 17).getTime() },
			],
		})
		const content = `${formatRecordLine(r)}\n${formatInterruptionChildLines(r).join('\n')}\n`
		expect(parseRecordLines(content)).toEqual([r])
	})
	test('midnight: at earlier than start rolls to the next day', () => {
		const lateStart = new Date(2026, 11, 1, 23, 50).getTime()
		const r = rec({ startMs: lateStart, endMs: lateStart + 25 * 60_000, interruptions: 1 })
		const content = `${formatRecordLine(r)}\n\t- (distraction:: x) (at:: 00:05)\n`
		expect(parseRecordLines(content)[0].interruptionNotes![0].atMs)
			.toBe(new Date(2026, 11, 2, 0, 5).getTime())
	})
	test('record-shaped line with invalid date breaks the chain — later children ignored', () => {
		const content = formatRecordLine(rec()) + '\n'
			+ '- 🍎 (start:: garbage) (end:: garbage) (dur:: 25) (status:: done)\n'
			+ '\t- (distraction:: orphan) (at:: 10:05)\n'
		const records = parseRecordLines(content)
		expect(records).toHaveLength(1)
		expect(records[0].interruptionNotes).toBeUndefined()
	})
	test('legacy content without children parses with no notes field', () => {
		const [r] = parseRecordLines(formatRecordLine(rec()))
		expect(r.interruptionNotes).toBeUndefined()
	})
	test('user nested bullets without at:: are skipped; orphan children ignored', () => {
		const content = '\t- (distraction:: orphan) (at:: 10:05)\n'
			+ formatRecordLine(rec()) + '\n'
			+ '\t- my own nested note\n'
		const [r] = parseRecordLines(content)
		expect(r.interruptionNotes).toBeUndefined()
	})
})

describe('wrap-up note child line (design 2026-12-17 §5)', () => {
	const recordLine = formatRecordLine(rec())

	test('formatNoteChildLine wraps sanitized text', () => {
		expect(formatNoteChildLine('初稿完成')).toBe('\t- (note:: 初稿完成)')
	})
	test('formatNoteChildLine sanitizes :: and parens like titles', () => {
		// sanitizeTitle: '::' → ': ', so an original space after :: yields a double space
		expect(formatNoteChildLine('a:: b (c)')).toBe('\t- (note:: a:  b （c）)')
	})
	test('formatNoteChildLine returns null for empty/whitespace text', () => {
		expect(formatNoteChildLine('')).toBeNull()
		expect(formatNoteChildLine('   ')).toBeNull()
	})
	test('note child attaches to the preceding record', () => {
		const content = `${recordLine}\n\t- (note:: 初稿完成)`
		expect(parseRecordLines(content)[0].note).toBe('初稿完成')
	})
	test('note and interruption children coexist under one record', () => {
		const content = `${recordLine}\n\t- (distraction:: 回消息) (type:: external) (at:: 09:12)\n\t- (note:: 初稿完成)`
		const r = parseRecordLines(content)[0]
		expect(r.interruptionNotes).toHaveLength(1)
		expect(r.note).toBe('初稿完成')
	})
	test('a line carrying both note:: and at:: is an interruption child (at:: wins)', () => {
		const content = `${recordLine}\n\t- (note:: x) (at:: 09:12)`
		const r = parseRecordLines(content)[0]
		expect(r.note).toBeUndefined()
		expect(r.interruptionNotes).toHaveLength(1)
	})
	test('first note child wins; later duplicates ignored', () => {
		const content = `${recordLine}\n\t- (note:: 第一句)\n\t- (note:: 第二句)`
		expect(parseRecordLines(content)[0].note).toBe('第一句')
	})
	test('empty handwritten note child is skipped', () => {
		const content = `${recordLine}\n\t- (note:: )\n\t- (note:: 真句子)`
		expect(parseRecordLines(content)[0].note).toBe('真句子')
	})
	test('orphan note child before any record is ignored', () => {
		expect(parseRecordLines('\t- (note:: 孤儿)')[0]).toBeUndefined()
	})
	test('record-shaped line that fails to parse breaks the note chain', () => {
		const content = `${recordLine}\n- 🍎 (start:: 非法日期) (end:: x) (dur:: 25) (status:: done)\n\t- (note:: 误挂?)`
		const rs = parseRecordLines(content)
		expect(rs).toHaveLength(1)
		expect(rs[0].note).toBeUndefined()
	})
	test('legacy content without note children has no note field', () => {
		expect(parseRecordLines(recordLine)[0].note).toBeUndefined()
	})
	test('round-trip: record + interruption children + note child', () => {
		const r = rec({
			interruptionNotes: [{ text: '回消息', type: 'external' as const, atMs: start + 12 * 60_000 }],
			note: '初稿完成',
		})
		const lines = [formatRecordLine(r), ...formatInterruptionChildLines(r), formatNoteChildLine(r.note!)!]
		const parsed = parseRecordLines(lines.join('\n'))[0]
		expect(parsed.note).toBe('初稿完成')
		expect(parsed.interruptionNotes).toHaveLength(1)
	})
})
