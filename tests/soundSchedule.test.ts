import { describe, expect, test } from 'vitest'
import {
	DEFAULT_GAP_SEC, GAP_MAX_SEC, GAP_MIN_SEC, REPEAT_MAX, REPEAT_MIN,
	clampGap, clampRepeat, maxToneEnd, repeatOffsets,
} from '../src/sound/schedule'

test('repeat bound constants', () => {
	expect(REPEAT_MIN).toBe(1)
	expect(REPEAT_MAX).toBe(5)
	expect(DEFAULT_GAP_SEC).toBe(0.5)
})

test('gap bound constants', () => {
	expect(GAP_MIN_SEC).toBe(0.2)
	expect(GAP_MAX_SEC).toBe(2)
	expect(DEFAULT_GAP_SEC).toBe(0.5)
})

describe('clampGap', () => {
	test('in-range values pass through unrounded', () => {
		expect(clampGap(0.5)).toBe(0.5)
		expect(clampGap(0.75)).toBe(0.75)
	})
	test('out-of-range clamps', () => {
		expect(clampGap(0)).toBe(0.2)
		expect(clampGap(9)).toBe(2)
	})
	test('non-finite legacy data falls back to default', () => {
		expect(clampGap(NaN)).toBe(0.5)
		expect(clampGap(undefined as unknown as number)).toBe(0.5)
	})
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
		expect(repeatOffsets(1.25, DEFAULT_GAP_SEC, 1)).toEqual([0])
	})
	test('three plays spaced by duration + gap', () => {
		expect(repeatOffsets(1.25, DEFAULT_GAP_SEC, 3)).toEqual([0, 1.75, 3.5])
	})
	test('long custom file uses real duration (Review Focus 3)', () => {
		expect(repeatOffsets(30, DEFAULT_GAP_SEC, 2)).toEqual([0, 30.5])
	})
	test('count clamps to REPEAT_MAX', () => {
		expect(repeatOffsets(1, DEFAULT_GAP_SEC, 99)).toHaveLength(REPEAT_MAX)
	})
	test('gap parameter drives spacing', () => {
		expect(repeatOffsets(1.25, 0.25, 3)).toEqual([0, 1.5, 3])
	})
})
