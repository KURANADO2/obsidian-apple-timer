import { describe, expect, test } from 'vitest'
import { handleRestart, shouldNotifySystem } from '../src/main'
import { DEFAULT_SETTINGS, Settings } from '../src/settings'
import type { RestartResolution, SessionRecord } from '../src/types'

function settings(over: Partial<Settings> = {}): Settings {
	return { ...DEFAULT_SETTINGS, ...over }
}

const expiredRecord: SessionRecord = {
	kind: 'focus',
	title: 'Overnight focus',
	startMs: new Date(2026, 11, 1, 10, 0).getTime(),
	endMs: new Date(2026, 11, 1, 10, 25).getTime(),
	durationMinutes: 25,
	status: 'done',
	interruptions: 1,
	taskPath: 'Projects/X.md',
	taskBlockId: 'pomo-abc123',
	author: 'jing',
}

function fakeDeps(userChoice: 'done' | 'abandoned') {
	const written: SessionRecord[] = []
	const shown: SessionRecord[] = []
	return {
		written,
		shown,
		deps: {
			write: async (r: SessionRecord) => {
				written.push(r)
			},
			showModal: async (r: SessionRecord) => {
				shown.push(r)
				return userChoice
			},
		},
	}
}

describe('handleRestart', () => {
	test('prompt-expired-focus + user rules Completed → record written as done', async () => {
		const { written, shown, deps } = fakeDeps('done')
		const resolution: RestartResolution = { action: 'prompt-expired-focus', record: expiredRecord }
		await handleRestart(resolution, deps)
		expect(shown).toEqual([expiredRecord])
		expect(written).toEqual([{ ...expiredRecord, status: 'done' }])
	})

	test('prompt-expired-focus + user rules Abandoned → record written as abandoned', async () => {
		const { written, deps } = fakeDeps('abandoned')
		await handleRestart({ action: 'prompt-expired-focus', record: expiredRecord }, deps)
		expect(written).toEqual([{ ...expiredRecord, status: 'abandoned' }])
	})

	test('silent-idle → no modal, nothing written', async () => {
		const { written, shown, deps } = fakeDeps('done')
		await handleRestart({ action: 'silent-idle' }, deps)
		expect(written).toEqual([])
		expect(shown).toEqual([])
	})

	test('none and restored → nothing happens', async () => {
		const a = fakeDeps('done')
		await handleRestart({ action: 'none' }, a.deps)
		expect(a.written).toEqual([])
		const b = fakeDeps('done')
		await handleRestart({ action: 'restored' }, b.deps)
		expect(b.written).toEqual([])
	})
})

describe('shouldNotifySystem', () => {
	test('focus-completed follows the systemNotification switch', () => {
		expect(shouldNotifySystem('focus-completed', settings({ systemNotification: true }))).toBe(true)
		expect(shouldNotifySystem('focus-completed', settings({ systemNotification: false }))).toBe(false)
	})

	test('break-completed additionally requires notifyBreakEnd', () => {
		expect(shouldNotifySystem('break-completed', settings({ systemNotification: true, notifyBreakEnd: true }))).toBe(true)
		expect(shouldNotifySystem('break-completed', settings({ systemNotification: true, notifyBreakEnd: false }))).toBe(false)
	})

	test('break-skipped never notifies (a skip is a deliberate user action)', () => {
		expect(shouldNotifySystem('break-skipped', settings({ systemNotification: true }))).toBe(false)
	})

	test('other events never notify', () => {
		expect(shouldNotifySystem('focus-started', settings({ systemNotification: true }))).toBe(false)
		expect(shouldNotifySystem('paused', settings({ systemNotification: true }))).toBe(false)
	})
})
