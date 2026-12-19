import { describe, expect, test, vi } from 'vitest'
import { App, ButtonComponent, DropdownComponent, Setting } from 'obsidian'
import { AppleTimerSettingTab, DEFAULT_SETTINGS, type SettingsHost } from '../src/settings'

function makeTab() {
	const host = {
		settings: structuredClone(DEFAULT_SETTINGS),
		saveSettings: vi.fn(async () => {}),
	} as unknown as SettingsHost
	const tab = new AppleTimerSettingTab(new App(), host)
	return { tab, host }
}

/** stub-only surface (updateCalls) is not on the real obsidian types */
function updateCalls(tab: AppleTimerSettingTab): number {
	return (tab as unknown as { updateCalls: number }).updateCalls
}

/** all control-bearing definitions across groups, in render order */
function controlDefs(tab: AppleTimerSettingTab): any[] {
	return tab.getSettingDefinitions()
		.filter((d: any) => d.type === 'group')
		.flatMap((g: any) => g.items ?? [])
		.filter((d: any) => d.control)
}

function allItems(tab: AppleTimerSettingTab): any[] {
	return tab.getSettingDefinitions()
		.filter((d: any) => d.type === 'group')
		.flatMap((g: any) => g.items ?? [])
}

describe('declarative definitions — six sections (task 3)', () => {
	test('group headings in order', () => {
		const { tab } = makeTab()
		const groups = tab.getSettingDefinitions().filter((d: any) => d.type === 'group')
		expect(groups.map((g: any) => g.heading)).toEqual([
			'Timers', 'Automation', 'Logging', 'Task linking', 'Sound', 'Appearance & author',
		])
	})

	test('25 control rows match the audited name/type/key table', () => {
		const { tab } = makeTab()
		const expected = [
			{ name: 'Seconds mode (testing)', type: 'toggle', key: 'secondsMode' },
			{ name: 'Focus duration', type: 'slider', key: 'focusMinutes' },
			{ name: 'Short break duration', type: 'slider', key: 'shortBreakMinutes' },
			{ name: 'Long break duration', type: 'slider', key: 'longBreakMinutes' },
			{ name: 'Long break interval', type: 'slider', key: 'longBreakInterval' },
			{ name: 'Auto-start breaks', type: 'toggle', key: 'autoStartBreak' },
			{ name: 'Auto-start next focus session', type: 'toggle', key: 'autoStartFocus' },
			{ name: 'Enable logging', type: 'toggle', key: 'enableLogging' },
			{ name: 'Log folder', type: 'text', key: 'recordFolder' },
			{ name: 'Log file rotation', type: 'dropdown', key: 'rotation' },
			{ name: 'Ask what moved forward', type: 'toggle', key: 'askWrapUpNote' },
			{ name: 'Write child line under task', type: 'toggle', key: 'writeTaskChildLine' },
			{ name: 'Auto-append block reference', type: 'toggle', key: 'autoBlockId' },
			{ name: 'Enable sound', type: 'toggle', key: 'enableSound' },
			{ name: 'Volume', type: 'slider', key: 'volume' },
			{ name: 'Repeat', type: 'slider', key: 'soundRepeat' },
			{ name: 'Repeat gap', type: 'slider', key: 'soundGapSec' },
			{ name: 'Also alert on break end', type: 'toggle', key: 'notifyBreakEnd' },
			{ name: 'System notification', type: 'toggle', key: 'systemNotification' },
			{ name: 'Show status bar timer', type: 'toggle', key: 'showStatusBar' },
			{ name: 'Show attention badges', type: 'toggle', key: 'showAttentionBadges' },
			{ name: 'Show apple counts on task lines', type: 'toggle', key: 'showTaskApples' },
			{ name: 'Task apple style', type: 'dropdown', key: 'taskAppleStyle' },
			{ name: 'Cycle display', type: 'dropdown', key: 'panelCycleStyle' },
			{ name: 'Author name', type: 'text', key: 'author' },
		]
		const actual = controlDefs(tab).map((d: any) => ({ name: d.name, type: d.control.type, key: d.control.key }))
		expect(actual).toEqual(expected)
	})

	test('all 7 sliders hide the inline value (displayFormat empty)', () => {
		const { tab } = makeTab()
		const sliders = controlDefs(tab).filter((d: any) => d.control.type === 'slider')
		expect(sliders).toHaveLength(7)
		for (const slider of sliders) expect(slider.control.displayFormat(42)).toBe('')
	})

	test('duration slider limits follow secondsMode at definition-build time', () => {
		const { tab, host } = makeTab()
		const byKey = (k: string) => controlDefs(tab).find((d: any) => d.control.key === k).control
		expect(byKey('focusMinutes')).toMatchObject({ min: 1, max: 60, step: 1 })
		expect(byKey('shortBreakMinutes')).toMatchObject({ min: 1, max: 30, step: 1 })
		host.settings.secondsMode = true
		expect(byKey('focusMinutes')).toMatchObject({ min: 5, max: 600, step: 5 })
		expect(byKey('shortBreakMinutes')).toMatchObject({ min: 1, max: 300, step: 1 })
	})

	test('Alert sound is a render row (dropdown + Preview button share one row)', () => {
		const { tab } = makeTab()
		const def = allItems(tab).find((d: any) => d.name === 'Alert sound')
		expect(def).toBeDefined()
		expect(typeof def.render).toBe('function')
		expect(def.control).toBeUndefined()
	})

	test('getControlValue reads live host settings; control keys are unique', () => {
		const { tab, host } = makeTab()
		expect(tab.getControlValue('volume')).toBe(70)
		expect(tab.getControlValue('pollIntervalSec')).toBe('3')
		expect(tab.getControlValue('focusMinutes')).toBe(25)
		host.settings.volume = 40
		expect(tab.getControlValue('volume')).toBe(40)
		const keys = controlDefs(tab).map((d: any) => d.control.key)
		expect(new Set(keys).size).toBe(keys.length)
	})

	test('setControlValue writes through and saves exactly once', async () => {
		const { tab, host } = makeTab()
		await tab.setControlValue('volume', 40)
		expect(host.settings.volume).toBe(40)
		expect(host.saveSettings).toHaveBeenCalledTimes(1)
	})

	test('structural keys trigger update(); plain keys do not', async () => {
		const { tab } = makeTab()
		await tab.setControlValue('secondsMode', true)
		expect(updateCalls(tab)).toBe(1)
		await tab.setControlValue('autoStartBreak', true)
		expect(updateCalls(tab)).toBe(1)
	})

	test('systemNotification write is safe under node (Notification guard) and saves', async () => {
		const { tab, host } = makeTab()
		await tab.setControlValue('systemNotification', true)
		expect(host.settings.systemNotification).toBe(true)
		expect(host.saveSettings).toHaveBeenCalledTimes(1)
	})

	test('Alert sound render builds dropdown + button; dangling selection stays visible', () => {
		const { tab, host } = makeTab()
		const def = allItems(tab).find((d: any) => d.name === 'Alert sound')
		const setting = new Setting({} as any)
		def.render(setting, {} as any)
		expect(setting.components.some((c: any) => c instanceof DropdownComponent)).toBe(true)
		expect(setting.components.some((c: any) => c instanceof ButtonComponent)).toBe(true)
		const dropdown = setting.components.find((c: any) => c instanceof DropdownComponent) as unknown as { options: Record<string, string> }
		expect(dropdown.options['chime']).toBeDefined()

		host.settings.sound = 'gone.mp3'
		const setting2 = new Setting({} as any)
		def.render(setting2, {} as any)
		const dropdown2 = setting2.components.find((c: any) => c instanceof DropdownComponent) as unknown as { options: Record<string, string> }
		expect(dropdown2.options['gone.mp3']).toBe('gone.mp3')
	})
})