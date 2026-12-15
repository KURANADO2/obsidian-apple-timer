import { describe, expect, test } from 'vitest'
import { dayKey, formatClock, formatDateTime, formatDateTimeOffset, formatTimeOfDay, parseDateTime } from '../src/format/time'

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

describe('timezone-aware record timestamps', () => {
	// = 北京 11:36；epoch 断言与时区无关
	const INSTANT = Date.UTC(2026, 11, 9, 3, 36, 0)

	test('parses ISO-T with seconds and offset into the exact instant', () => {
		expect(parseDateTime('2026-12-09T11:36:00+08:00')).toBe(INSTANT)
		expect(parseDateTime('2026-12-09T03:36:00Z')).toBe(INSTANT)
		expect(parseDateTime('2026-12-09T03:36:00+00:00')).toBe(INSTANT)
	})

	test('format then parse round-trips the same instant in local wall clock', () => {
		const local = new Date(2026, 11, 9, 11, 36, 7).getTime()
		expect(parseDateTime(formatDateTimeOffset(local))).toBe(local)
		expect(formatDateTimeOffset(local)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
	})

	test('rejects the dataview-unparsed shapes (spec §3.1 pitfall list)', () => {
		expect(parseDateTime('2026-12-09T11:36+08:00')).toBeNull()
		expect(parseDateTime('2026-12-09 11:36:00 +08:00')).toBeNull()
		expect(parseDateTime('2026-12-09 11:36:00+08:00')).toBeNull()
	})

	test('legacy space/T forms without offset still parse as local time', () => {
		expect(parseDateTime('2026-12-09 11:36')).toBe(new Date(2026, 11, 9, 11, 36).getTime())
		expect(parseDateTime('2026-12-09T11:36')).toBe(new Date(2026, 11, 9, 11, 36).getTime())
	})
})

describe('formatTimeOfDay', () => {
	test('formats local HH:mm with zero padding', () => {
		expect(formatTimeOfDay(new Date(2026, 11, 1, 14, 2).getTime())).toBe('14:02')
		expect(formatTimeOfDay(new Date(2026, 11, 1, 0, 5).getTime())).toBe('00:05')
	})
})
