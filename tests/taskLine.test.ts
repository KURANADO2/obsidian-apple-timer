import { describe, expect, test } from 'vitest'
import { ensureBlockId, isInsideCodeFence, newBlockId, parseTaskLine } from '../src/anchor/taskLine'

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
		expect(newBlockId(() => 0)).toBe('pomo-aaaaaa')
	})

	test('default rng produces pomo- + 6 lowercase alphanumeric chars', () => {
		for (let i = 0; i < 20; i++) {
			expect(newBlockId()).toMatch(/^pomo-[a-z0-9]{6}$/)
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
