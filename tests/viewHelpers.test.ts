import { describe, expect, test } from 'vitest'
import { appleRow, interruptButtonLabel, msToNextSecondBoundary, RING_CIRCUMFERENCE, ringDashOffset } from '../src/ui/viewHelpers'

describe('msToNextSecondBoundary', () => {
	test('fractional remainder → delay is exactly the fractional part (tick lands on the flip)', () => {
		expect(msToNextSecondBoundary(23_400)).toBe(400)
		expect(msToNextSecondBoundary(500)).toBe(500)
		expect(msToNextSecondBoundary(4_500_999)).toBe(999)
	})

	test('exactly on a boundary → a full second, never 0 (no tight re-render loop)', () => {
		expect(msToNextSecondBoundary(23_000)).toBe(1000)
		expect(msToNextSecondBoundary(60_000)).toBe(1000)
	})

	test('zero remaining → a full second (completion is the engine event\'s job)', () => {
		expect(msToNextSecondBoundary(0)).toBe(1000)
	})

	test('negative remaining (clock past the end) → clamped, a full second', () => {
		expect(msToNextSecondBoundary(-500)).toBe(1000)
	})
})

describe('ringDashOffset', () => {
	test('full remaining → offset 0 (complete ring)', () => {
		expect(ringDashOffset(25 * 60_000, 25 * 60_000)).toBe(0)
	})

	test('nothing remaining → full circumference (empty ring)', () => {
		expect(ringDashOffset(0, 25 * 60_000)).toBeCloseTo(RING_CIRCUMFERENCE, 6)
	})

	test('halfway → half circumference', () => {
		expect(ringDashOffset(12.5 * 60_000, 25 * 60_000)).toBeCloseTo(RING_CIRCUMFERENCE / 2, 6)
	})

	test('negative remaining and zero total are clamped to an empty ring', () => {
		expect(ringDashOffset(-1000, 25 * 60_000)).toBeCloseTo(RING_CIRCUMFERENCE, 6)
		expect(ringDashOffset(1000, 0)).toBeCloseTo(RING_CIRCUMFERENCE, 6)
	})
})

describe('appleRow', () => {
	test('idle with 2 completed → 2 filled, no pulse', () => {
		expect(appleRow(4, 2, false)).toEqual({ filled: 2, pulsingIndex: null })
	})

	test('running focus at cycleIndex 1 → slot 1 pulses', () => {
		expect(appleRow(4, 1, true)).toEqual({ filled: 1, pulsingIndex: 1 })
	})

	test('first running focus → slot 0 pulses, none filled', () => {
		expect(appleRow(4, 0, true)).toEqual({ filled: 0, pulsingIndex: 0 })
	})

	test('row length follows the configured interval', () => {
		expect(appleRow(2, 0, false)).toEqual({ filled: 0, pulsingIndex: null })
		expect(appleRow(8, 7, true)).toEqual({ filled: 7, pulsingIndex: 7 })
	})
})

describe('interruptButtonLabel', () => {
	test('zero interruptions → plain label', () => {
		expect(interruptButtonLabel(0)).toBe('Interrupted +1')
	})

	test('shows the running count once interrupted (visible feedback for the click)', () => {
		expect(interruptButtonLabel(1)).toBe('Interrupted +1 (1)')
		expect(interruptButtonLabel(3)).toBe('Interrupted +1 (3)')
	})
})
