import { beforeEach, describe, expect, test } from 'vitest'
import { DEFAULT_SETTINGS, Settings } from '../src/settings'
import { RecordStore, VaultIO, obsidianVaultIO } from '../src/records/store'
import { formatRecordLine } from '../src/records/format'
import type { SessionRecord } from '../src/types'

/** in-memory VaultIO recording every call, for order and content assertions */
class FakeIO implements VaultIO {
	files = new Map<string, string>()
	dirs = new Set<string>()
	calls: string[] = []
	appendError: Error | null = null
	mtimes = new Map<string, number>()

	async exists(path: string): Promise<boolean> {
		this.calls.push(`exists:${path}`)
		return this.files.has(path) || this.dirs.has(path)
	}

	async mkdir(path: string): Promise<void> {
		this.calls.push(`mkdir:${path}`)
		this.dirs.add(path)
	}

	async append(path: string, text: string): Promise<void> {
		this.calls.push(`append:${path}`)
		if (this.appendError) throw this.appendError
		this.files.set(path, (this.files.get(path) ?? '') + text)
	}

	async read(path: string): Promise<string | null> {
		this.calls.push(`read:${path}`)
		return this.files.get(path) ?? null
	}

	async modify(path: string, fn: (content: string) => string): Promise<boolean> {
		this.calls.push(`modify:${path}`)
		const current = this.files.get(path)
		if (current === undefined) return false
		this.files.set(path, fn(current))
		return true
	}

	async list(folder: string): Promise<string[]> {
		return [...this.files.keys()]
			.filter((p) => p.startsWith(`${folder}/`) && p.endsWith('.md'))
			.sort()
	}

	async stat(path: string): Promise<{ mtimeMs: number } | null> {
		if (!this.files.has(path)) return null
		return { mtimeMs: this.mtimes.get(path) ?? 1 }
	}
}

const start = new Date(2026, 11, 1, 10, 0).getTime()
const end = new Date(2026, 11, 1, 10, 25).getTime()

function rec(over: Partial<SessionRecord> = {}): SessionRecord {
	return {
		kind: 'focus',
		title: 'Write the thing',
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

const TASK_FILE = 'Projects/X.md'
const TASK_CONTENT = '# Projects\n\n- [ ] Write the thing ^pomo-abc123\n- [ ] Other task\n'
const CHILD_LINE = '\t- [🍎:: 25m] (from:: 2026-12-01 10:00) - (to:: 2026-12-01 10:25)'

let io: FakeIO

function storeWith(over: Partial<Settings> = {}): RecordStore {
	const settings: Settings = { ...DEFAULT_SETTINGS, ...over }
	return new RecordStore(io, () => settings)
}

beforeEach(() => {
	io = new FakeIO()
})

describe('write: record file', () => {
	test('new folder + new file: mkdir, then header, then record line — in that order', async () => {
		await storeWith().write(rec())
		expect(io.calls).toEqual([
			'exists:Apple',
			'mkdir:Apple',
			'exists:Apple/2026-12.md',
			'append:Apple/2026-12.md',
			'append:Apple/2026-12.md',
		])
		expect(io.files.get('Apple/2026-12.md')).toBe(
			`# Apple Timer Log 2026-12\n\n${formatRecordLine(rec())}\n`
		)
	})

	test('existing file in existing folder: pure append, no mkdir, no second header', async () => {
		io.dirs.add('Apple')
		io.files.set('Apple/2026-12.md', '# Apple Timer Log 2026-12\n\n- 🍎 old (start:: 2026-12-01 09:00)(end:: 2026-12-01 09:25)(dur:: 25)(status:: done)\n')
		await storeWith().write(rec())
		expect(io.calls).not.toContain('mkdir:Apple')
		const content = io.files.get('Apple/2026-12.md')!
		expect(content.match(/# Apple Timer Log/g)).toHaveLength(1)
		expect(content.endsWith(`${formatRecordLine(rec())}\n`)).toBe(true)
	})

	test('enableLogging=false skips the record file entirely', async () => {
		await storeWith({ enableLogging: false }).write(rec())
		expect(io.files.size).toBe(0)
		expect(io.calls).toEqual([])
	})

	test('record is archived by startMs (a session crossing midnight stays on its start day)', async () => {
		const lateStart = new Date(2026, 11, 1, 23, 50).getTime()
		const lateEnd = new Date(2026, 11, 2, 0, 15).getTime()
		await storeWith({ rotation: 'daily' }).write(rec({ startMs: lateStart, endMs: lateEnd }))
		expect(io.files.has('Apple/2026-12-01.md')).toBe(true)
		expect(io.files.has('Apple/2026-12-02.md')).toBe(false)
	})

	test('append errors propagate to the caller (never swallowed)', async () => {
		io.appendError = new Error('iCloud sync failure')
		await expect(storeWith().write(rec())).rejects.toThrow('iCloud sync failure')
	})
})

describe('write: task child line', () => {
	test('done record with task anchor inserts the child line under the block reference', async () => {
		io.dirs.add('Apple')
		io.files.set(TASK_FILE, TASK_CONTENT)
		await storeWith().write(rec({ taskPath: TASK_FILE, taskBlockId: 'pomo-abc123' }))
		expect(io.files.get(TASK_FILE)).toBe(
			`# Projects\n\n- [ ] Write the thing ^pomo-abc123\n${CHILD_LINE}\n- [ ] Other task\n`
		)
	})

	test('abandoned record writes no child line', async () => {
		io.dirs.add('Apple')
		io.files.set(TASK_FILE, TASK_CONTENT)
		await storeWith().write(rec({ status: 'abandoned', taskPath: TASK_FILE, taskBlockId: 'pomo-abc123' }))
		expect(io.files.get(TASK_FILE)).toBe(TASK_CONTENT)
	})

	test('writeTaskChildLine=false writes only the record file', async () => {
		io.dirs.add('Apple')
		io.files.set(TASK_FILE, TASK_CONTENT)
		await storeWith({ writeTaskChildLine: false }).write(
			rec({ taskPath: TASK_FILE, taskBlockId: 'pomo-abc123' })
		)
		expect(io.files.get(TASK_FILE)).toBe(TASK_CONTENT)
		expect(io.files.has('Apple/2026-12.md')).toBe(true)
	})

	test('note-level anchor (no blockId) writes no child line', async () => {
		io.dirs.add('Apple')
		io.files.set(TASK_FILE, TASK_CONTENT)
		await storeWith().write(rec({ taskPath: TASK_FILE, taskBlockId: null }))
		expect(io.files.get(TASK_FILE)).toBe(TASK_CONTENT)
	})

	test('enableLogging=false still writes the child line when enabled', async () => {
		io.files.set(TASK_FILE, TASK_CONTENT)
		await storeWith({ enableLogging: false }).write(
			rec({ taskPath: TASK_FILE, taskBlockId: 'pomo-abc123' })
		)
		expect(io.files.has('Apple/2026-12.md')).toBe(false)
		expect(io.files.get(TASK_FILE)).toContain(CHILD_LINE)
	})
})

describe('insertTaskChildLine', () => {
	test('hit: inserts after the block-reference line and returns true', async () => {
		io.files.set(TASK_FILE, TASK_CONTENT)
		const ok = await storeWith().insertTaskChildLine(TASK_FILE, 'pomo-abc123', CHILD_LINE)
		expect(ok).toBe(true)
		expect(io.files.get(TASK_FILE)).toBe(
			`# Projects\n\n- [ ] Write the thing ^pomo-abc123\n${CHILD_LINE}\n- [ ] Other task\n`
		)
	})

	test('space-indented parent: child line follows the parent indent plus one space step', async () => {
		const content = '- [ ] Top\n  - [ ] Mid\n        - [ ] Deep ^apple-uwl29p\n'
		io.files.set(TASK_FILE, content)
		const ok = await storeWith().insertTaskChildLine(TASK_FILE, 'apple-uwl29p', CHILD_LINE)
		expect(ok).toBe(true)
		expect(io.files.get(TASK_FILE)).toBe(
			'- [ ] Top\n  - [ ] Mid\n        - [ ] Deep ^apple-uwl29p\n'
			+ '          - [🍎:: 25m] (from:: 2026-12-01 10:00) - (to:: 2026-12-01 10:25)\n'
		)
	})

	test('tab-indented parent: child line gets one more tab', async () => {
		const content = '- [ ] Top\n\t- [ ] Mid ^apple-abc123\n'
		io.files.set(TASK_FILE, content)
		const ok = await storeWith().insertTaskChildLine(TASK_FILE, 'apple-abc123', CHILD_LINE)
		expect(ok).toBe(true)
		expect(io.files.get(TASK_FILE)).toBe(
			'- [ ] Top\n\t- [ ] Mid ^apple-abc123\n'
			+ '\t\t- [🍎:: 25m] (from:: 2026-12-01 10:00) - (to:: 2026-12-01 10:25)\n'
		)
	})

	test('miss: block reference absent → content unchanged, returns false (no throw)', async () => {
		io.files.set(TASK_FILE, TASK_CONTENT)
		const ok = await storeWith().insertTaskChildLine(TASK_FILE, 'pomo-doesnotexist', CHILD_LINE)
		expect(ok).toBe(false)
		expect(io.files.get(TASK_FILE)).toBe(TASK_CONTENT)
	})

	test('missing file → returns false', async () => {
		const ok = await storeWith().insertTaskChildLine('Projects/Nope.md', 'pomo-abc123', CHILD_LINE)
		expect(ok).toBe(false)
	})
})

describe('readToday', () => {
	test('returns the current rotation file content', async () => {
		io.files.set('Apple/2026-12.md', '# Apple Timer Log 2026-12\n\n- 🍎 x\n')
		const content = await storeWith().readToday(new Date(2026, 11, 15, 8, 0).getTime())
		expect(content).toBe('# Apple Timer Log 2026-12\n\n- 🍎 x\n')
	})

	test('missing file → empty string', async () => {
		const content = await storeWith().readToday(start)
		expect(content).toBe('')
	})
})

describe('obsidianVaultIO list/stat', () => {
	const tree: Record<string, { files: string[]; folders: string[] }> = {
		'Apple': { files: ['Apple/2026-12.md', 'Apple/notes.txt'], folders: ['Apple/old'] },
		'Apple/old': { files: ['Apple/old/2026-01.md'], folders: [] },
	}
	const fakeVault = {
		adapter: {
			async list(p: string): Promise<{ files: string[]; folders: string[] }> {
				const entry = tree[p]
				if (!entry) throw new Error(`ENOENT: ${p}`) // Obsidian 对不存在目录的行为
				return entry
			},
			async stat(p: string): Promise<{ type: string; ctime: number; mtime: number; size: number } | null> {
				return p === 'Apple/2026-12.md'
					? { type: 'file', ctime: 0, mtime: 1765000000000, size: 10 }
					: null
			},
		},
	}
	const io = obsidianVaultIO(fakeVault as never)

	test('list walks nested folders, keeps only .md, sorts', async () => {
		expect(await io.list('Apple')).toEqual(['Apple/2026-12.md', 'Apple/old/2026-01.md'])
	})

	test('list on a missing folder returns []', async () => {
		expect(await io.list('Nope')).toEqual([])
	})

	test('stat returns mtimeMs, null when missing', async () => {
		expect(await io.stat('Apple/2026-12.md')).toEqual({ mtimeMs: 1765000000000 })
		expect(await io.stat('gone.md')).toBeNull()
	})
})

describe('write: interruption child lines', () => {
	const notes = [{ text: 'Slack', type: 'external' as const, atMs: new Date(2026, 11, 1, 10, 5).getTime() }]
	const child = '\t- (distraction:: Slack) (type:: external) (at:: 10:05)'

	test('existing file: record line + children in ONE append, children right after', async () => {
		io.dirs.add('Apple')
		io.files.set('Apple/2026-12.md', '# Apple Timer Log 2026-12\n\n')
		const r = rec({ interruptions: 1, interruptionNotes: notes })
		await storeWith().write(r)
		expect(io.calls.filter((c) => c.startsWith('append:'))).toHaveLength(1)
		expect(io.files.get('Apple/2026-12.md')).toBe(
			`# Apple Timer Log 2026-12\n\n${formatRecordLine(r)}\n${child}\n`
		)
	})

	test('new file: header append + one record append carrying children', async () => {
		const r = rec({ interruptions: 1, interruptionNotes: notes })
		await storeWith().write(r)
		expect(io.calls.filter((c) => c.startsWith('append:'))).toHaveLength(2)
		expect(io.files.get('Apple/2026-12.md')).toBe(
			`# Apple Timer Log 2026-12\n\n${formatRecordLine(r)}\n${child}\n`
		)
	})

	test('abandoned records carry children too', async () => {
		io.dirs.add('Apple')
		io.files.set('Apple/2026-12.md', '')
		const r = rec({ status: 'abandoned', interruptions: 1, interruptionNotes: notes })
		await storeWith().write(r)
		expect(io.files.get('Apple/2026-12.md')).toContain(child)
	})

	test('logging off → zero IO calls even with notes', async () => {
		await storeWith({ enableLogging: false }).write(rec({ interruptions: 1, interruptionNotes: notes }))
		expect(io.calls).toEqual([])
	})

	test('no notes → content byte-identical to the pre-feature write', async () => {
		io.dirs.add('Apple')
		io.files.set('Apple/2026-12.md', '')
		await storeWith().write(rec())
		expect(io.files.get('Apple/2026-12.md')).toBe(`${formatRecordLine(rec())}\n`)
	})
})

describe('writeWrapUpNote (design 2026-12-17 §6)', () => {
	const path = 'Apple/2026-12.md'
	const header = '# Apple Timer Log 2026-12'
	const r = rec()
	const breakRec = rec({ kind: 'break', durationMinutes: 5, startMs: end, endMs: end + 5 * 60_000 })
	const noteLine = '\t- (note:: 初稿完成)'

	test('append path: record is the last record line → pure append', async () => {
		io.files.set(path, `${header}\n\n${formatRecordLine(r)}\n`)
		expect(await storeWith().writeWrapUpNote(r, '初稿完成')).toBe(true)
		expect(io.files.get(path)!.endsWith(`${noteLine}\n`)).toBe(true)
		expect(io.calls.filter((c) => c.startsWith('modify'))).toHaveLength(0)
	})
	test('insert path: a break record after ours → modify, existing lines byte-identical', async () => {
		const before = `${header}\n\n${formatRecordLine(r)}\n${formatRecordLine(breakRec)}\n`
		io.files.set(path, before)
		expect(await storeWith().writeWrapUpNote(r, '初稿完成')).toBe(true)
		const after = io.files.get(path)!
		expect(after).toContain(`${formatRecordLine(r)}\n${noteLine}\n${formatRecordLine(breakRec)}`)
		expect(io.calls.some((c) => c.startsWith('modify'))).toBe(true)
		expect(after.replace(`${noteLine}\n`, '')).toBe(before)
	})
	test('insert path: peer record interleaved (different author)', async () => {
		const peer = rec({ author: '别人', startMs: end, endMs: end + 25 * 60_000 })
		const before = `${header}\n\n${formatRecordLine(r)}\n${formatRecordLine(peer)}\n`
		io.files.set(path, before)
		expect(await storeWith().writeWrapUpNote(r, '初稿完成')).toBe(true)
		const after = io.files.get(path)!
		expect(after).toContain(`${formatRecordLine(r)}\n${noteLine}\n${formatRecordLine(peer)}`)
		expect(after.replace(`${noteLine}\n`, '')).toBe(before)
	})
	test('note lands after existing interruption children and user bullets', async () => {
		const before = `${header}\n\n${formatRecordLine(r)}\n\t- (distraction:: 回消息) (at:: 09:12)\n\t- 用户自己的子弹\n${formatRecordLine(breakRec)}\n`
		io.files.set(path, before)
		await storeWith().writeWrapUpNote(r, '初稿完成')
		expect(io.files.get(path)).toContain(
			`${formatRecordLine(r)}\n\t- (distraction:: 回消息) (at:: 09:12)\n\t- 用户自己的子弹\n${noteLine}\n${formatRecordLine(breakRec)}`,
		)
	})
	test('record not found → false, no writes', async () => {
		io.files.set(path, `${header}\n\n`)
		expect(await storeWith().writeWrapUpNote(r, 'x')).toBe(false)
		expect(io.calls.filter((c) => c.startsWith('append') || c.startsWith('modify'))).toHaveLength(0)
	})
	test('file missing → false', async () => {
		expect(await storeWith().writeWrapUpNote(r, 'x')).toBe(false)
	})
	test('idempotent: note child already present → true, zero write calls', async () => {
		io.files.set(path, `${header}\n\n${formatRecordLine(r)}\n\t- (note:: 旧句子)\n`)
		expect(await storeWith().writeWrapUpNote(r, '新句子')).toBe(true)
		expect(io.calls.filter((c) => c.startsWith('append') || c.startsWith('modify'))).toHaveLength(0)
		expect(io.files.get(path)).toContain('旧句子')
	})
	test('logging off → false, zero calls', async () => {
		expect(await storeWith({ enableLogging: false }).writeWrapUpNote(r, 'x')).toBe(false)
		expect(io.calls).toHaveLength(0)
	})
	test('empty/whitespace note → false, zero calls', async () => {
		expect(await storeWith().writeWrapUpNote(r, '   ')).toBe(false)
		expect(io.calls).toHaveLength(0)
	})
	test('daily rotation: note goes to the record START day file, not today', async () => {
		const lateStart = new Date(2026, 11, 1, 23, 50).getTime()
		const lateEnd = lateStart + 25 * 60_000
		const lateRec = rec({ startMs: lateStart, endMs: lateEnd })
		const dayPath = 'Apple/2026-12-01.md'
		io.files.set(dayPath, `# Apple Timer Log 2026-12-01\n\n${formatRecordLine(lateRec)}\n`)
		expect(await storeWith({ rotation: 'daily' }).writeWrapUpNote(lateRec, '跨午夜')).toBe(true)
		expect(io.files.get(dayPath)!.endsWith('\t- (note:: 跨午夜)\n')).toBe(true)
		expect(io.files.has('Apple/2026-12-02.md')).toBe(false)
	})
	test('trailing blank lines after child block → insert path (note glued to record)', async () => {
		io.files.set(path, `${header}\n\n${formatRecordLine(r)}\n\n\n`)
		await storeWith().writeWrapUpNote(r, 'x')
		expect(io.files.get(path)).toBe(`${header}\n\n${formatRecordLine(r)}\n\t- (note:: x)\n\n\n`)
	})
	test('file without trailing newline → append prepends newline, no concatenation', async () => {
		io.files.set(path, `${header}\n\n${formatRecordLine(r)}`)
		await storeWith().writeWrapUpNote(r, 'x')
		expect(io.files.get(path)!.endsWith(`${formatRecordLine(r)}\n\t- (note:: x)\n`)).toBe(true)
	})
	test('author mismatch on same start/end → false', async () => {
		io.files.set(path, `${header}\n\n${formatRecordLine({ ...r, author: '别人' })}\n`)
		expect(await storeWith().writeWrapUpNote({ ...r, author: '我' }, 'x')).toBe(false)
	})
	test('IO error propagates', async () => {
		io.files.set(path, `${header}\n\n${formatRecordLine(r)}\n`)
		io.appendError = new Error('disk full')
		await expect(storeWith().writeWrapUpNote(r, 'x')).rejects.toThrow('disk full')
	})
})
