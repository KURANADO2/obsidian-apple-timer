import { beforeEach, describe, expect, test, vi } from 'vitest'
import { DEFAULT_SETTINGS, Settings } from '../src/settings'
import { RecordIndex } from '../src/records/index'
import { formatRecordLine } from '../src/records/format'
import type { VaultIO } from '../src/records/store'
import type { SessionRecord } from '../src/types'

/** in-memory VaultIO with programmable mtimes, read counters and read errors */
class FakeIndexIO implements VaultIO {
	files = new Map<string, { content: string; mtimeMs: number }>()
	readCalls: string[] = []
	readErrors = new Set<string>()

	async exists(): Promise<boolean> { return false }
	async mkdir(): Promise<void> { /* unused by RecordIndex */ }
	async append(): Promise<void> { /* unused by RecordIndex */ }
	async modify(): Promise<boolean> { return false }

	async read(path: string): Promise<string | null> {
		this.readCalls.push(path)
		if (this.readErrors.has(path)) throw new Error(`EIO: ${path}`)
		return this.files.get(path)?.content ?? null
	}

	async list(folder: string): Promise<string[]> {
		return [...this.files.keys()]
			.filter((p) => p.startsWith(`${folder}/`) && p.endsWith('.md'))
			.sort()
	}

	async stat(path: string): Promise<{ mtimeMs: number } | null> {
		const f = this.files.get(path)
		return f ? { mtimeMs: f.mtimeMs } : null
	}
}

const t1 = new Date(2026, 11, 1, 10, 0).getTime()
const t2 = new Date(2026, 11, 2, 14, 30).getTime()

function rec(over: Partial<SessionRecord> = {}): SessionRecord {
	return {
		kind: 'focus',
		title: '',
		startMs: t1,
		endMs: t1 + 25 * 60_000,
		durationMinutes: 25,
		status: 'done',
		interruptions: 0,
		taskPath: null,
		taskBlockId: null,
		author: '',
		...over,
	}
}

/** one real-format record line (round-trips through formatRecordLine/parseRecordLines) */
function line(over: Partial<SessionRecord> = {}): string {
	const startMs = over.startMs ?? t1
	return formatRecordLine(rec({ startMs, endMs: startMs + 25 * 60_000, ...over }))
}

let io: FakeIndexIO

function indexWith(over: Partial<Settings> = {}): RecordIndex {
	const settings: Settings = { ...DEFAULT_SETTINGS, recordFolder: 'Apple', ...over }
	return new RecordIndex(io, () => settings)
}

beforeEach(() => {
	io = new FakeIndexIO()
})

describe('RecordIndex', () => {
	test('returns parsed records with sourcePath provenance', async () => {
		io.files.set('Apple/2026-11.md', { content: `${line({ startMs: t1 })}\n`, mtimeMs: 1 })
		io.files.set('Apple/2026-12.md', { content: `${line({ startMs: t2 })}\n`, mtimeMs: 1 })
		const records = await indexWith().getAllRecords()
		expect(records.length).toBe(2)
		expect(records[0]).toMatchObject({
			sourcePath: 'Apple/2026-11.md',
			startMs: t1,
			kind: 'focus',
			status: 'done',
			durationMinutes: 25,
		})
		expect(records[1].sourcePath).toBe('Apple/2026-12.md')
	})

	test('a stats note in the record folder yields zero phantom records', async () => {
		io.files.set('Apple/apple-stats.md', {
			content: '# Apple stats\n\n```apple-stats\nview: heatmap\n```\n',
			mtimeMs: 1,
		})
		const records = await indexWith().getAllRecords()
		expect(records.length).toBe(0)
	})

	test('dedupes identical rows across files, keeping the path-order first', async () => {
		// iCloud conflict-copy naming: 'Apple/2026-12 2.md' sorts BEFORE 'Apple/2026-12.md'
		io.files.set('Apple/2026-12.md', { content: `${line()}\n`, mtimeMs: 1 })
		io.files.set('Apple/2026-12 2.md', { content: `${line()}\n`, mtimeMs: 1 })
		const records = await indexWith().getAllRecords()
		expect(records.length).toBe(1)
		expect(records[0].sourcePath).toBe('Apple/2026-12 2.md')
	})

	test('keeps rows with different startMs', async () => {
		io.files.set('Apple/a.md', {
			content: `${line({ startMs: t1 })}\n${line({ startMs: t1 + 60_000 })}\n`,
			mtimeMs: 1,
		})
		const records = await indexWith().getAllRecords()
		expect(records.length).toBe(2)
	})

	test('does not re-read files whose mtime is unchanged', async () => {
		io.files.set('Apple/a.md', { content: `${line({ startMs: t1 })}\n`, mtimeMs: 1 })
		io.files.set('Apple/b.md', { content: `${line({ startMs: t2 })}\n`, mtimeMs: 1 })
		const idx = indexWith()
		await idx.getAllRecords()
		await idx.getAllRecords()
		expect(io.readCalls.length).toBe(2)
	})

	test('re-reads only the file whose mtime changed', async () => {
		io.files.set('Apple/a.md', { content: `${line({ startMs: t1 })}\n`, mtimeMs: 1 })
		io.files.set('Apple/b.md', { content: `${line({ startMs: t2 })}\n`, mtimeMs: 1 })
		const idx = indexWith()
		await idx.getAllRecords()
		io.files.set('Apple/a.md', {
			content: `${line({ startMs: t1 })}\n${line({ startMs: t1 + 60_000 })}\n`,
			mtimeMs: 2,
		})
		const records = await idx.getAllRecords()
		expect(io.readCalls.length).toBe(3) // only a.md re-read
		expect(io.readCalls[2]).toBe('Apple/a.md')
		expect(records.length).toBe(3) // 2 from a.md + 1 from b.md
	})

	test('drops records of deleted files and prunes the cache entry', async () => {
		io.files.set('Apple/a.md', { content: `${line({ startMs: t1 })}\n`, mtimeMs: 1 })
		io.files.set('Apple/b.md', { content: `${line({ startMs: t2 })}\n`, mtimeMs: 1 })
		const idx = indexWith()
		expect((await idx.getAllRecords()).length).toBe(2)

		io.files.delete('Apple/b.md')
		const afterDelete = await idx.getAllRecords()
		expect(afterDelete.length).toBe(1)
		expect(afterDelete[0].sourcePath).toBe('Apple/a.md')

		// re-add b.md with its OLD mtime: a pruned cache must force a fresh read
		io.files.set('Apple/b.md', { content: `${line({ startMs: t2 })}\n`, mtimeMs: 1 })
		await idx.getAllRecords()
		expect(io.readCalls.filter((p) => p === 'Apple/b.md').length).toBe(2)
	})

	test('skips a file that fails to read and keeps the rest', async () => {
		io.files.set('Apple/a.md', { content: `${line({ startMs: t1 })}\n`, mtimeMs: 1 })
		io.files.set('Apple/b.md', { content: `${line({ startMs: t2 })}\n`, mtimeMs: 1 })
		io.readErrors.add('Apple/b.md')
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
		const records = await indexWith().getAllRecords()
		expect(records.length).toBe(1)
		expect(records[0].sourcePath).toBe('Apple/a.md')
		expect(warn).toHaveBeenCalledTimes(1) // the failure is surfaced, not swallowed
		warn.mockRestore()
	})

	test('empty folder returns []', async () => {
		expect(await indexWith().getAllRecords()).toEqual([])
	})

	test('invalidateAll forces re-reads', async () => {
		io.files.set('Apple/a.md', { content: `${line()}\n`, mtimeMs: 1 })
		const idx = indexWith()
		await idx.getAllRecords()
		idx.invalidateAll()
		await idx.getAllRecords()
		expect(io.readCalls.length).toBe(2)
	})

	test('ignores enableLogging=false — history stays visible', async () => {
		io.files.set('Apple/a.md', { content: `${line()}\n`, mtimeMs: 1 })
		const records = await indexWith({ enableLogging: false }).getAllRecords()
		expect(records.length).toBe(1)
	})

	test('shares one in-flight promise across concurrent callers', async () => {
		io.files.set('Apple/a.md', { content: `${line()}\n`, mtimeMs: 1 })
		const idx = indexWith()
		const listSpy = vi.spyOn(io, 'list')
		const [a, b] = await Promise.all([idx.getAllRecords(), idx.getAllRecords()])
		expect(listSpy).toHaveBeenCalledTimes(1)
		expect(a).toEqual(b)
		listSpy.mockRestore()
	})

	test('clears the in-flight promise so serial calls list again', async () => {
		io.files.set('Apple/a.md', { content: `${line()}\n`, mtimeMs: 1 })
		const idx = indexWith()
		const listSpy = vi.spyOn(io, 'list')
		await idx.getAllRecords()
		await idx.getAllRecords()
		expect(listSpy).toHaveBeenCalledTimes(2)
		expect(io.readCalls.length).toBe(1) // mtime cache semantics unchanged
		listSpy.mockRestore()
	})

	test('M7/⑤: empty recordFolder is unconfigured — no whole-vault walk, empty index', async () => {
		// the real obsidianVaultIO.list('') recurses the ENTIRE vault root; the
		// guard must short-circuit before listing, not merely filter the result
		io.files.set('Anywhere/note.md', { content: `${line()}\n`, mtimeMs: 1 })
		const idx = indexWith({ recordFolder: '' })
		const listSpy = vi.spyOn(io, 'list')
		expect(await idx.getAllRecords()).toEqual([])
		expect(listSpy).not.toHaveBeenCalled()
		listSpy.mockRestore()
	})

	test('M7/⑤: whitespace-only recordFolder is treated as unconfigured too', async () => {
		const idx = indexWith({ recordFolder: '   ' })
		const listSpy = vi.spyOn(io, 'list')
		expect(await idx.getAllRecords()).toEqual([])
		expect(listSpy).not.toHaveBeenCalled()
		listSpy.mockRestore()
	})
})
