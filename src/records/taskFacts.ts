import { collectTaskLines, parseTaskEstimate } from '../anchor/taskLine'
import type { SessionRecord } from '../types'
import type { VaultIO } from './store'

/** one estimated, block-anchored task line (est-vs-actual design §7) */
export interface TaskFact {
	path: string
	blockId: string
	est: number
	checked: boolean
}

/** distinct task paths that carry block-anchored records, lexicographically sorted */
export function anchorPaths(records: SessionRecord[]): string[] {
	const paths = new Set<string>()
	for (const r of records) {
		if (r.taskPath !== null && r.taskBlockId !== null) paths.add(r.taskPath)
	}
	return [...paths].sort()
}

/**
 * Task-line facts (estimate + checkbox state) for the files that records
 * anchor to — NOT a whole-vault scan (design §3). Same mtime-cache pattern
 * as RecordIndex: stat-only on cache hits, one unreadable file never breaks
 * the rest, vanished files drop out. A2 (P4 polish): concurrent getFacts
 * with the SAME path set share one in-flight load (multiple calibration
 * blocks render in one dirty pass; anchorPaths is sorted, so the same batch
 * of records yields the identical key). Different keys do not share — the
 * per-path cache stays idempotent and pruning only affects cache hits, never
 * values already returned (RecordIndex inflight precedent).
 */
export class TaskFactIndex {
	private cache = new Map<string, { mtimeMs: number; facts: TaskFact[] }>()
	private inflight: { key: string; promise: Promise<TaskFact[]> } | null = null

	constructor(private io: VaultIO) {}

	async getFacts(paths: string[]): Promise<TaskFact[]> {
		const key = paths.join('|')
		if (this.inflight !== null && this.inflight.key === key) return this.inflight.promise
		const promise = this.load(paths).finally(() => {
			// clear only OUR entry — a different-key load may have replaced it
			if (this.inflight?.promise === promise) this.inflight = null
		})
		this.inflight = { key, promise }
		return promise
	}

	private async load(paths: string[]): Promise<TaskFact[]> {
		const out: TaskFact[] = []
		for (const path of paths) {
			let st: { mtimeMs: number } | null
			try {
				st = await this.io.stat(path)
			} catch (e) {
				// est④: a stat exception on one file must not reject the whole
				// calibration view — skip it, retry next render (read-tolerance precedent)
				console.warn(`Apple Timer: could not stat ${path} for task estimates`, e)
				continue
			}
			if (st === null) {
				this.cache.delete(path)
				continue
			}
			let entry = this.cache.get(path)
			if (entry === undefined || entry.mtimeMs !== st.mtimeMs) {
				let content: string | null
				try {
					content = await this.io.read(path)
				} catch (e) {
					// one broken file must not break the view; not cached, so
					// the next render retries it (RecordIndex precedent)
					console.warn(`Apple Timer: could not read ${path} for task estimates`, e)
					continue
				}
				if (content === null) {
					this.cache.delete(path)
					continue
				}
				entry = { mtimeMs: st.mtimeMs, facts: scanFacts(path, content) }
				this.cache.set(path, entry)
			}
			out.push(...entry.facts)
		}
		// prune entries no longer requested, so a re-added file with an
		// old-looking mtime is never served stale (RecordIndex precedent)
		const live = new Set(paths)
		for (const key of this.cache.keys()) {
			if (!live.has(key)) this.cache.delete(key)
		}
		return out
	}

	invalidateAll(): void {
		this.cache.clear()
	}
}

/** block-anchored task lines with a valid estimate; first block id occurrence wins */
function scanFacts(path: string, content: string): TaskFact[] {
	const out: TaskFact[] = []
	const seen = new Set<string>()
	for (const { parsed } of collectTaskLines(content.split('\n'))) {
		if (parsed.blockId === null || seen.has(parsed.blockId)) continue
		const est = parseTaskEstimate(parsed.text)
		if (est === null) continue
		seen.add(parsed.blockId)
		out.push({ path, blockId: parsed.blockId, est, checked: parsed.checked })
	}
	return out
}