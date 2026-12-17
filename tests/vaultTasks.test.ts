import { describe, expect, test } from 'vitest'
import { buildVaultTaskItems } from '../src/anchor/vaultTasks'

describe('buildVaultTaskItems', () => {
	test('merges open tasks across files, keeping path and line number', () => {
		const items = buildVaultTaskItems([
			{ path: 'A.md', content: '- [ ] alpha\n- [x] done\n- [ ] beta' },
			{ path: 'B.md', content: 'text\n- [ ] gamma' },
		])
		expect(items.map((i) => [i.path, i.lineNo, i.parsed.text])).toEqual([
			['A.md', 0, 'alpha'], ['A.md', 2, 'beta'], ['B.md', 1, 'gamma'],
		])
	})
	test('checked [x] and [X] are excluded', () => {
		expect(buildVaultTaskItems([{ path: 'A.md', content: '- [x] a\n- [X] b' }])).toEqual([])
	})
	test('task lines inside code fences are excluded', () => {
		expect(buildVaultTaskItems([{ path: 'A.md', content: '```\n- [ ] fake\n```\n- [ ] real' }])
			.map((i) => i.parsed.text)).toEqual(['real'])
	})
	test('custom checkbox states are not parsed (shared parser only knows standard ones)', () => {
		expect(buildVaultTaskItems([{ path: 'A.md', content: '- [/] half\n- [-] cancelled' }])).toEqual([])
	})
	test('empty input → empty list', () => {
		expect(buildVaultTaskItems([])).toEqual([])
		expect(buildVaultTaskItems([{ path: 'A.md', content: 'no tasks here' }])).toEqual([])
	})
})