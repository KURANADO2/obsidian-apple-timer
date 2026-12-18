import { describe, expect, it } from 'vitest'
import { OFFSET_CLAMP_MS, estimateOffset, toLocalStart, toRelayNow } from '../src/presence/clockOffset'

describe('estimateOffset', () => {
	it('local ahead of relay → positive offset', () => {
		expect(estimateOffset(10_500, 10_000)).toBe(500)
	})
	it('local behind relay → negative offset', () => {
		expect(estimateOffset(9_500, 10_000)).toBe(-500)
	})
	it('rejects skew beyond 24h clamp (Review Focus 1)', () => {
		expect(estimateOffset(OFFSET_CLAMP_MS + 1, 0)).toBeNull()
		expect(estimateOffset(-1, OFFSET_CLAMP_MS + 1)).toBeNull()
	})
})

describe('toLocalStart / toRelayNow', () => {
	it('converts relay-clock start to local by adding offset (local ahead starts later on its own clock)', () => {
		expect(toLocalStart(100_000, 3_000)).toBe(103_000)
		expect(toRelayNow(103_000, 3_000)).toBe(100_000)
	})
	it('null offset falls back to the raw value (no NaN, no shift)', () => {
		expect(toLocalStart(100_000, null)).toBe(100_000)
		expect(toRelayNow(100_000, null)).toBe(100_000)
	})
})