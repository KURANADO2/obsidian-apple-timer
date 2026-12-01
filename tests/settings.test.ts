import { expect, test } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/settings'

test('defaults match spec section 9', () => {
	expect(DEFAULT_SETTINGS).toMatchObject({
		focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakInterval: 4,
		autoStartBreak: false, autoStartFocus: false,
		enableLogging: true, recordFolder: 'Pomodoro', rotation: 'monthly',
		writeTaskChildLine: true, autoBlockId: true,
		enableSound: true, sound: 'chime', volume: 70, notifyBreakEnd: true, systemNotification: false,
		showStatusBar: true, author: '',
	})
})
