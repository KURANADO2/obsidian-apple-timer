import { describe, expect, it } from 'vitest'
import { insertStatsBlock, removeStatsBlock, statsNotePath, STATS_NOTE_HEADING } from '../src/records/statsNote'

const block = (view: string) => '```apple-stats\nview: ' + view + '\n```'

describe('insertStatsBlock', () => {
	it('appends the block after a heading, one blank line apart', () => {
		expect(insertStatsBlock(STATS_NOTE_HEADING + '\n', 'heatmap'))
			.toBe('# Apple stats\n\n' + block('heatmap') + '\n')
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
			.toBe(text + '\n' + block('heatmap') + '\n')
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