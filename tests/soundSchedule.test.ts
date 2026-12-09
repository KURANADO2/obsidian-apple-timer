import { describe, expect, test } from 'vitest'
import {
	REPEAT_GAP_SEC, REPEAT_MAX, REPEAT_MIN,
	clampRepeat, maxToneEnd, repeatOffsets,
} from '../src/sound/schedule'

test('repeat bound constants', () => {
	expect(REPEAT_MIN).toBe(1)
	expect(REPEAT_MAX).toBe(5)
	expect(REPEAT_GAP_SEC).toBe(1.5)
})

describe('clampRepeat', () => {
	test('in-range integers pass through', () => {
		expect(clampRepeat(1)).toBe(1)
		expect(clampRepeat(3)).toBe(3)
		expect(clampRepeat(5)).toBe(5)
	})
	test('out-of-range clamps (Review Focus 1)', () => {
		expect(clampRepeat(0)).toBe(1)
		expect(clampRepeat(-2)).toBe(1)
		expect(clampRepeat(99)).toBe(5)
	})
	test('fractional rounds to nearest', () => {
		expect(clampRepeat(2.6)).toBe(3)
	})
	test('non-finite legacy data falls back to 1 (Review Focus 1)', () => {
		expect(clampRepeat(NaN)).toBe(1)
		expect(clampRepeat(undefined as unknown as number)).toBe(1)
	})
})

describe('maxToneEnd', () => {
	test('chime recipe ends at longest tone tail', () => {
		// chime 实际配方：tone1 0+0.01+1.2=1.21，tone2 0.02+0.01+0.9=0.93
		expect(maxToneEnd([
			{ start: 0, attack: 0.01, decay: 1.2 },
			{ start: 0.02, attack: 0.01, decay: 0.9 },
		])).toBeCloseTo(1.21, 10)
	})
	test('empty recipe is 0', () => {
		expect(maxToneEnd([])).toBe(0)
	})
})

describe('repeatOffsets', () => {
	test('single play keeps offset 0 — Repeat=1 regression (Global Constraint 5)', () => {
		expect(repeatOffsets(1.25, REPEAT_GAP_SEC, 1)).toEqual([0])
	})
	test('three plays spaced by duration + gap', () => {
		expect(repeatOffsets(1.25, REPEAT_GAP_SEC, 3)).toEqual([0, 2.75, 5.5])
	})
	test('long custom file uses real duration (Review Focus 3)', () => {
		expect(repeatOffsets(30, REPEAT_GAP_SEC, 2)).toEqual([0, 31.5])
	})
	test('count clamps to REPEAT_MAX', () => {
		expect(repeatOffsets(1, REPEAT_GAP_SEC, 99)).toHaveLength(REPEAT_MAX)
	})
})
