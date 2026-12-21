/**
 * Pure markdown surgery for the stats note (design 2026-12-21): locate live
 * apple-stats fenced blocks and idempotently insert one per view. Zero
 * obsidian imports — the vault glue lives in main.ts.
 *
 * Fence tracking follows CommonMark: a fence closes only on a run of at
 * least as many backticks with no info string, so a ```apple-stats example
 * wrapped inside a ````markdown documentation fence is literal text, never
 * a live block.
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

const FENCE_RE = /^(`{3,})(.*)$/

function findStatsBlocks(lines: readonly string[]): FoundBlock[] {
	const blocks: FoundBlock[] = []
	let openLen = 0
	let start = -1
	let isStats = false
	let source: string[] = []
	for (let i = 0; i < lines.length; i++) {
		const m = FENCE_RE.exec(lines[i])
		if (m === null) {
			if (openLen > 0 && isStats) source.push(lines[i])
			continue
		}
		const len = m[1].length
		const info = m[2].trim()
		if (openLen === 0) {
			openLen = len
			start = i
			isStats = info === 'apple-stats'
			source = []
		} else if (len >= openLen && info === '') {
			if (isStats) {
				blocks.push({ start, end: i, view: parseStatsBlockParams(source.join('\n')).view })
			}
			openLen = 0
			isStats = false
		} else if (isStats) {
			// shorter fence inside an open fence: literal content
			source.push(lines[i])
		}
	}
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
	return base + '```apple-stats\nview: ' + view + '\n```\n'
}