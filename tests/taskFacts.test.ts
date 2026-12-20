import { afterEach, describe, expect, test, vi } from 'vitest'
import { anchorPaths, TaskFactIndex } from '../src/records/taskFacts'
import type { VaultIO } from '../src/records/store'
import type { SessionRecord } from '../src/types'

/** in-memory VaultIO with programmable mtimes, read counters and read errors
    (same pattern as tests/recordIndex.test.ts) */
class FakeFactsIO implements VaultIO {
	files = new Map<string, { content: string; mtimeMs: number }>()
	readCalls: string[] = []
	statCalls: string[] = []
	readErrors = new Set<string>()
	statErrors = new Set<string>()

	async exists(): Promise<boolean> { return false }
	async mkdir(): Promise<void> { /* unused */ }
	async append(): Promise<void> { /* unused */ }
	async modify(): Promise<boolean> { return false }
	async list(): Promise<string[]> { return [] }

	async read(path: string): Promise<string | null> {
		this.readCalls.push(path)
		if (this.readErrors.has(path)) throw new Error(`EIO: ${path}`)
		return this.files.get(path)?.content ?? null
	}

	async stat(path: string): Promise<{ mtimeMs: number } | null> {
		this.statCalls.push(path)
		if (this.statErrors.has(path)) throw new Error(`EIO-stat: ${path}`)
		const f = this.files.get(path)
		return f ? { mtimeMs: f.mtimeMs } : null
	}
}

const row = (over: Partial<SessionRecord> = {}): SessionRecord => ({
	kind: 'focus', title: '', startMs: 0, endMs: 0, durationMinutes: 25,
	status: 'done', interruptions: 0, taskPath: null, taskBlockId: null, author: '', ...over,
})

afterEach(() => {
	vi.restoreAllMocks()
})

describe('anchorPaths', () => {
	test('keeps only paths of records with a block id, deduped and sorted', () => {
		const records = [
			row({ taskPath: 'B.md', taskBlockId: 'apple-b' }),
			row({ taskPath: 'A.md', taskBlockId: 'apple-a' }),
			row({ taskPath: 'A.md', taskBlockId: 'apple-a2' }),
			row({ taskPath: 'C.md', taskBlockId: null }),
			row({ taskPath: null, taskBlockId: null }),
		]
		expect(anchorPaths(records)).toEqual(['A.md', 'B.md'])
	})
})

describe('TaskFactIndex', () => {
	test('collects checked and unchecked estimated tasks with block ids', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '- [x] t (est:: 2) ^apple-a\n- [ ] u (est:: 3) ^apple-b\n', mtimeMs: 1 })
		const idx = new TaskFactIndex(io)
		expect(await idx.getFacts(['A.md'])).toEqual([
			{ path: 'A.md', blockId: 'apple-a', est: 2, checked: true },
			{ path: 'A.md', blockId: 'apple-b', est: 3, checked: false },
		])
	})

	test('skips tasks without a block id, with invalid est, or without est', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', {
			content: '- [ ] t (est:: 2)\n- [ ] t (est:: abc) ^apple-a\n- [ ] t ^apple-b\n',
			mtimeMs: 1,
		})
		const idx = new TaskFactIndex(io)
		expect(await idx.getFacts(['A.md'])).toEqual([])
	})

	test('skips fake task lines inside code fences', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '```\n- [ ] fake (est:: 2) ^apple-a\n```\n', mtimeMs: 1 })
		const idx = new TaskFactIndex(io)
		expect(await idx.getFacts(['A.md'])).toEqual([])
	})

	test('duplicate block id in one file → first occurrence wins', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', {
			content: '- [ ] t (est:: 2) ^apple-a\n- [x] t again (est:: 5) ^apple-a\n',
			mtimeMs: 1,
		})
		const idx = new TaskFactIndex(io)
		expect(await idx.getFacts(['A.md'])).toEqual([
			{ path: 'A.md', blockId: 'apple-a', est: 2, checked: false },
		])
	})

	test('same mtime → read once; changed mtime → re-read', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '- [ ] t (est:: 2) ^apple-a\n', mtimeMs: 1 })
		const idx = new TaskFactIndex(io)
		await idx.getFacts(['A.md'])
		await idx.getFacts(['A.md'])
		expect(io.readCalls).toEqual(['A.md'])
		io.files.set('A.md', { content: '- [x] t (est:: 4) ^apple-a\n', mtimeMs: 2 })
		expect(await idx.getFacts(['A.md'])).toEqual([
			{ path: 'A.md', blockId: 'apple-a', est: 4, checked: true },
		])
		expect(io.readCalls).toEqual(['A.md', 'A.md'])
	})

	test('vanished file is dropped, the rest still render', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '- [ ] t (est:: 2) ^apple-a\n', mtimeMs: 1 })
		io.files.set('B.md', { content: '- [ ] u (est:: 3) ^apple-b\n', mtimeMs: 1 })
		const idx = new TaskFactIndex(io)
		await idx.getFacts(['A.md', 'B.md'])
		io.files.delete('A.md')
		expect(await idx.getFacts(['A.md', 'B.md'])).toEqual([
			{ path: 'B.md', blockId: 'apple-b', est: 3, checked: false },
		])
	})

	test('read error skips the file without throwing and retries next time', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '- [ ] t (est:: 2) ^apple-a\n', mtimeMs: 1 })
		io.files.set('B.md', { content: '- [ ] u (est:: 3) ^apple-b\n', mtimeMs: 1 })
		io.readErrors.add('A.md')
		const idx = new TaskFactIndex(io)
		expect(await idx.getFacts(['A.md', 'B.md'])).toEqual([
			{ path: 'B.md', blockId: 'apple-b', est: 3, checked: false },
		])
		io.readErrors.delete('A.md')
		const facts = await idx.getFacts(['A.md', 'B.md'])
		expect(facts).toContainEqual({ path: 'A.md', blockId: 'apple-a', est: 2, checked: false })
	})

	test('est④: stat error skips the file without throwing and retries next time', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '- [ ] t (est:: 2) ^apple-a\n', mtimeMs: 1 })
		io.files.set('B.md', { content: '- [ ] u (est:: 3) ^apple-b\n', mtimeMs: 1 })
		io.statErrors.add('A.md')
		const idx = new TaskFactIndex(io)
		// a stat exception on ONE file must not reject the whole calibration view
		expect(await idx.getFacts(['A.md', 'B.md'])).toEqual([
			{ path: 'B.md', blockId: 'apple-b', est: 3, checked: false },
		])
		io.statErrors.delete('A.md')
		const facts = await idx.getFacts(['A.md', 'B.md'])
		expect(facts).toContainEqual({ path: 'A.md', blockId: 'apple-a', est: 2, checked: false })
	})

	test('paths no longer requested are pruned from the cache', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '- [ ] t (est:: 2) ^apple-a\n', mtimeMs: 1 })
		const idx = new TaskFactIndex(io)
		await idx.getFacts(['A.md'])
		await idx.getFacts([])
		// re-added with the SAME old mtime: a stale cache entry would skip the read
		await idx.getFacts(['A.md'])
		expect(io.readCalls).toEqual(['A.md', 'A.md'])
	})

	test('invalidateAll forces a re-read', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '- [ ] t (est:: 2) ^apple-a\n', mtimeMs: 1 })
		const idx = new TaskFactIndex(io)
		await idx.getFacts(['A.md'])
		idx.invalidateAll()
		await idx.getFacts(['A.md'])
		expect(io.readCalls).toEqual(['A.md', 'A.md'])
	})
})
describe('TaskFactIndex inflight coalescing (A2, P4 polish)', () => {
	test('concurrent getFacts with the same paths share one IO pass', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '- [ ] t (est:: 2) ^apple-a\n', mtimeMs: 1 })
		io.files.set('B.md', { content: '- [x] u (est:: 3) ^apple-b\n', mtimeMs: 1 })
		const idx = new TaskFactIndex(io)
		const [r1, r2] = await Promise.all([
			idx.getFacts(['A.md', 'B.md']),
			idx.getFacts(['A.md', 'B.md']),
		])
		expect(r1).toEqual(r2)
		expect(io.statCalls.filter((p) => p === 'A.md')).toHaveLength(1)
		expect(io.statCalls.filter((p) => p === 'B.md')).toHaveLength(1)
		expect(io.readCalls).toEqual(['A.md', 'B.md'])
	})

	test('sequential getFacts still re-stats after the inflight clears', async () => {
		const io = new FakeFactsIO()
		io.files.set('A.md', { content: '- [ ] t (est:: 2) ^apple-a\n', mtimeMs: 1 })
		const idx = new TaskFactIndex(io)
		await idx.getFacts(['A.md'])
		io.files.set('A.md', { content: '- [ ] t (est:: 5) ^apple-a\n', mtimeMs: 2 })
		const facts = await idx.getFacts(['A.md'])
		expect(facts[0].est).toBe(5)
		expect(io.statCalls.filter((p) => p === 'A.md')).toHaveLength(2)
	})
})
