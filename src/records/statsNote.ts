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
	/** line index of the closing fence */
	end: number
	view: string
}

const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/

function findStatsBlocks(lines: readonly string[]): FoundBlock[] {
	const blocks: FoundBlock[] = []
	let openChar = ''
	let openLen = 0
	let start = -1
	let isStats = false
	let source: string[] = []
	const close = (end: number): void => {
		if (isStats) {
			blocks.push({ start, end, view: parseStatsBlockParams(source.join('\n')).view })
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
	if (openLen > 0 && isStats) close(lines.length - 1)
	return blocks
}

/**
 * Append the view's block unless a block of that view already exists
 * (idempotent — an empty block counts as heatmap, and user-edited params
 * still identify their view). User content is never rewritten.
 */
export function insertStatsBlock(text: string, view: StatsViewName): string {
	const lines = text.split(/\r?\n/)
	if (findStatsBlocks(lines).some((b) => b.view === view)) return text
	let base = text
	if (base !== '' && !base.endsWith('\n')) base += '\n'
	if (base.trim() !== '' && !base.endsWith('\n\n')) base += '\n'
	// heatmap defaults to the GitHub-style rolling year (past 365 days) in the
	// stats note (2026-12-21); hand-pasted blocks keep the parser's 90d default
	const params = view === 'heatmap' ? 'view: heatmap\nrange: year' : `view: ${view}`
	return base + '```apple-stats\n' + params + '\n```\n'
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