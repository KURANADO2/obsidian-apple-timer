import { describe, expect, test } from 'vitest'
import { childIndentFor, collectTaskLines, ensureBlockId, isInsideCodeFence, newBlockId, parseTaskEstimate, parseTaskLine, setTaskEstimate, stripTaskEstimate } from '../src/anchor/taskLine'

describe('parseTaskLine', () => {
	test('standard unchecked task', () => {
		expect(parseTaskLine('- [ ] Buy milk')).toEqual({
			indent: '',
			bullet: '-',
			checked: false,
			text: 'Buy milk',
			blockId: null,
		})
	})

	test('tab-indented task keeps its indent', () => {
		expect(parseTaskLine('\t- [ ] Sub task')).toMatchObject({ indent: '\t', text: 'Sub task' })
	})

	test('space-indented * bullet, checked lowercase x', () => {
		expect(parseTaskLine('  * [x] Done task')).toEqual({
			indent: '  ',
			bullet: '*',
			checked: true,
			text: 'Done task',
			blockId: null,
		})
	})

	test('+ bullet is supported', () => {
		expect(parseTaskLine('+ [ ] Plus task')).toMatchObject({ bullet: '+', text: 'Plus task' })
	})

	test('uppercase [X] counts as checked', () => {
		expect(parseTaskLine('- [X] Uppercase')).toMatchObject({ checked: true, text: 'Uppercase' })
	})

	test('existing pomo block reference is extracted, text stays clean', () => {
		expect(parseTaskLine('- [ ] Task text ^pomo-abc123')).toMatchObject({
			text: 'Task text',
			blockId: 'pomo-abc123',
		})
	})

	test('foreign block reference is extracted too', () => {
		expect(parseTaskLine('- [ ] Task ^custom-id')).toMatchObject({
			text: 'Task',
			blockId: 'custom-id',
		})
	})

	test('trailing whitespace is not part of the text', () => {
		expect(parseTaskLine('- [ ] Padded task   ')).toMatchObject({ text: 'Padded task', blockId: null })
	})

	test('non-task lines return null', () => {
		expect(parseTaskLine('- plain list item')).toBeNull()
		expect(parseTaskLine('# Heading')).toBeNull()
		expect(parseTaskLine('- []')).toBeNull()
		expect(parseTaskLine('1. numbered item')).toBeNull()
		expect(parseTaskLine('just a paragraph')).toBeNull()
	})
})

describe('isInsideCodeFence', () => {
	test('no preceding lines → outside', () => {
		expect(isInsideCodeFence([])).toBe(false)
	})

	test('one opening fence → inside', () => {
		expect(isInsideCodeFence(['```'])).toBe(true)
		expect(isInsideCodeFence(['some text', '~~~'])).toBe(true)
	})

	test('balanced fences → outside', () => {
		expect(isInsideCodeFence(['```ts', 'const a = 1', '```'])).toBe(false)
	})

	test('indented fence markers count', () => {
		expect(isInsideCodeFence(['  ```'])).toBe(true)
	})

	test('inline backticks are not fences', () => {
		expect(isInsideCodeFence(['use `code` inline'])).toBe(false)
	})
})

describe('newBlockId', () => {
	test('fixed rng produces a deterministic id', () => {
		expect(newBlockId(() => 0)).toBe('apple-aaaaaa')
	})

	test('default rng produces apple- + 6 lowercase alphanumeric chars', () => {
		for (let i = 0; i < 20; i++) {
			expect(newBlockId()).toMatch(/^apple-[a-z0-9]{6}$/)
		}
	})
})

describe('ensureBlockId', () => {
	test('appends a generated block reference when the line has none', () => {
		expect(ensureBlockId('- [ ] Task', () => 'pomo-x1y2z3')).toEqual({
			line: '- [ ] Task ^pomo-x1y2z3',
			blockId: 'pomo-x1y2z3',
			changed: true,
		})
	})

	test('trailing whitespace is trimmed before appending', () => {
		expect(ensureBlockId('- [ ] Task   ', () => 'pomo-x1y2z3').line).toBe('- [ ] Task ^pomo-x1y2z3')
	})

	test('existing pomo block reference is left untouched', () => {
		expect(ensureBlockId('- [ ] Task ^pomo-abc123', () => 'pomo-x1y2z3')).toEqual({
			line: '- [ ] Task ^pomo-abc123',
			blockId: 'pomo-abc123',
			changed: false,
		})
	})

	test('foreign block reference is respected (no duplicate appended)', () => {
		expect(ensureBlockId('- [ ] Task ^custom-id', () => 'pomo-x1y2z3')).toEqual({
			line: '- [ ] Task ^custom-id',
			blockId: 'custom-id',
			changed: false,
		})
	})
})

describe('collectTaskLines (review I4: single pass, O(n))', () => {
	test('collects checkbox lines with line numbers, skipping fenced code', () => {
		const lines = [
			'# Tasks',
			'- [ ] real one',
			'```md',
			'- [ ] fake inside fence',
			'```',
			'\t- [x] real two',
			'~~~',
			'- [ ] fake inside tilde fence',
			'~~~',
			'- [ ] real three',
		]
		const items = collectTaskLines(lines)
		expect(items.map((i) => i.lineNo)).toEqual([1, 5, 9])
		expect(items[0].parsed.text).toBe('real one')
		expect(items[1].parsed.checked).toBe(true)
		expect(items[2].parsed.text).toBe('real three')
	})

	test('an unclosed fence suppresses everything after it', () => {
		expect(collectTaskLines(['```', '- [ ] a', '- [ ] b'])).toEqual([])
	})

	test('agrees with isInsideCodeFence on every line (equivalence to the old O(n²) path)', () => {
		const lines = ['text', '```', '- [ ] x', '```', '- [ ] y', '~~~', '- [ ] z']
		const collected = collectTaskLines(lines)
		const reference = lines
			.map((line, i) => ({ line, i }))
			.filter(({ line, i }) => !isInsideCodeFence(lines.slice(0, i)) && parseTaskLine(line))
			.map(({ i }) => i)
		expect(collected.map((c) => c.lineNo)).toEqual(reference)
	})
})

describe('childIndentFor', () => {
	test('top-level task in a tab-style note → one tab (existing convention)', () => {
		const content = '- [ ] Parent ^apple-abc123\n\t- [ ] Child\n'
		expect(childIndentFor('- [ ] Parent ^apple-abc123', content)).toBe('\t')
	})

	test('space-indented task nests one level deeper, following the note’s space step', () => {
		const content = [
			'- [ ] Top',
			'  - [ ] Mid',
			'        - [ ] Deep ^apple-uwl29p',
		].join('\n')
		expect(childIndentFor('        - [ ] Deep ^apple-uwl29p', content)).toBe('          ')
	})

	test('tab-indented task gets one more tab, not spaces', () => {
		const content = '- [ ] Top\n\t- [ ] Mid ^apple-abc123\n'
		expect(childIndentFor('\t- [ ] Mid ^apple-abc123', content)).toBe('\t\t')
	})

	test('top-level task in a space-style note follows the note’s space step', () => {
		const content = '- [ ] Top ^apple-abc123\n  - [ ] Child\n'
		expect(childIndentFor('- [ ] Top ^apple-abc123', content)).toBe('  ')
	})

	test('no indent evidence anywhere → falls back to one tab', () => {
		const content = '# Heading\n\n- [ ] Only task ^apple-abc123\n'
		expect(childIndentFor('- [ ] Only task ^apple-abc123', content)).toBe('\t')
	})

	test('list-like lines inside code fences do not pollute the space step', () => {
		const content = [
			'- [ ] Top',
			'    - [ ] Real child ^apple-abc123',
			'```',
			' - [ ] fake indented task',
			'```',
		].join('\n')
		expect(childIndentFor('    - [ ] Real child ^apple-abc123', content)).toBe('        ')
	})
})

describe('parseTaskEstimate', () => {
	test('reads a valid estimate', () => {
		expect(parseTaskEstimate('写周报 (est:: 2)')).toBe(2)
	})

	test('no estimate field → null', () => {
		expect(parseTaskEstimate('写周报')).toBeNull()
	})

	test('invalid values → null', () => {
		expect(parseTaskEstimate('(est:: abc)')).toBeNull()
		expect(parseTaskEstimate('(est:: 0)')).toBeNull()
		expect(parseTaskEstimate('(est:: -1)')).toBeNull()
		expect(parseTaskEstimate('(est:: 2.5)')).toBeNull()
	})

	test('multiple fields → first valid one', () => {
		expect(parseTaskEstimate('(est:: 1) x (est:: 3)')).toBe(1)
		expect(parseTaskEstimate('(est:: 0) (est:: 3)')).toBe(3)
	})
})

describe('setTaskEstimate', () => {
	test('inserts before nothing when the task has no block id', () => {
		expect(setTaskEstimate('- [ ] 写周报', 2)).toEqual({ line: '- [ ] 写周报 (est:: 2)', changed: true })
	})

	test('inserts before the block id', () => {
		expect(setTaskEstimate('- [ ] 写周报 ^apple-abc123', 3))
			.toEqual({ line: '- [ ] 写周报 (est:: 3) ^apple-abc123', changed: true })
	})

	test('replaces an existing estimate', () => {
		expect(setTaskEstimate('- [ ] t (est:: 2) ^apple-x', 5))
			.toEqual({ line: '- [ ] t (est:: 5) ^apple-x', changed: true })
	})

	test('null clears the estimate', () => {
		expect(setTaskEstimate('- [ ] t (est:: 2) ^apple-x', null))
			.toEqual({ line: '- [ ] t ^apple-x', changed: true })
	})

	test('null also clears an invalid estimate', () => {
		expect(setTaskEstimate('- [ ] t (est:: abc)', null))
			.toEqual({ line: '- [ ] t', changed: true })
	})

	test('setting the same value is a no-op', () => {
		expect(setTaskEstimate('- [ ] t (est:: 2)', 2)).toEqual({ line: '- [ ] t (est:: 2)', changed: false })
	})

	test('trims trailing whitespace like ensureBlockId', () => {
		expect(setTaskEstimate('- [ ] t   ', 2)).toEqual({ line: '- [ ] t (est:: 2)', changed: true })
	})

	test('preserves an uppercase X checkbox (string surgery, no rebuild)', () => {
		expect(setTaskEstimate('- [X] t (est:: 1)', 2)).toEqual({ line: '- [X] t (est:: 2)', changed: true })
	})

	test('non-task lines are returned unchanged', () => {
		expect(setTaskEstimate('plain text', 2)).toEqual({ line: 'plain text', changed: false })
	})

	test('non-positive n behaves like null', () => {
		expect(setTaskEstimate('- [ ] t (est:: 2)', 0)).toEqual({ line: '- [ ] t', changed: true })
	})

	test('hand-written estimate after the block id is normalized, old anchor kept', () => {
		// final review Important 1: TASK_LINE_RE only sees a trailing ^id, so the
		// misplaced input parses blockId=null — insertion must re-parse the
		// cleaned line or a second block id orphans the task's history
		expect(setTaskEstimate('- [ ] t ^apple-x (est:: 2)', 5))
			.toEqual({ line: '- [ ] t (est:: 5) ^apple-x', changed: true })
	})

	test('clearing a misplaced estimate keeps the old anchor', () => {
		expect(setTaskEstimate('- [ ] t ^apple-x (est:: 2)', null))
			.toEqual({ line: '- [ ] t ^apple-x', changed: true })
	})
})

describe('stripTaskEstimate', () => {
	test('removes the estimate field', () => {
		expect(stripTaskEstimate('写周报 (est:: 2)')).toBe('写周报')
	})

	test('keeps other inline fields', () => {
		expect(stripTaskEstimate('写周报 (est:: 2) (due:: 周五)')).toBe('写周报 (due:: 周五)')
	})

	test('removes invalid estimates too; plain text unchanged', () => {
		expect(stripTaskEstimate('写周报 (est:: abc)')).toBe('写周报')
		expect(stripTaskEstimate('写周报')).toBe('写周报')
	})
})

describe('est③: compact (est::N) variant is normalized, not left to coexist', () => {
	test('stripTaskEstimate removes the no-space compact variant', () => {
		expect(stripTaskEstimate('写周报 (est::2)')).toBe('写周报')
		expect(stripTaskEstimate('写周报 (est::2) (due:: 周五)')).toBe('写周报 (due:: 周五)')
	})

	test('setTaskEstimate replaces a compact old estimate instead of appending a second', () => {
		expect(setTaskEstimate('- [ ] t (est::2) ^apple-x', 5))
			.toEqual({ line: '- [ ] t (est:: 5) ^apple-x', changed: true })
	})

	test('multiple mixed est fields all collapse to the single new estimate', () => {
		expect(setTaskEstimate('- [ ] t (est:: 1) (est::2) (est:: 3)', 4))
			.toEqual({ line: '- [ ] t (est:: 4)', changed: true })
	})

	test('clearing removes every mixed est field', () => {
		expect(setTaskEstimate('- [ ] t (est::2) (est:: 3)', null))
			.toEqual({ line: '- [ ] t', changed: true })
	})

	test('parseTaskEstimate recognizes the compact variant so the reading badge replaces the stripped text', () => {
		// est③ follow-up: stripEstimateText removes (est::2) unconditionally in
		// reading view; if parseTaskEstimate still required a space the estimate
		// would vanish (stripped, no 🎯 badge). Parse must accept the compact form.
		expect(parseTaskEstimate('写周报 (est::2)')).toBe(2)
		expect(parseTaskEstimate('写周报 (est::  2)')).toBe(2)
		expect(parseTaskEstimate('写周报 (est:: abc)')).toBeNull()
		expect(parseTaskEstimate('写周报 (est::2.5)')).toBeNull()
	})
})
