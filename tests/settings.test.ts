import { describe, expect, test } from 'vitest'
import { DEFAULT_SETTINGS, durationSliderSpec, minutesToSlider, sliderToMinutes } from '../src/settings'

test('defaults match spec section 9', () => {
	expect(DEFAULT_SETTINGS).toMatchObject({
		focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakInterval: 4,
		autoStartBreak: false, autoStartFocus: false,
		enableLogging: true, recordFolder: 'Apple', rotation: 'monthly',
		writeTaskChildLine: true, autoBlockId: true,
		enableSound: true, sound: 'chime', volume: 70, soundRepeat: 1, soundGapSec: 0.5, notifyBreakEnd: true, systemNotification: false,
		showStatusBar: true, author: '',
		secondsMode: false,
	})
})

describe('seconds testing mode', () => {
	test('slider specs per mode', () => {
		expect(durationSliderSpec(false, 'focus')).toEqual({ min: 1, max: 60, step: 1 })
		expect(durationSliderSpec(false, 'break')).toEqual({ min: 1, max: 30, step: 1 })
		expect(durationSliderSpec(true, 'focus')).toEqual({ min: 5, max: 600, step: 5 })
		expect(durationSliderSpec(true, 'break')).toEqual({ min: 1, max: 300, step: 1 })
	})

	test('conversions keep the real duration across the slider boundary', () => {
		expect(sliderToMinutes(true, 90)).toBe(1.5)
		expect(minutesToSlider(true, 1.5)).toBe(90)
		expect(sliderToMinutes(false, 25)).toBe(25)
		expect(minutesToSlider(false, 25)).toBe(25)
	})
})
