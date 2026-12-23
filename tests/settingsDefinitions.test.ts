import { describe, expect, test, vi } from 'vitest'
import { App, ButtonComponent, DropdownComponent, Setting, ToggleComponent } from 'obsidian'
import { AppleTimerSettingTab, DEFAULT_SETTINGS, type SettingsHost } from '../src/settings'

function makeTab(members?: Array<{ personId: string; name: string }>) {
	const saveSpy = vi.fn(async () => {})
	const host = {
		settings: structuredClone(DEFAULT_SETTINGS),
		saveSettings: saveSpy,
		...(members ? { getPresenceMembers: () => members } : {}),
	} as unknown as SettingsHost
	const tab = new AppleTimerSettingTab(new App(), host)
	return { tab, host, saveSpy }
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

/** every row including top-level definitions (Restore), in render order */
function fullRows(tab: AppleTimerSettingTab): any[] {
	return tab.getSettingDefinitions().flatMap((d: any) => (d.type === 'group' ? (d.items ?? []) : [d]))
}

describe('declarative definitions — six sections (task 3)', () => {
	test('first six group headings in order (full tree guarded in task 4 block)', () => {
		const { tab } = makeTab()
		const groups = tab.getSettingDefinitions().filter((d: any) => d.type === 'group')
		expect(groups.slice(0, 6).map((g: any) => g.heading)).toEqual([
			'Timers', 'Automation', 'Logging', 'Stats', 'Task linking', 'Sound',
		])
	})

	test('25 control rows in the first six sections match the audited name/type/key table', () => {
		const { tab } = makeTab()
		const six = ['Timers', 'Automation', 'Logging', 'Task linking', 'Sound', 'Appearance & author']
		const sixControls = tab.getSettingDefinitions()
			.filter((d: any) => d.type === 'group' && six.includes(d.heading))
			.flatMap((g: any) => g.items ?? [])
			.filter((d: any) => d.control)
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
		const actual = sixControls.map((d: any) => ({ name: d.name, type: d.control.type, key: d.control.key }))
		expect(actual).toEqual(expected)
	})

	test('all 7 sliders show the inline value with unit suffixes', () => {
		const { tab, host } = makeTab()
		const sliders = controlDefs(tab).filter((d: any) => d.control.type === 'slider')
		expect(sliders).toHaveLength(7)
		const byKey = (k: string) => controlDefs(tab).find((d: any) => d.control.key === k).control
		// normal mode: durations read in minutes
		expect(byKey('focusMinutes').displayFormat(25)).toBe('25min')
		expect(byKey('shortBreakMinutes').displayFormat(5)).toBe('5min')
		expect(byKey('longBreakMinutes').displayFormat(15)).toBe('15min')
		expect(byKey('longBreakInterval').displayFormat(4)).toBe('4') // dimensionless count, desc gives context
		expect(byKey('volume').displayFormat(70)).toBe('70%')
		expect(byKey('soundRepeat').displayFormat(3)).toBe('3×')
		expect(byKey('soundGapSec').displayFormat(0.5)).toBe('0.5s')
		// secondsMode flips the duration unit to seconds (read live)
		host.settings.secondsMode = true
		expect(byKey('focusMinutes').displayFormat(1500)).toBe('1500s')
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

	test('Focus sound is a render row (dropdown + Preview button share one row)', () => {
		const { tab } = makeTab()
		const def = allItems(tab).find((d: any) => d.name === 'Focus sound')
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
		const { tab, host, saveSpy } = makeTab()
		await tab.setControlValue('volume', 40)
		expect(host.settings.volume).toBe(40)
		expect(saveSpy).toHaveBeenCalledTimes(1)
	})

	test('structural keys trigger update(); plain keys do not', async () => {
		const { tab } = makeTab()
		await tab.setControlValue('secondsMode', true)
		expect(updateCalls(tab)).toBe(1)
		await tab.setControlValue('autoStartBreak', true)
		expect(updateCalls(tab)).toBe(1)
	})

	test('systemNotification write is safe under node (Notification guard) and saves', async () => {
		const { tab, host, saveSpy } = makeTab()
		await tab.setControlValue('systemNotification', true)
		expect(host.settings.systemNotification).toBe(true)
		expect(saveSpy).toHaveBeenCalledTimes(1)
	})

	test('stats toggle writes call syncStatsNote with the mapped view; folder write does not', async () => {
		const { tab, host } = makeTab()
		const syncSpy = vi.fn(async () => {})
		;(host as unknown as { syncStatsNote: typeof syncSpy }).syncStatsNote = syncSpy
		await tab.setControlValue('statsHeatmap', true)
		expect(syncSpy).toHaveBeenCalledWith('heatmap', true)
		await tab.setControlValue('statsOrchard', false)
		expect(syncSpy).toHaveBeenCalledWith('orchard', false)
		await tab.setControlValue('statsNoteFolder', 'Charts')
		expect(syncSpy).toHaveBeenCalledTimes(2)
	})

	test('Stats rows render in statsOrder with toggle and up/down buttons', () => {
		const { tab, host } = makeTab()
		host.settings.statsOrder = ['week', 'heatmap', 'orchard', 'calibration', 'interruptions']
		const stats = tab.getSettingDefinitions().find((d: any) => d.heading === 'Stats') as any
		const rows = stats.items.filter((d: any) => d.name !== 'Stats note folder')
		expect(rows.map((d: any) => d.name)).toEqual(['Week orchard', 'Heatmap', 'Year orchard', 'Estimate calibration', 'Interruptions'])
		const setting = new Setting({} as any)
		rows[0].render(setting, {} as any)
		expect(setting.components.some((c: any) => c instanceof ToggleComponent)).toBe(true)
		const buttons = setting.components.filter((c: any) => c instanceof ButtonComponent) as any[]
		expect(buttons).toHaveLength(2)
		expect(buttons[0].disabled).toBe(true) // first row: up disabled
		expect(buttons[1].disabled).toBe(false)
	})

	test('up/down buttons move the view, save, sync note order and rebuild', async () => {
		const { tab, host, saveSpy } = makeTab()
		const reorderSpy = vi.fn(async () => {})
		;(host as any).reorderStatsNote = reorderSpy
		const stats = tab.getSettingDefinitions().find((d: any) => d.heading === 'Stats') as any
		const heatRow = stats.items.find((d: any) => d.name === 'Heatmap')
		const setting = new Setting({} as any)
		heatRow.render(setting, {} as any)
		const buttons = setting.components.filter((c: any) => c instanceof ButtonComponent) as any[]
		await buttons[1].clickCb() // down: heatmap idx0 → 1
		expect(host.settings.statsOrder[1]).toBe('heatmap')
		expect(reorderSpy).toHaveBeenCalledWith(host.settings.statsOrder)
		expect(saveSpy).toHaveBeenCalled()
	})

	test('stats toggle in render row still routes through setControlValue sync hook', async () => {
		const { tab, host } = makeTab()
		const syncSpy = vi.fn(async () => {})
		;(host as any).syncStatsNote = syncSpy
		const stats = tab.getSettingDefinitions().find((d: any) => d.heading === 'Stats') as any
		const setting = new Setting({} as any)
		stats.items.find((d: any) => d.name === 'Heatmap').render(setting, {} as any)
		const toggle = setting.components.find((c: any) => c instanceof ToggleComponent) as any
		await toggle.changeCb(true)
		expect(syncSpy).toHaveBeenCalledWith('heatmap', true)
	})

	test('Focus sound render builds dropdown + button; dangling selection stays visible', () => {
		const { tab, host } = makeTab()
		const def = allItems(tab).find((d: any) => d.name === 'Focus sound')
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

	test('Break sound is a render row with Same-as-focus option; dangling selection stays visible', () => {
		const { tab, host } = makeTab()
		const def = allItems(tab).find((d: any) => d.name === 'Break sound')
		expect(def).toBeDefined()
		expect(typeof def.render).toBe('function')
		expect(def.control).toBeUndefined()
		const setting = new Setting({} as any)
		def.render(setting, {} as any)
		const dropdown = setting.components.find((c: any) => c instanceof DropdownComponent) as unknown as { options: Record<string, string> }
		expect(dropdown.options['same']).toBe('Same as focus sound')
		expect(dropdown.options['schoolEnd']).toBeDefined()
		expect(setting.components.some((c: any) => c instanceof ButtonComponent)).toBe(true)
		host.settings.breakSound = 'gone.mp3'
		const setting2 = new Setting({} as any)
		def.render(setting2, {} as any)
		const dropdown2 = setting2.components.find((c: any) => c instanceof DropdownComponent) as unknown as { options: Record<string, string> }
		expect(dropdown2.options['gone.mp3']).toBe('gone.mp3')
	})
})

describe('presence, members, pairing, restore (task 4)', () => {
	test('all 9 group headings in order', () => {
		const { tab } = makeTab()
		const groups = tab.getSettingDefinitions().filter((d: any) => d.type === 'group')
		expect(groups.map((g: any) => g.heading)).toEqual([
			'Timers', 'Automation', 'Logging', 'Stats', 'Task linking', 'Sound', 'Appearance & author', 'Presence', 'Room members',
		])
	})

	test('Presence has 7 control rows plus the Room token / Room key / Create encrypted room render rows', () => {
		const { tab } = makeTab()
		const presence = tab.getSettingDefinitions().find((d: any) => d.heading === 'Presence') as any
		const controls = presence.items.filter((d: any) => d.control)
		expect(controls.map((d: any) => ({ name: d.name, type: d.control.type, key: d.control.key }))).toEqual([
			{ name: 'Enable presence', type: 'toggle', key: 'enablePresence' },
			{ name: 'Relay URL', type: 'text', key: 'relayUrl' },
			{ name: 'Display name', type: 'text', key: 'presenceName' },
			{ name: 'Let peers see my status', type: 'toggle', key: 'broadcastMyPresence' },
			{ name: 'Show peers in my panel', type: 'toggle', key: 'watchPeers' },
			{ name: 'Receive focus-together invites', type: 'toggle', key: 'receiveInvites' },
			{ name: 'Poll interval', type: 'dropdown', key: 'pollIntervalSec' },
		])
		const token = presence.items.find((d: any) => d.name === 'Room token')
		expect(typeof token.render).toBe('function')
		expect(token.control).toBeUndefined()
		// E2E (design 2026-12-23): Room key + Create encrypted room are render rows too
		const roomKey = presence.items.find((d: any) => d.name === 'Room key')
		expect(typeof roomKey.render).toBe('function')
		expect(roomKey.control).toBeUndefined()
		const create = presence.items.find((d: any) => d.name === 'Create encrypted room')
		expect(typeof create.render).toBe('function')
		expect(create.control).toBeUndefined()
	})

	test('row counts: 46 fixed rows with empty roster, 47 with two members; pairing ends members group, Restore ends tab', () => {
		const empty = makeTab()
		expect(fullRows(empty.tab)).toHaveLength(46)
		expect(controlDefs(empty.tab)).toHaveLength(33)

		const two = makeTab([{ personId: 'p-abcd', name: 'Alice' }, { personId: 'p-wxyz', name: '' }])
		expect(fullRows(two.tab)).toHaveLength(47)

		const defs = two.tab.getSettingDefinitions() as any[]
		const membersGroup = defs.find((d: any) => d.heading === 'Room members')
		const lastMemberItem = membersGroup.items[membersGroup.items.length - 1]
		expect(lastMemberItem.name).toBe('')
		expect(lastMemberItem.aliases).toContain('pairing')
		expect(defs[defs.length - 1].name).toBe('Restore default settings')
	})

	test('member rows carry name and personId-suffix desc; unnamed members fall back; empty state desc verbatim', () => {
		const { tab } = makeTab([{ personId: 'p-abcd', name: 'Alice' }, { personId: 'p-wxyz', name: '' }])
		const rows = fullRows(tab)
		const alice = rows.find((d: any) => d.name === 'Alice')
		expect(alice.desc).toBe('personId …abcd')
		const unnamed = rows.find((d: any) => d.name === 'member wxyz')
		expect(unnamed.desc).toBe('personId …wxyz')

		const empty = makeTab()
		const emptyState = fullRows(empty.tab).find((d: any) => d.name === '' && d.desc)
		expect(emptyState.desc).toBe('Peers appear here after they connect, or paste a pairing string to add one')
	})

	test('pairing row has empty name with search aliases; Restore row keeps its name', () => {
		const { tab } = makeTab()
		const pairing = fullRows(tab).find((d: any) => d.aliases)
		expect(pairing.name).toBe('')
		expect(pairing.aliases).toEqual(['pairing', 'copy pairing string', 'paste pairing string', 'test connection'])
		expect(fullRows(tab).some((d: any) => d.name === 'Restore default settings')).toBe(true)
	})

	test('member render builds three opt-in toggles whose onChange writes/deletes the Record entries and saves', async () => {
		const { tab, host, saveSpy } = makeTab([{ personId: 'p-abcd', name: 'Alice' }])
		const def = fullRows(tab).find((d: any) => d.name === 'Alice')
		const setting = new Setting({} as any)
		def.render(setting, {} as any)
		const toggles = setting.components.filter((c: any) => c instanceof ToggleComponent) as unknown as Array<{ changeCb: (v: boolean) => Promise<void> }>
		expect(toggles).toHaveLength(3)

		await toggles[0].changeCb(true)
		expect(host.settings.shareTitleWith['p-abcd']).toBe(true)
		await toggles[0].changeCb(false)
		expect('p-abcd' in host.settings.shareTitleWith).toBe(false)

		await toggles[1].changeCb(true)
		expect(host.settings.shareRecordsWith['p-abcd']).toBe(true)
		await toggles[2].changeCb(true)
		expect(host.settings.copyPeerLogFrom['p-abcd']).toBe(true)
		expect(saveSpy).toHaveBeenCalledTimes(4)
	})

	test('reset button only appears for members with state', () => {
		const { tab, host } = makeTab([{ personId: 'p-abcd', name: 'Alice' }, { personId: 'p-wxyz', name: '' }])
		host.settings.knownContacts['p-abcd'] = 'Alice'
		const rows = fullRows(tab)
		const withState = new Setting({} as any)
		rows.find((d: any) => d.name === 'Alice').render(withState, {} as any)
		expect(withState.components.some((c: any) => c instanceof ButtonComponent)).toBe(true)
		const stateless = new Setting({} as any)
		rows.find((d: any) => d.name === 'member wxyz').render(stateless, {} as any)
		expect(stateless.components.some((c: any) => c instanceof ButtonComponent)).toBe(false)
	})

	test('Restore render marks the button destructive unconditionally', () => {
		const { tab } = makeTab()
		const def = fullRows(tab).find((d: any) => d.name === 'Restore default settings')
		const setting = new Setting({} as any)
		def.render(setting, {} as any)
		const button = setting.components.find((c: any) => c instanceof ButtonComponent) as unknown as { destructive: boolean }
		expect(button.destructive).toBe(true)
	})

	test('enablePresence and watchPeers writes trigger update()', async () => {
		const { tab } = makeTab()
		await tab.setControlValue('enablePresence', true)
		expect(updateCalls(tab)).toBe(1)
		await tab.setControlValue('watchPeers', false)
		expect(updateCalls(tab)).toBe(2)
	})

	test('display() is gone from the tab class', () => {
		expect(Object.prototype.hasOwnProperty.call(AppleTimerSettingTab.prototype, 'display')).toBe(false)
	})

	test('wording freeze: every fixed row name/desc matches the pre-migration literals', () => {
		const { tab } = makeTab()
		// extracted from git show HEAD:src/settings.ts before display() removal (2026-12-19)
		const expected: Array<[string, string | undefined]> = [
			['Seconds mode (testing)', 'Duration sliders use seconds instead of minutes for fast end-to-end testing. Numbers keep their value and change unit when toggled — reset your durations after switching back'],
			['Focus duration', 'Length of a focus session, in minutes'],
			['Short break duration', 'Length of a short break, in minutes'],
			['Long break duration', 'Length of a long break, in minutes'],
			['Long break interval', 'Take a long break every N focus sessions'],
			['Auto-start breaks', 'Start the break countdown automatically when a focus session completes'],
			['Auto-start next focus session', 'Start the next focus session automatically when a break ends (reuses the previous title and anchor)'],
			['Enable logging', 'Write completed and abandoned sessions to a Markdown log file'],
			['Log folder', 'Vault folder for log files'],
			['Log file rotation', 'How often a new log file is started'],
			['Ask what moved forward', 'After a focus session completes, offer an optional one-line progress note in the panel'],
			['Stats note folder', 'Vault folder for the stats note (apple-stats.md). The toggles below add or remove each chart\'s block in that note'],
			['Heatmap', 'GitHub-style heatmap of your completed focus sessions'],
			['Year orchard', 'An apple tree growing your whole year of sessions'],
			['Week orchard', 'Seven day-trees for the current week'],
			['Estimate calibration', 'How your estimates compare with actual sessions'],
			['Interruptions', 'Reasons, hours and split of your interruption notes'],
			['Write child line under task', 'After a completed focus session anchored to a task, append a summary child line under it'],
			['Auto-append block reference', 'Add a ^apple-xxxxxx block reference to the task line when anchoring, if it has none'],
			['Enable sound', 'Play a sound when a session ends'],
			['Focus sound', 'Built-in synthesized sounds, or any audio file in your vault'],
			['Break sound', 'Sound for break end; "Same as focus sound" follows the focus setting'],
			['Volume', 'Playback volume for the alert sound'],
			['Repeat', 'Play the alert sound this many times, with a short gap between plays'],
			['Repeat gap', 'Silence between repeat plays, in seconds'],
			['Also alert on break end', 'Play a sound when a break ends, too'],
			['System notification', 'Show a desktop notification when a session ends (desktop only; disabled gracefully on mobile)'],
			['Show status bar timer', 'Display a compact countdown in the status bar'],
			['Show attention badges', 'Cumulative focus time beside note titles and apple counts at task line ends'],
			['Show apple counts on task lines', 'Cumulative completed-session apples at the end of anchored task lines; turning this off also hides the 🎯 estimate badge'],
			['Task apple style', 'How the task apple count is drawn'],
			['Cycle display', "How the current cycle's progress is drawn"],
			['Author name', 'Optional. Written as the author field in log records (for shared-vault setups)'],
			['Enable presence', 'Show live focus status between people who connect to the same self-hosted relay. OFF = zero network requests — no packets, no timers'],
			['Relay URL', 'Your self-hosted relay, e.g. https://relay.example.ts.net or http://100.x.y.z:8787 — run relay/apple-presence-relay.mjs on any always-on machine (see relay/README.md). Encrypted rooms need RELAY_MODE=encrypted on the relay'],
			['Room token', 'Shared room token — anyone holding it can read and write the room'],
			['Room key', 'End-to-end encryption key for this room — leave empty for a plaintext room. With a key set, the relay only ever sees ciphertext (it must run with RELAY_MODE=encrypted). To remove someone: rotate the relay token (RELAY_ROTATE=1 install.sh), then create a new encrypted room and re-invite everyone'],
			['Create encrypted room', 'Generates a fresh room key and copies a pairing string — send it to your members. The relay must run with RELAY_MODE=encrypted; everyone pastes the pairing string to join'],
			['Display name', 'Shown to peers. Falls back to Author name, then "Anonymous". Importing a pairing string never changes this'],
			['Let peers see my status', 'Turn off to watch without being seen — this device stops broadcasting entirely'],
			['Show peers in my panel', 'Turn off to be seen without watching — hides the Peers section'],
			['Receive focus-together invites', 'Show invitations to start a focus session together with the room. Requires broadcasting and watching peers to be on. Turning this off only affects new invitations — a countdown you already joined runs on; use Leave to exit'],
			['Poll interval', 'How often presence is exchanged with the relay'],
			['', 'Peers appear here after they connect, or paste a pairing string to add one'],
			['', undefined],
			['Restore default settings', 'Reset timers, automation, logging, stats, task linking, sound, appearance and presence switches to their defaults. Author name, display name, relay URL, room token, room key, contacts and sharing choices are kept'],
		]
		const actual = fullRows(tab).map((d: any) => [d.name, d.desc])
		expect(actual).toEqual(expected)
	})
})