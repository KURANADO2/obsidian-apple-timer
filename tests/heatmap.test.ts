import { describe, expect, test } from 'vitest'
import { parseStatsBlockParams } from '../src/records/heatmap'

describe('parseStatsBlockParams', () => {
	test('empty source → defaults without warnings', () => {
		expect(parseStatsBlockParams('')).toEqual({ view: 'heatmap', rangeDays: 90, warnings: [] })
	})

	test('parses view and range, keys case-insensitive', () => {
		const p = parseStatsBlockParams('View: Heatmap\nRange: 90d')
		expect(p.view).toBe('heatmap')
		expect(p.rangeDays).toBe(90)
		expect(p.warnings).toEqual([])
	})

	test('week unit', () => {
		expect(parseStatsBlockParams('range: 12w').rangeDays).toBe(84)
	})

	test('bare number is days', () => {
		expect(parseStatsBlockParams('range: 30').rangeDays).toBe(30)
	})

	test('range above cap clamps with warning', () => {
		const p = parseStatsBlockParams('range: 5000d')
		expect(p.rangeDays).toBe(730)
		expect(p.warnings.some((w) => w.includes('capped'))).toBe(true)
	})

	test.each(['abc', '0d', '-3d'])('invalid range %s falls back with warning', (v) => {
		const p = parseStatsBlockParams(`range: ${v}`)
		expect(p.rangeDays).toBe(90)
		expect(p.warnings.length).toBe(1)
		expect(p.warnings[0]).toContain('Invalid range')
	})

	test('unknown view warns, falls back to heatmap', () => {
		const p = parseStatsBlockParams('view: orchard')
		expect(p.view).toBe('heatmap')
		expect(p.warnings.length).toBe(1)
		expect(p.warnings[0]).toContain('Unknown view "orchard"')
	})

	test('unknown key warns', () => {
		expect(parseStatsBlockParams('color: red').warnings[0]).toContain('Unknown option "color"')
	})

	test('unrecognized line warns without throwing', () => {
		expect(parseStatsBlockParams(']]garbage[[').warnings[0]).toContain('Unrecognized line')
	})

	test('duplicate keys: last wins', () => {
		expect(parseStatsBlockParams('range: 10d\nrange: 20d').rangeDays).toBe(20)
	})
})
