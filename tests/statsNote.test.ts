import { describe, expect, it } from 'vitest'
import { insertStatsBlock, parentFolderPath, removeStatsBlock, statsNotePath, STATS_NOTE_HEADING } from '../src/records/statsNote'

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