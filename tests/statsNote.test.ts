import { describe, expect, it } from 'vitest'
import { DEFAULT_STATS_ORDER, dragDropIndex, initialStatsNote, insertStatsBlock, moveStatsView, normalizeStatsOrder, parentFolderPath, removeStatsBlock, reorderStatsBlocks, statsNotePath, STATS_NOTE_HEADING } from '../src/records/statsNote'

const block = (view: string) => '```apple-stats\nview: ' + view + '\n```'
/** the heatmap toggle inserts the current-calendar-year variant (2026-12-21) */
const heatmapBlock = '```apple-stats\nview: heatmap\nrange: year\n```'

describe('insertStatsBlock', () => {
	it('appends the block after a heading, one blank line apart', () => {
		expect(insertStatsBlock(STATS_NOTE_HEADING + '\n', 'heatmap'))
			.toBe('# Apple stats\n\n' + heatmapBlock + '\n')
	})
	it('does not duplicate a legacy plain heatmap block (view match, not template match)', () => {
		const text = '# Apple stats\n\n' + block('heatmap') + '\n'
		expect(insertStatsBlock(text, 'heatmap')).toBe(text)
	})
	it('is idempotent when a block of the same view exists, even with edited params', () => {
		const text = '# Apple stats\n\n```apple-stats\nview: heatmap\nrange: 30d\n```\n'
		expect(insertStatsBlock(text, 'heatmap')).toBe(text)
	})
	it('treats an empty apple-stats block as heatmap (no duplicate insert)', () => {
		const text = '```apple-stats\n```\n'
		expect(insertStatsBlock(text, 'heatmap')).toBe(text)
	})
	it('keeps user text and other-view blocks untouched', () => {
		const text = '# My page\n\nmy notes\n\n' + block('orchard') + '\n'
		expect(insertStatsBlock(text, 'week'))
			.toBe(text + '\n' + block('week') + '\n')
	})
	it('ignores an apple-stats example wrapped in a longer markdown fence', () => {
		const text = '````markdown\n' + block('heatmap') + '\n````\n'
		expect(insertStatsBlock(text, 'heatmap'))
			.toBe(text + '\n' + heatmapBlock + '\n')
	})
})

describe('removeStatsBlock', () => {
	it('removes the matching block and restores the original text (round-trip)', () => {
		const base = '# Apple stats\n'
		expect(removeStatsBlock(insertStatsBlock(base, 'heatmap'), 'heatmap')).toBe(base)
	})
	it('removes only the first block when the same view appears twice', () => {
		const text = block('heatmap') + '\n\nuser line\n\n' + block('heatmap') + '\n'
		expect(removeStatsBlock(text, 'heatmap')).toBe('user line\n\n' + block('heatmap') + '\n')
	})
	it('leaves other blocks and user text intact, one blank line between survivors', () => {
		const text = '# Apple stats\n\n' + block('heatmap') + '\n\n' + block('orchard') + '\n'
		expect(removeStatsBlock(text, 'heatmap')).toBe('# Apple stats\n\n' + block('orchard') + '\n')
	})
	it('is a no-op when no block matches', () => {
		const text = '# Apple stats\n\n' + block('orchard') + '\n'
		expect(removeStatsBlock(text, 'heatmap')).toBe(text)
	})
	it('removes an empty apple-stats block as heatmap', () => {
		expect(removeStatsBlock('```apple-stats\n```\n', 'heatmap')).toBe('')
	})
	it('never touches a wrapped documentation example', () => {
		const text = '````markdown\n' + block('heatmap') + '\n````\n'
		expect(removeStatsBlock(text, 'heatmap')).toBe(text)
	})
})

describe('statsNotePath', () => {
	it('joins, trims and defaults', () => {
		expect(statsNotePath('Apple')).toBe('Apple/apple-stats.md')
		expect(statsNotePath(' Apple/ ')).toBe('Apple/apple-stats.md')
		expect(statsNotePath('')).toBe('apple-stats.md')
	})
})

describe('parentFolderPath', () => {
	it('returns empty string for a vault-root path (no garbage folder)', () => {
		expect(parentFolderPath('apple-stats.md')).toBe('')
		expect(parentFolderPath('Apple/apple-stats.md')).toBe('Apple')
		expect(parentFolderPath('A/B/apple-stats.md')).toBe('A/B')
	})
})

describe('fence scanner CommonMark edges (final review Critical 1)', () => {
	it('never touches a tilde-wrapped documentation example', () => {
		const text = '~~~markdown\n' + block('heatmap') + '\n~~~\n'
		expect(removeStatsBlock(text, 'heatmap')).toBe(text)
		expect(insertStatsBlock(text, 'heatmap')).toBe(text + '\n' + heatmapBlock + '\n')
	})
	it('recognizes a live tilde apple-stats fence', () => {
		const text = '~~~apple-stats\nview: heatmap\n~~~\n'
		expect(insertStatsBlock(text, 'heatmap')).toBe(text)
		expect(removeStatsBlock(text, 'heatmap')).toBe('')
	})
	it('recognizes a list-indented live block (2 spaces)', () => {
		const text = '- item\n  ```apple-stats\n  view: heatmap\n  ```\n'
		expect(insertStatsBlock(text, 'heatmap')).toBe(text)
		expect(removeStatsBlock(text, 'heatmap')).toBe('- item\n')
	})
	it('an indented closing fence does not swallow later blocks and user text', () => {
		const text = '```apple-stats\nview: heatmap\n   ```\n\nuser paragraph\n\n' + block('orchard') + '\n'
		expect(removeStatsBlock(text, 'orchard'))
			.toBe('```apple-stats\nview: heatmap\n   ```\n\nuser paragraph\n')
	})
	it('inline code with backticks in the info string opens no phantom fence', () => {
		const text = '```foo``` is inline code\n\n' + block('orchard') + '\n'
		expect(removeStatsBlock(text, 'orchard')).toBe('```foo``` is inline code\n')
	})
	it('an unclosed apple-stats fence counts as a live block (no append inside it)', () => {
		const text = '```apple-stats\nview: heatmap\n'
		expect(insertStatsBlock(text, 'heatmap')).toBe(text)
		expect(removeStatsBlock(text, 'heatmap')).toBe('')
	})
})
describe('normalizeStatsOrder', () => {
	it('filters unknown, dedupes, appends missing in default order', () => {
		expect(normalizeStatsOrder(['week', 'banana', 'week', 'heatmap']))
			.toEqual(['week', 'heatmap', 'orchard', 'calibration', 'interruptions'])
		expect(normalizeStatsOrder(null)).toEqual([...DEFAULT_STATS_ORDER])
		expect(normalizeStatsOrder('heatmap')).toEqual([...DEFAULT_STATS_ORDER])
	})
})

describe('reorderStatsBlocks', () => {
	it('swaps block contents into slots, user text and edited params verbatim', () => {
		const text = '# Apple stats\n\n' + heatmapBlock + '\n\nmy note between\n\n'
			+ '```apple-stats\nview: orchard\nyear: 2025\n```\n'
		expect(reorderStatsBlocks(text, ['orchard', 'heatmap', 'week', 'calibration', 'interruptions']))
			.toBe('# Apple stats\n\n```apple-stats\nview: orchard\nyear: 2025\n```\n\nmy note between\n\n' + heatmapBlock + '\n')
	})
	it('handles different-length blocks and moves only the first duplicate', () => {
		const dup = '```apple-stats\nview: heatmap\nrange: 30d\n```'
		const text = block('heatmap') + '\n\n' + dup + '\n\n' + block('orchard') + '\n'
		const out = reorderStatsBlocks(text, ['orchard', 'heatmap', 'week', 'calibration', 'interruptions'])
		expect(out).toBe(block('orchard') + '\n\n' + dup + '\n\n' + block('heatmap') + '\n')
	})
	it('is a verbatim no-op for 0 or 1 managed blocks', () => {
		const one = '# t\n\n' + block('week') + '\n'
		expect(reorderStatsBlocks(one, [...DEFAULT_STATS_ORDER])).toBe(one)
		expect(reorderStatsBlocks('# t\n', [...DEFAULT_STATS_ORDER])).toBe('# t\n')
	})
	it('ignores wrapped documentation examples', () => {
		const text = '~~~markdown\n' + block('heatmap') + '\n~~~\n\n' + block('orchard') + '\n'
		expect(reorderStatsBlocks(text, ['orchard', 'heatmap', 'week', 'calibration', 'interruptions'])).toBe(text)
	})
})

describe('moveStatsView', () => {
	it('returns a new array, clamps boundaries', () => {
		const o = [...DEFAULT_STATS_ORDER]
		expect(moveStatsView(o, 'heatmap', 4)).toEqual(['orchard', 'week', 'calibration', 'interruptions', 'heatmap'])
		expect(moveStatsView(o, 'heatmap', -1)[0]).toBe('heatmap')
		expect(moveStatsView(o, 'interruptions', 99)[4]).toBe('interruptions')
		expect(o).toEqual([...DEFAULT_STATS_ORDER])
	})
})

describe('insertStatsBlock with order', () => {
	const ORD = [...DEFAULT_STATS_ORDER]
	it('inserts at the ordered position between existing managed blocks', () => {
		const text = '# t\n\n' + block('orchard') + '\n\n' + block('interruptions') + '\n'
		expect(insertStatsBlock(text, 'week', ORD))
			.toBe('# t\n\n' + block('orchard') + '\n\n' + block('week') + '\n\n' + block('interruptions') + '\n')
	})
	it('inserts before the first later block when no earlier block exists', () => {
		const text = '# t\n\n' + block('orchard') + '\n'
		expect(insertStatsBlock(text, 'heatmap', ORD))
			.toBe('# t\n\n' + heatmapBlock + '\n\n' + block('orchard') + '\n')
	})
	it('inserts after the last earlier block when no later block exists', () => {
		const text = '# t\n\n' + block('orchard') + '\n'
		expect(insertStatsBlock(text, 'interruptions', ORD))
			.toBe('# t\n\n' + block('orchard') + '\n\n' + block('interruptions') + '\n')
	})
	it('appends at end when no managed blocks exist; legacy two-arg call unchanged', () => {
		expect(insertStatsBlock('# t\n', 'week', ORD)).toBe('# t\n\n' + block('week') + '\n')
		expect(insertStatsBlock('# t\n\n' + block('orchard') + '\n', 'week')).toBe('# t\n\n' + block('orchard') + '\n\n' + block('week') + '\n')
	})
})

describe('dragDropIndex (final review: indicator/landing consistency)', () => {
	it('downward drag lands above the target; upward and self-drop unchanged', () => {
		expect(dragDropIndex(0, 4)).toBe(3)
		expect(dragDropIndex(4, 0)).toBe(0)
		expect(dragDropIndex(2, 2)).toBe(2)
	})
})

describe('unclosed fence guard (final review: do not worsen a broken fence)', () => {
	const ORD = [...DEFAULT_STATS_ORDER]
	it('reorder is a verbatim no-op when a managed block is unclosed', () => {
		const text = block('orchard') + '\n\n```apple-stats\nview: heatmap\n'
		expect(reorderStatsBlocks(text, ORD)).toBe(text)
	})
	it('order-aware insert never anchors on an unclosed block', () => {
		const text = block('orchard') + '\n\n```apple-stats\nview: heatmap\n'
		expect(insertStatsBlock(text, 'heatmap', ORD)).toBe(text)
		expect(insertStatsBlock(text, 'week', ORD))
			.toBe(block('orchard') + '\n\n' + block('week') + '\n\n```apple-stats\nview: heatmap\n')
	})
})

describe('initialStatsNote (defaults-on first load)', () => {
	it('writes the heading plus enabled blocks in settings order', () => {
		expect(initialStatsNote(['week', 'heatmap'], ['week', 'heatmap', 'orchard', 'calibration', 'interruptions']))
			.toBe('# Apple stats\n\n' + block('week') + '\n\n' + heatmapBlock + '\n')
	})
	it('heading only when nothing is enabled', () => {
		expect(initialStatsNote([], [...DEFAULT_STATS_ORDER])).toBe('# Apple stats\n')
	})
})
