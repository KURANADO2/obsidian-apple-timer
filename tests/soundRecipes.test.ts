import { describe, expect, test } from 'vitest'
import { BUILTIN_SOUNDS, RECIPES, SCHOOL_END_NOTES, SCHOOL_START_NOTES, bellNote, isBuiltinSoundId } from '../src/sound/recipes'
import { maxToneEnd } from '../src/sound/schedule'

describe('builtin registry', () => {
	test('7 unique entries; school chimes appended after the original five', () => {
		expect(BUILTIN_SOUNDS.map((b) => b.id)).toEqual(['chime', 'bell', 'marimba', 'digital', 'soft', 'schoolEnd', 'schoolStart'])
		expect(BUILTIN_SOUNDS[5].label).toBe('School chime (class end)')
		expect(BUILTIN_SOUNDS[6].label).toBe('School chime (class start)')
	})
	test('isBuiltinSoundId accepts new ids, rejects unknown', () => {
		expect(isBuiltinSoundId('schoolEnd')).toBe(true)
		expect(isBuiltinSoundId('schoolStart')).toBe(true)
		expect(isBuiltinSoundId('same')).toBe(false)
	})
})

describe('Westminster note sequences (E major: B3 E4 F#4 G#4)', () => {
	test('schoolEnd = quarter 4 → quarter 1 (classic descending school pair)', () => {
		expect(SCHOOL_END_NOTES).toEqual([415.30, 329.63, 369.99, 246.94, 415.30, 369.99, 329.63, 246.94])
	})
	test('schoolStart = quarter 2 → quarter 3 (ascending variant)', () => {
		expect(SCHOOL_START_NOTES).toEqual([329.63, 415.30, 369.99, 246.94, 329.63, 369.99, 415.30, 329.63])
	})
})

describe('bellNote timbre (bright tubular-bell approximation)', () => {
	test('5 sine partials with pinned ratios, envelopes and peaks', () => {
		const parts = bellNote(415.30, 0.8)
		expect(parts).toHaveLength(5)
		expect(parts[0]).toMatchObject({ type: 'sine', freq: 415.30, start: 0.8, attack: 0.005, decay: 2.4, peak: 0.4 })
		expect(parts[1]).toMatchObject({ type: 'sine', start: 0.8, attack: 0.005, decay: 1.4, peak: 0.22 })
		expect(parts[1].freq).toBeCloseTo(830.60, 2)
		expect(parts[2]).toMatchObject({ type: 'sine', start: 0.8, attack: 0.005, decay: 0.8, peak: 0.14 })
		expect(parts[2].freq).toBeCloseTo(1245.90, 2)
		expect(parts[3]).toMatchObject({ type: 'sine', start: 0.8, attack: 0.003, decay: 0.35, peak: 0.08 })
		expect(parts[3].freq).toBeCloseTo(1744.26, 2)
		expect(parts[4]).toMatchObject({ type: 'sine', start: 0.8, attack: 0.002, decay: 0.12, peak: 0.07 })
		expect(parts[4].freq).toBeCloseTo(2699.45, 2)
	})
})

describe('recipe durations', () => {
	test('school chimes: 8 notes × 5 partials, 0.8s beat, two empty beats between phrases', () => {
		for (const id of ['schoolEnd', 'schoolStart'] as const) {
			expect(RECIPES[id]).toHaveLength(40)
			const starts = RECIPES[id].filter((_, i) => i % 5 === 0).map((s) => s.start)
			// 噔～噔～噔～噔～ 空两拍 噔～噔～噔～噔～ (user listening feedback 2026-12-20)
			expect(starts).toEqual([0, 0.8, 1.6, 2.4, 4.8, 5.6, 6.4, 7.2])
		}
	})
	test('school chimes last 8–10s; every recipe ≤12s; original five stay ≤2s', () => {
		for (const id of ['schoolEnd', 'schoolStart'] as const) {
			const d = maxToneEnd(RECIPES[id])
			expect(d).toBeGreaterThanOrEqual(8)
			expect(d).toBeLessThanOrEqual(10)
		}
		for (const specs of Object.values(RECIPES)) expect(maxToneEnd(specs)).toBeLessThanOrEqual(12)
		for (const id of ['chime', 'bell', 'marimba', 'digital', 'soft'] as const) {
			expect(maxToneEnd(RECIPES[id])).toBeLessThanOrEqual(2)
		}
	})
})