import { describe, expect, test } from 'vitest'
import { parseStartParams } from '../src/uri'

describe('parseStartParams', () => {
	test('valid integer minutes', () => {
		expect(parseStartParams({ minutes: '45' })).toEqual({ minutes: 45, title: '' })
	})
	test.each(['0', '-3', '45.5', 'abc', ''])('invalid minutes %j → null', (v) => {
		expect(parseStartParams({ minutes: v }).minutes).toBeNull()
	})
	test('missing minutes → null', () => {
		expect(parseStartParams({}).minutes).toBeNull()
	})
	test('huge value passes through — clamping is the glue layer job', () => {
		expect(parseStartParams({ minutes: '99999' }).minutes).toBe(99999)
	})
	test('title trimmed', () => {
		expect(parseStartParams({ title: '  写周报  ' }).title).toBe('写周报')
	})
	test('title newlines and control chars flattened to single spaces', () => {
		const nul = String.fromCharCode(0)
		expect(parseStartParams({ title: 'a\n\nb\tc' + nul + 'd' }).title).toBe('a b c d')
	})
	test('missing title → empty string', () => {
		expect(parseStartParams({ minutes: '25' }).title).toBe('')
	})
})