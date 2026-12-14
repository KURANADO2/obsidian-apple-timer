import { describe, expect, test } from 'vitest'
import {
	clampDurationMs,
	durationSliderSpec,
	durationStepMs,
	parseDurationInput,
	wheelSteps,
} from '../src/timer/duration'

const MIN = 60_000

describe('durationSliderSpec (moved from settings.ts, values unchanged)', () => {
	test('minutes mode', () => {
		expect(durationSliderSpec(false, 'focus')).toEqual({ min: 1, max: 60, step: 1 })
		expect(durationSliderSpec(false, 'break')).toEqual({ min: 1, max: 30, step: 1 })
	})
	test('seconds mode', () => {
		expect(durationSliderSpec(true, 'focus')).toEqual({ min: 5, max: 600, step: 5 })
		expect(durationSliderSpec(true, 'break')).toEqual({ min: 1, max: 300, step: 1 })
	})
})

describe('parseDurationInput', () => {
	test('MM:SS form', () => {
		expect(parseDurationInput('06:00')).toBe(360_000)
		expect(parseDurationInput('00:30')).toBe(30_000)
	})
	test('bare number means minutes, decimals allowed', () => {
		expect(parseDurationInput('6')).toBe(6 * MIN)
		expect(parseDurationInput('1.5')).toBe(90_000)
	})
	test('trims surrounding whitespace', () => {
		expect(parseDurationInput(' 06:00 ')).toBe(360_000)
	})
	test('minutes are not capped at 60 (matches formatClock)', () => {
		expect(parseDurationInput('75:00')).toBe(4_500_000)
	})
	test('invalid shapes and non-positive values return null', () => {
		expect(parseDurationInput('')).toBeNull()
		expect(parseDurationInput('abc')).toBeNull()
		expect(parseDurationInput('00:00')).toBeNull()
		expect(parseDurationInput('0')).toBeNull()
		expect(parseDurationInput('-5')).toBeNull()
		expect(parseDurationInput('6:60')).toBeNull()
		expect(parseDurationInput('12:3:45')).toBeNull()
	})
})

describe('clampDurationMs', () => {
	test('clamps to slider bounds in minutes mode', () => {
		expect(clampDurationMs(999 * MIN, 'focus', false)).toBe(60 * MIN)
		expect(clampDurationMs(30_000, 'break', false)).toBe(MIN) // 0.5 min lifted to the 1-min floor
	})
	test('clamps to slider bounds in seconds mode', () => {
		expect(clampDurationMs(700_000, 'break', true)).toBe(300_000)
		expect(clampDurationMs(2_000, 'focus', true)).toBe(5_000)
	})
	test('in-range values pass through unchanged', () => {
		expect(clampDurationMs(6 * MIN, 'break', false)).toBe(6 * MIN)
	})
})

describe('wheelSteps (trackpad-safe accumulation)', () => {
	test('one full notch steps once in either direction', () => {
		expect(wheelSteps(0, 100)).toEqual({ acc: 0, steps: 1 })
		expect(wheelSteps(0, -100)).toEqual({ acc: 0, steps: -1 })
	})
	test('small trackpad deltas accumulate into one notch', () => {
		const a = wheelSteps(0, 30)
		expect(a).toEqual({ acc: 30, steps: 0 })
		const b = wheelSteps(a.acc, 30)
		expect(b).toEqual({ acc: 60, steps: 0 })
		const c = wheelSteps(b.acc, 50)
		expect(c).toEqual({ acc: 10, steps: 1 })
	})
	test('large flick carries remainder, signed by scroll direction', () => {
		expect(wheelSteps(0, -250)).toEqual({ acc: -50, steps: -2 })
	})
})

describe('durationStepMs', () => {
	test('minutes mode: one minute per notch', () => {
		expect(durationStepMs('focus', false)).toBe(MIN)
		expect(durationStepMs('break', false)).toBe(MIN)
	})
	test('seconds mode: follows the slider step', () => {
		expect(durationStepMs('focus', true)).toBe(5_000)
		expect(durationStepMs('break', true)).toBe(1_000)
	})
})