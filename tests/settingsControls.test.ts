import { expect, test } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'
import { readControlValue, STATS_TOGGLE_VIEWS, writeControlValue } from '../src/settings/controlValues'

const fresh = (): Settings => structuredClone(DEFAULT_SETTINGS)

test('duration sliders convert units on both sides (secondsMode on/off)', () => {
	const s = fresh()
	for (const key of ['focusMinutes', 'shortBreakMinutes', 'longBreakMinutes'] as const) {
		writeControlValue(s, key, 90)
		expect(s[key]).toBe(90) // minutes mode: passthrough
		expect(readControlValue(s, key)).toBe(90)
	}
	s.secondsMode = true
	for (const key of ['focusMinutes', 'shortBreakMinutes', 'longBreakMinutes'] as const) {
		writeControlValue(s, key, 90)
		expect(s[key]).toBe(1.5) // 90s = 1.5min
		expect(readControlValue(s, key)).toBe(90)
	}
})

test('repeat/gap reads clamp legacy out-of-range values', () => {
	const s = fresh()
	s.soundRepeat = 99; expect(readControlValue(s, 'soundRepeat')).toBe(5)
	s.soundRepeat = Number.NaN; expect(readControlValue(s, 'soundRepeat')).toBe(1)
	s.soundGapSec = 9; expect(readControlValue(s, 'soundGapSec')).toBe(2)
	s.soundGapSec = 0.05; expect(readControlValue(s, 'soundGapSec')).toBe(0.2)
	writeControlValue(s, 'soundRepeat', 3); expect(s.soundRepeat).toBe(3) // write 不钳制，与现状 onChange 直写一致
})

test('pollIntervalSec bridges dropdown string and stored number', () => {
	const s = fresh()
	expect(readControlValue(s, 'pollIntervalSec')).toBe('3')
	writeControlValue(s, 'pollIntervalSec', '10')
	expect(s.pollIntervalSec).toBe(10)
})

test('relayUrl trims on write; rotation/style cast through', () => {
	const s = fresh()
	writeControlValue(s, 'relayUrl', '  https://x  ')
	expect(s.relayUrl).toBe('https://x')
	writeControlValue(s, 'rotation', 'daily'); expect(s.rotation).toBe('daily')
	writeControlValue(s, 'taskAppleStyle', 'repeat'); expect(s.taskAppleStyle).toBe('repeat')
	writeControlValue(s, 'panelCycleStyle', 'twig'); expect(s.panelCycleStyle).toBe('twig')
})

test('every simple key round-trips and mutates in place without touching Records', () => {
	const s = fresh()
	const records = [s.shareTitleWith, s.shareRecordsWith, s.copyPeerLogFrom, s.knownContacts]
	const simple: Array<[Parameters<typeof writeControlValue>[1], unknown]> = [
		['secondsMode', true], ['longBreakInterval', 6], ['autoStartBreak', true], ['autoStartFocus', true],
		['enableLogging', false], ['recordFolder', 'MyLogs'], ['askWrapUpNote', false],
		['writeTaskChildLine', false], ['autoBlockId', false], ['enableSound', false],
		['volume', 40], ['notifyBreakEnd', false], ['systemNotification', true],
		['showStatusBar', false], ['showAttentionBadges', false], ['showTaskApples', false],
		['author', 'Jing'], ['enablePresence', true], ['presenceName', '阿晶'],
		['broadcastMyPresence', false], ['watchPeers', false], ['receiveInvites', false],
	]
	for (const [key, value] of simple) {
		writeControlValue(s, key, value)
		expect(readControlValue(s, key)).toBe(value)
	}
	const after = [s.shareTitleWith, s.shareRecordsWith, s.copyPeerLogFrom, s.knownContacts]
	after.forEach((r, i) => expect(r).toBe(records[i])) // 引用未变（toBe 而非 toEqual）
})

test('round-trips the six stats keys through read/writeControlValue', () => {
	const s = fresh()
	writeControlValue(s, 'statsNoteFolder', 'Charts')
	writeControlValue(s, 'statsHeatmap', true)
	expect(readControlValue(s, 'statsNoteFolder')).toBe('Charts')
	expect(readControlValue(s, 'statsHeatmap')).toBe(true)
	expect(readControlValue(s, 'statsOrchard')).toBe(false)
})

test('STATS_TOGGLE_VIEWS maps exactly the five toggle keys to views', () => {
	expect(STATS_TOGGLE_VIEWS).toEqual({
		statsHeatmap: 'heatmap', statsOrchard: 'orchard', statsWeek: 'week',
		statsCalibration: 'calibration', statsInterruptions: 'interruptions',
	})
})