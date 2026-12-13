import { describe, expect, test } from 'vitest'
import {
	fileHeaderLine,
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
