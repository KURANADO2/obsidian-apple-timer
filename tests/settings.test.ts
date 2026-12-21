import { describe, expect, test } from 'vitest'
import { DEFAULT_SETTINGS, durationSliderSpec, minutesToSlider, resetToDefaults, sliderToMinutes } from '../src/settings'
import type { Settings } from '../src/settings'

test('defaults match spec section 9', () => {
	expect(DEFAULT_SETTINGS).toMatchObject({
		focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakInterval: 4,
		autoStartBreak: false, autoStartFocus: false,
		enableLogging: true, recordFolder: 'Apple', rotation: 'monthly',
		writeTaskChildLine: true, autoBlockId: true, askWrapUpNote: true,
		enableSound: true, sound: 'schoolEnd', breakSound: 'schoolStart', volume: 70, soundRepeat: 1, soundGapSec: 0.5, notifyBreakEnd: true, systemNotification: false,
		showStatusBar: true, author: '',
		secondsMode: false,
		showAttentionBadges: true, showTaskApples: true, taskAppleStyle: 'multiplier',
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

describe('panelCycleStyle (storybook twig panel option, design 2026-12-14 §5.1)', () => {
	test('defaults to dots', () => {
		expect(DEFAULT_SETTINGS.panelCycleStyle).toBe('dots')
	})

	test('resetToDefaults restores dots', () => {
		const current: Settings = { ...DEFAULT_SETTINGS, panelCycleStyle: 'twig' }
		expect(resetToDefaults(current).panelCycleStyle).toBe('dots')
	})
})

describe('resetToDefaults', () => {
	const customized = (): Settings => ({
		...DEFAULT_SETTINGS,
		focusMinutes: 50, shortBreakMinutes: 10, longBreakMinutes: 30, longBreakInterval: 6,
		secondsMode: true, autoStartBreak: true, enableSound: false, volume: 20,
		recordFolder: 'MyLogs', rotation: 'daily', showStatusBar: false, askWrapUpNote: false,
		enablePresence: true, pollIntervalSec: 10,
		author: 'Jing', presenceName: '阿晶', relayUrl: 'https://relay.example.ts.net', roomToken: 'tok',
		knownContacts: { p1: 'Peer' }, shareTitleWith: { p1: true },
		shareRecordsWith: { p1: true }, copyPeerLogFrom: { p1: true },
	})

	test('behavior fields return to defaults', () => {
		const result = resetToDefaults(customized())
		expect(result).toMatchObject({
			focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakInterval: 4,
			secondsMode: false, autoStartBreak: false, enableSound: true, volume: 70,
			recordFolder: 'Apple', rotation: 'monthly', showStatusBar: true, askWrapUpNote: true,
			enablePresence: false, pollIntervalSec: 3,
		})
	})

	test('sound defaults reset to the school chime pair', () => {
		const current: Settings = { ...DEFAULT_SETTINGS, sound: 'bell', breakSound: 'same' }
		const result = resetToDefaults(current)
		expect(result.sound).toBe('schoolEnd')
		expect(result.breakSound).toBe('schoolStart')
	})

	test('identity and pairing fields are kept', () => {
		const current = customized()
		const result = resetToDefaults(current)
		expect(result.author).toBe('Jing')
		expect(result.presenceName).toBe('阿晶')
		expect(result.relayUrl).toBe('https://relay.example.ts.net')
		expect(result.roomToken).toBe('tok')
		expect(result.knownContacts).toEqual({ p1: 'Peer' })
		expect(result.shareTitleWith).toEqual({ p1: true })
		expect(result.shareRecordsWith).toEqual({ p1: true })
		expect(result.copyPeerLogFrom).toEqual({ p1: true })
	})

	test('does not mutate the input', () => {
		const current = customized()
		const before = structuredClone(current)
		resetToDefaults(current)
		expect(current).toEqual(before)
	})

	test('shares no mutable object with DEFAULT_SETTINGS or the input', () => {
		const current = customized()
		const result = resetToDefaults(current)
		for (const key of ['knownContacts', 'shareTitleWith', 'shareRecordsWith', 'copyPeerLogFrom'] as const) {
			expect(result[key]).not.toBe(DEFAULT_SETTINGS[key])
			expect(result[key]).not.toBe(current[key])
		}
		result.knownContacts.p2 = 'Other'
		expect(DEFAULT_SETTINGS.knownContacts).toEqual({})
		expect(current.knownContacts).toEqual({ p1: 'Peer' })
	})
})
