import { parseRecordLines } from './format'
import type { Settings } from '../settings'
import type { SessionRecord } from '../types'
import type { VaultIO } from './store'

/**
 * A parsed record plus the log file it came from (provenance). The apple-stats
 * click-fallback opens this file when the canonical rotation path is gone
 * (mixed layouts after a rotation change); the attention-badge and orchard
 * features reuse the same index.
 */
export type IndexedRecord = SessionRecord & { sourcePath: string }

/**
 * Whole-folder record index with an mtime cache (apple-stats design §7.2).
 *
 * Lists every `.md` under `recordFolder` instead of computing rotation file
 * paths, so mixed layouts (the user changed rotation mid-history), renames
 * and manual edits all stay visible. Each file is parsed at most once per
 * content change (stat-only on cache hits), identical rows across files are
 * deduped — iCloud sync conflict copies (`2026-12 2.md`) must not double a
 * day — and a single unreadable file never breaks the whole index.
 *
 * Deliberately NOT gated by enableLogging: turning logging off stops future
 * writes, it does not hide history.
 */
export class RecordIndex {
	private cache = new Map<string, { mtimeMs: number; records: IndexedRecord[] }>()
	/** concurrent consumers (stats blocks, badges, orchard) share one load */
	private inflight: Promise<IndexedRecord[]> | null = null

	constructor(
		private io: VaultIO,
		private getSettings: () => Settings
	) {}

	async getAllRecords(): Promise<IndexedRecord[]> {
		if (this.inflight !== null) return this.inflight
		this.inflight = this.load().finally(() => {
			this.inflight = null
		})
		return this.inflight
	}

	private async load(): Promise<IndexedRecord[]> {
		const folder = this.getSettings().recordFolder.replace(/\/+$/, '').trim()
		// M7/⑤: an empty (or whitespace-only) log folder is unconfigured. The real
		// vault adapter's list('') recurses the ENTIRE vault root, indexing every
		// note — expensive and wrong. Short-circuit to an empty index instead;
		// stats stay blank until a folder is set (writes still land at vault root).
		if (folder === '') return []
		const paths = await this.io.list(folder) // sorted → dedupe "keep first" is deterministic
		const out: IndexedRecord[] = []
		const seen = new Set<string>()
		for (const path of paths) {
			const st = await this.io.stat(path)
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
					// one broken file must not break the index; not cached, so
					// the next render retries it
					console.warn(`Apple Timer: could not read ${path} for the stats index`, e)
					continue
				}
				if (content === null) {
					this.cache.delete(path)
					continue
				}
				entry = {
					mtimeMs: st.mtimeMs,
					records: parseRecordLines(content).map((r) => ({ ...r, sourcePath: path })),
				}
				this.cache.set(path, entry)
			}
			for (const r of entry.records) {
				// ms-precision start makes accidental collisions between two
				// real sessions practically impossible
				const key = `${r.startMs}|${r.endMs}|${r.kind}|${r.author}`
				if (seen.has(key)) continue
				seen.add(key)
				out.push(r)
			}
		}
		// prune cache entries whose file vanished from the folder listing, so a
		// re-created file with an old-looking mtime is never served stale
		const live = new Set(paths)
		for (const path of this.cache.keys()) {
			if (!live.has(path)) this.cache.delete(path)
		}
		return out
	}

	invalidateAll(): void {
		this.cache.clear()
	}
}
