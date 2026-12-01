import { describe, expect, test } from 'vitest'
import { dayKey, formatClock, formatDateTime } from '../src/format/time'

describe('formatDateTime', () => {
	test('formats local YYYY-MM-DD HH:mm', () => {
		expect(formatDateTime(new Date(2026, 11, 1, 10, 0).getTime())).toBe('2026-12-01 10:00')
	})

	test('zero-pads single-digit month, day, hour and minute', () => {
		expect(formatDateTime(new Date(2026, 0, 5, 9, 7).getTime())).toBe('2026-01-05 09:07')
	})
})

describe('formatClock', () => {
	test('zero milliseconds is 00:00', () => {
		expect(formatClock(0)).toBe('00:00')
	})

	test('sub-minute shows seconds only', () => {
		expect(formatClock(59_999)).toBe('00:59')
	})

	test('typical countdown', () => {
		expect(formatClock(25 * 60_000 + 30_000)).toBe('25:30')
	})

	test('exactly 60 minutes does not roll into hours', () => {
		expect(formatClock(60 * 60_000)).toBe('60:00')
	})

	test('over 60 minutes keeps full minute count', () => {
		expect(formatClock(75 * 60_000 + 5_000)).toBe('75:05')
	})
})

describe('dayKey', () => {
	test('local YYYY-MM-DD', () => {
		expect(dayKey(new Date(2026, 11, 1, 10, 0).getTime())).toBe('2026-12-01')
	})

	test('late night stays on the same local day', () => {
		expect(dayKey(new Date(2026, 11, 31, 23, 59).getTime())).toBe('2026-12-31')
	})
})
