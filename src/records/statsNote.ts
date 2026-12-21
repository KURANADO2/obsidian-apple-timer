/**
 * Pure markdown surgery for the stats note (design 2026-12-21): locate live
 * apple-stats fenced blocks and idempotently insert one per view. Zero
 * obsidian imports — the vault glue lives in main.ts.
 *
 * Fence tracking follows CommonMark: backtick and tilde fences, up to 3
 * leading spaces, a closer of the same character at least as long with no
 * info string, and no backticks in a backtick fence's info. A ```apple-stats
 * example wrapped inside a longer ````markdown or ~~~ documentation fence is
 * literal text, never a live block.
 */
import { parseStatsBlockParams } from './heatmap'

export type StatsViewName = 'heatmap' | 'orchard' | 'week' | 'calibration' | 'interruptions'

/** H1 written when the stats note is first created */
export const STATS_NOTE_HEADING = '# Apple stats'

interface FoundBlock {
	/** line index of the opening fence */
	start: number
	/** line index of the closing fence (last line when unclosed at EOF) */
	end: number
	view: string
	/** false when the fence runs unclosed to EOF — such a block must never be
	 * moved or anchored on: reordering it would swallow the blocks after it */
	closed: boolean
}

const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/

function findStatsBlocks(lines: readonly string[]): FoundBlock[] {
	const blocks: FoundBlock[] = []
	let openChar = ''
	let openLen = 0
	let start = -1
	let isStats = false
	let source: string[] = []
	const close = (end: number, closed = true): void => {
		if (isStats) {
			blocks.push({ start, end, view: parseStatsBlockParams(source.join('\n')).view, closed })
		}
		openChar = ''
		openLen = 0
		isStats = false
	}
	for (let i = 0; i < lines.length; i++) {
		const m = FENCE_RE.exec(lines[i])
		if (m !== null) {
			const run = m[2]
			const info = m[3]
			if (openLen === 0) {
				// CommonMark: a backtick fence's info string may not contain backticks
				// (```foo``` is inline code, not an opener)
				if (run[0] === '`' && info.includes('`')) continue
				openChar = run[0]
				openLen = run.length
				start = i
				isStats = info.trim() === 'apple-stats'
				source = []
				continue
			}
			// closing fence: same character, at least as long, no info string;
			// up to 3 leading spaces are allowed on both opener and closer
			if (run[0] === openChar && run.length >= openLen && info.trim() === '') {
				close(i)
				continue
			}
			if (isStats) source.push(lines[i])
			continue
		}
		if (openLen > 0 && isStats) source.push(lines[i])
	}
	// CommonMark: an unclosed fence runs to the end of the document — treat it
	// as a live block so insert stays idempotent and remove can clear it
	if (openLen > 0 && isStats) close(lines.length - 1, false)
	return blocks
}

/**
 * Append the view's block unless a block of that view already exists
 * (idempotent — an empty block counts as heatmap, and user-edited params
 * still identify their view). User content is never rewritten.
 * With `order`, the block lands at its ordered position among the managed
 * blocks present (after the last earlier one, else before the first later
 * one); without managed blocks — or without `order` — it appends at the end.
 */
export function insertStatsBlock(text: string, view: StatsViewName, order?: readonly StatsViewName[]): string {
	const lines = text.split(/\r?\n/)
	const blocks = findStatsBlocks(lines)
	if (blocks.some((b) => b.view === view)) return text
	// heatmap defaults to the GitHub-style rolling year (past 365 days) in the
	// stats note (2026-12-21); hand-pasted blocks keep the parser's 90d default
	const params = view === 'heatmap' ? 'view: heatmap\nrange: year' : `view: ${view}`
	const blockLines = ['```apple-stats', ...params.split('\n'), '```']
	if (order !== undefined) {
		const managed: FoundBlock[] = []
		const seen = new Set<string>()
		for (const b of blocks) {
			if (b.closed && (DEFAULT_STATS_ORDER as readonly string[]).includes(b.view) && !seen.has(b.view)) {
				seen.add(b.view)
				managed.push(b)
			}
		}
		const idx = (v: string): number => {
			const i = order.indexOf(v as StatsViewName)
			return i < 0 ? DEFAULT_STATS_ORDER.indexOf(v as StatsViewName) : i
		}
		const newIdx = idx(view)
		const earlier = managed.filter((b) => idx(b.view) < newIdx)
		const later = managed.filter((b) => idx(b.view) > newIdx)
		if (earlier.length > 0 || later.length > 0) {
			const out = [...lines]
			if (earlier.length > 0) {
				const anchor = earlier.reduce((a, b) => (idx(a.view) >= idx(b.view) ? a : b))
				let at = anchor.end + 1
				// an existing blank right after the anchor becomes the leading
				// separator — insert AFTER it, not before (it would be pushed behind)
				if (at < out.length && out[at] === '') at++
				if (at <= out.length && at > anchor.end + 1) {
					out.splice(at, 0, ...blockLines)
					const after = at + blockLines.length
					if (after < out.length && out[after] !== '') out.splice(after, 0, '')
				} else {
					out.splice(anchor.end + 1, 0, '', ...blockLines, '')
				}
			} else {
				const anchor = later.reduce((a, b) => (idx(a.view) <= idx(b.view) ? a : b))
				const at = anchor.start
				const lead = at > 0 && out[at - 1] !== '' ? [''] : []
				out.splice(at, 0, ...lead, ...blockLines, '')
			}
			if (out[out.length - 1] !== '') out.push('')
			return out.join('\n')
		}
	}
	let base = text
	if (base !== '' && !base.endsWith('\n')) base += '\n'
	if (base.trim() !== '' && !base.endsWith('\n\n')) base += '\n'
	return base + blockLines.join('\n') + '\n'
}

/**
 * Remove the FIRST block of the view (duplicates can only come from the
 * user's own paste). Only the splice seam is tidied — blank lines elsewhere
 * in the note are user content and stay. No match → text unchanged.
 */
export function removeStatsBlock(text: string, view: StatsViewName): string {
	const lines = text.split(/\r?\n/)
	const target = findStatsBlocks(lines).find((b) => b.view === view)
	if (target === undefined) return text
	const kept = [...lines.slice(0, target.start), ...lines.slice(target.end + 1)]
	// collapse the blank-line run at the seam to one
	const j = target.start
	while (j > 0 && j < kept.length && kept[j] === '' && kept[j - 1] === '') {
		kept.splice(j, 1)
	}
	while (kept.length > 0 && kept[0] === '') kept.shift()
	while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop()
	return kept.length === 0 ? '' : kept.join('\n') + '\n'
}

/** vault-relative stats note path; empty folder means vault root */
export function statsNotePath(folder: string): string {
	const f = folder.trim().replace(/\/+$/, '')
	return f === '' ? 'apple-stats.md' : `${f}/apple-stats.md`
}

/** parent folder of a vault path; '' when the path sits at the vault root
 * (a naive slice(0, lastIndexOf('/')) would chop the filename's last char) */
export function parentFolderPath(path: string): string {
	const slash = path.lastIndexOf('/')
	return slash < 0 ? '' : path.slice(0, slash)
}

/** default settings/note order of the five charts (ordering design 2026-12-21) */
export const DEFAULT_STATS_ORDER: readonly StatsViewName[] = ['heatmap', 'orchard', 'week', 'calibration', 'interruptions']

/** sanitize a loaded statsOrder: keep known views once each (first wins),
 * append any missing in default order; non-array input falls back entirely */
export function normalizeStatsOrder(raw: unknown): StatsViewName[] {
	const seen: StatsViewName[] = []
	if (Array.isArray(raw)) {
		for (const v of raw) {
			if (typeof v === 'string' && (DEFAULT_STATS_ORDER as readonly string[]).includes(v) && !seen.includes(v as StatsViewName)) {
				seen.push(v as StatsViewName)
			}
		}
	}
	for (const v of DEFAULT_STATS_ORDER) {
		if (!seen.includes(v)) seen.push(v)
	}
	return seen
}

/** move a view to toIndex in a copy of order; index clamped, original untouched */
export function moveStatsView(order: readonly StatsViewName[], view: StatsViewName, toIndex: number): StatsViewName[] {
	const next = [...order]
	const from = next.indexOf(view)
	if (from < 0) return next
	next.splice(from, 1)
	next.splice(Math.max(0, Math.min(toIndex, next.length)), 0, view)
	return next
}

/** drag-drop landing index: the dragged row lands ABOVE the target row, matching
 * the border-top indicator. Downward drags shift by one because moveStatsView
 * removes before inserting; upward and self-drops are unchanged. */
export function dragDropIndex(fromIndex: number, targetIndex: number): number {
	return fromIndex < targetIndex ? targetIndex - 1 : targetIndex
}

/** first-load note content (defaults-on design 2026-12-21): H1 plus the enabled
 * views' blocks in settings order; composed through insertStatsBlock so the
 * heatmap keeps its range: year template */
export function initialStatsNote(enabledViews: readonly StatsViewName[], order: readonly StatsViewName[]): string {
	const enabled = new Set(enabledViews)
	let text = STATS_NOTE_HEADING + '\n'
	for (const v of order) {
		if (enabled.has(v)) text = insertStatsBlock(text, v, order)
	}
	return text
}

/**
 * Reorder the managed blocks into `order` by SLOT SWAP: each managed view's
 * first live block owns its line range; the desired sequence's verbatim lines
 * (user-edited params included) are re-emitted into those ranges. User text
 * between/around blocks, blank lines, and duplicate blocks stay put.
 */
export function reorderStatsBlocks(text: string, order: readonly StatsViewName[]): string {
	const lines = text.split(/\r?\n/)
	const slots: FoundBlock[] = []
	const seen = new Set<string>()
	for (const b of findStatsBlocks(lines)) {
		// an unclosed fence never participates: moving it would swallow every
		// block after it (final review 2026-12-21) — leave the note verbatim
		if (!b.closed) return text
		if ((DEFAULT_STATS_ORDER as readonly string[]).includes(b.view) && !seen.has(b.view)) {
			seen.add(b.view)
			slots.push(b)
		}
	}
	if (slots.length <= 1) return text
	const idx = (v: string): number => {
		const i = order.indexOf(v as StatsViewName)
		return i < 0 ? DEFAULT_STATS_ORDER.indexOf(v as StatsViewName) : i
	}
	const desired = [...slots].sort((a, b) => idx(a.view) - idx(b.view))
	const contents = desired.map((b) => lines.slice(b.start, b.end + 1))
	const slotByStart = new Map(slots.map((b, i) => [b.start, i]))
	const out: string[] = []
	let i = 0
	while (i < lines.length) {
		const slotIdx = slotByStart.get(i)
		if (slotIdx !== undefined) {
			out.push(...contents[slotIdx])
			i = slots[slotIdx].end + 1
		} else {
			out.push(lines[i])
			i++
		}
	}
	return out.join('\n')
}