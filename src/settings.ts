import { App, Notice, Plugin, PluginSettingTab, requireApiVersion, Setting } from 'obsidian'
import type { SettingDefinitionControl, SettingDefinitionItem } from 'obsidian'
import type { TaskAppleStyle } from './records/badges'
import { forgetContact } from './presence/protocol'
import { ConfirmModal } from './ui/confirmModal'
import {
	AUDIO_EXTENSIONS,
	BUILTIN_SOUNDS,
	listAudioFiles,
	requestSystemNotificationPermission,
} from './sound/sound'
import { GAP_MAX_SEC, GAP_MIN_SEC, REPEAT_MAX, REPEAT_MIN, clampGap, clampRepeat } from './sound/schedule'
import { durationSliderSpec, type DurationSliderSpec } from './timer/duration'

export { AUDIO_EXTENSIONS, listAudioFiles }

// slider spec moved to the pure duration module (design 2026-12-14) — re-exported
// so existing import paths (settingsTab, tests) keep working
export { durationSliderSpec, type DurationSliderSpec }

// unit conversions moved to the pure control-value module (design 2026-12-19);
// imported for display()'s own use and re-exported for existing import paths
import { minutesToSlider, readControlValue, sliderToMinutes, writeControlValue, type ControlKey } from './settings/controlValues'
export { minutesToSlider, sliderToMinutes }

export type Rotation = 'none' | 'daily' | 'monthly' | 'yearly'

/** panel cycle progress display: classic dots or the storybook twig (design 2026-12-14 §5.1) */
export type PanelCycleStyle = 'dots' | 'twig'

export interface Settings {
	// Timers
	focusMinutes: number
	shortBreakMinutes: number
	longBreakMinutes: number
	longBreakInterval: number
	/** durations sliders work in seconds instead of minutes (fast testing) */
	secondsMode: boolean
	// Automation
	autoStartBreak: boolean
	autoStartFocus: boolean
	// Logging
	enableLogging: boolean
	recordFolder: string
	rotation: Rotation
	// Task linking
	writeTaskChildLine: boolean
	autoBlockId: boolean
	/** offer an optional one-line progress note when a focus session completes (design 2026-12-17) */
	askWrapUpNote: boolean
	// Sound
	enableSound: boolean
	sound: string
	volume: number
	/** alert sound repeat count, 1–5 (spec 2026-12-09) */
	soundRepeat: number
	/** silence between repeat plays, in seconds, 0.2–2 */
	soundGapSec: number
	notifyBreakEnd: boolean
	systemNotification: boolean
	// Appearance / multi-user reserve
	showStatusBar: boolean
	/** attention badges: cumulative focus beside note titles, apple counts at task line ends (design 2026-12-13) */
	showAttentionBadges: boolean
	/** task-line apple counts only; title badge stays under showAttentionBadges (polish 2026-12-13) */
	showTaskApples: boolean
	/** multiplier = 🍎×3, repeat = one apple per session (polish 2026-12-13) */
	taskAppleStyle: TaskAppleStyle
	/** panel cycle progress: dots (default) or storybook twig (design 2026-12-14) */
	panelCycleStyle: PanelCycleStyle
	author: string
	// Presence (design §10) — all network activity is gated by enablePresence
	enablePresence: boolean
	relayUrl: string
	roomToken: string
	presenceName: string
	broadcastMyPresence: boolean
	watchPeers: boolean
	/** receive room invitations to focus together (sync-focus design 2026-12-18 §6.1) */
	receiveInvites: boolean
	pollIntervalSec: number
	/** {personId: true} — per-pair opt-in for sharing title/task */
	shareTitleWith: Record<string, boolean>
	/** {personId: true} — per-pair opt-in for sharing settled records (design §5.1) */
	shareRecordsWith: Record<string, boolean>
	/** {personId: true} — per-person opt-in to copy their settled records into my log */
	copyPeerLogFrom: Record<string, boolean>
	/** {personId: name} — registered via pairing-string paste */
	knownContacts: Record<string, string>
}

export const DEFAULT_SETTINGS: Settings = {
	focusMinutes: 25,
	shortBreakMinutes: 5,
	longBreakMinutes: 15,
	longBreakInterval: 4,
	secondsMode: false,
	autoStartBreak: false,
	autoStartFocus: false,
	enableLogging: true,
	recordFolder: 'Apple',
	rotation: 'monthly',
	writeTaskChildLine: true,
	autoBlockId: true,
	askWrapUpNote: true,
	enableSound: true,
	sound: 'chime',
	volume: 70,
	soundRepeat: 1,
	soundGapSec: 0.5,
	notifyBreakEnd: true,
	systemNotification: false,
	showStatusBar: true,
	showAttentionBadges: true,
	showTaskApples: true,
	taskAppleStyle: 'multiplier',
	panelCycleStyle: 'dots',
	author: '',
	enablePresence: false,
	relayUrl: '',
	roomToken: '',
	presenceName: '',
	broadcastMyPresence: true,
	watchPeers: true,
	receiveInvites: true,
	pollIntervalSec: 3,
	shareTitleWith: {},
	shareRecordsWith: {},
	copyPeerLogFrom: {},
	knownContacts: {},
}

/**
 * Factory reset for behavior settings only. Identity and pairing data
 * (author, presence name, relay config, contacts and sharing choices)
 * survives — wiping those would tear down every pairing (design 2026-12-11).
 */
export function resetToDefaults(current: Settings): Settings {
	return {
		...DEFAULT_SETTINGS,
		author: current.author,
		presenceName: current.presenceName,
		relayUrl: current.relayUrl,
		roomToken: current.roomToken,
		knownContacts: { ...current.knownContacts },
		shareTitleWith: { ...current.shareTitleWith },
		shareRecordsWith: { ...current.shareRecordsWith },
		copyPeerLogFrom: { ...current.copyPeerLogFrom },
	}
}

// AUDIO_EXTENSIONS / listAudioFiles now live in sound.ts and are re-exported above.

/**
 * Structural host contract so settings.ts never imports main.ts (no cycle).
 * main.ts's plugin class satisfies it.
 */
export interface SettingsHost extends Plugin {
	settings: Settings
	saveSettings(): Promise<void>
	previewSound?(): Promise<void>
	/** person-level roster for the Presence member list: contacts ∪ discovered */
	getPresenceMembers?(): Array<{ personId: string; name: string }>
	/** returns the copied string, or null when relay URL/token are not configured */
	copyPairingString?(): Promise<string | null>
	pastePairingString?(): Promise<void>
	testPresenceConnection?(): Promise<'ok' | 'unreachable' | 'unconfigured'>
}

export class AppleTimerSettingTab extends PluginSettingTab {
	private host: SettingsHost

	constructor(app: App, plugin: SettingsHost) {
		super(app, plugin)
		this.host = plugin
	}

	private get s(): Settings {
		return this.host.settings
	}

	private async save(): Promise<void> {
		await this.host.saveSettings()
	}

	// ---- declarative settings (design 2026-12-19) ----

	getControlValue(key: string): unknown {
		return readControlValue(this.s, key as ControlKey)
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		writeControlValue(this.s, key as ControlKey, value)
		if (key === 'systemNotification' && value === true) requestSystemNotificationPermission()
		await this.save()
		// structural changes rebuild the definitions (slider limits/unit mapping,
		// presence roster); plain value changes need no re-render (spec §5.3)
		if (key === 'secondsMode' || key === 'enablePresence' || key === 'watchPeers') this.update()
	}

	private toggleDef(name: string, desc: string, key: ControlKey): SettingDefinitionControl {
		return { name, desc, control: { type: 'toggle', key } }
	}

	private textDef(name: string, desc: string, key: ControlKey, placeholder: string): SettingDefinitionControl {
		return { name, desc, control: { type: 'text', key, placeholder } }
	}

	private dropdownDef(name: string, desc: string, key: ControlKey, options: Record<string, string>): SettingDefinitionControl {
		return { name, desc, control: { type: 'dropdown', key, options } }
	}

	private sliderDef(name: string, desc: string, key: ControlKey, min: number, max: number, step: number): SettingDefinitionControl {
		// displayFormat '' keeps today's look: imperative sliders never showed an
		// inline value (no setDynamicTooltip). 1.13.1+ API; on exactly 1.13.0 the
		// framework ignores it — accepted cosmetic difference (spec §5.1)
		return { name, desc, control: { type: 'slider', key, min, max, step, displayFormat: () => '' } }
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const focusSpec = durationSliderSpec(this.s.secondsMode, 'focus')
		const breakSpec = durationSliderSpec(this.s.secondsMode, 'break')
		return [
			{
				type: 'group',
				heading: 'Timers',
				items: [
					this.toggleDef('Seconds mode (testing)',
						'Duration sliders use seconds instead of minutes for fast end-to-end testing. '
						+ 'Numbers keep their value and change unit when toggled — reset your durations after switching back',
						'secondsMode'),
					this.sliderDef('Focus duration', 'Length of a focus session, in minutes', 'focusMinutes', focusSpec.min, focusSpec.max, focusSpec.step),
					this.sliderDef('Short break duration', 'Length of a short break, in minutes', 'shortBreakMinutes', breakSpec.min, breakSpec.max, breakSpec.step),
					this.sliderDef('Long break duration', 'Length of a long break, in minutes', 'longBreakMinutes', breakSpec.min, breakSpec.max, breakSpec.step),
					this.sliderDef('Long break interval', 'Take a long break every N focus sessions', 'longBreakInterval', 2, 8, 1),
				],
			},
			{
				type: 'group',
				heading: 'Automation',
				items: [
					this.toggleDef('Auto-start breaks', 'Start the break countdown automatically when a focus session completes', 'autoStartBreak'),
					this.toggleDef('Auto-start next focus session', 'Start the next focus session automatically when a break ends (reuses the previous title and anchor)', 'autoStartFocus'),
				],
			},
			{
				type: 'group',
				heading: 'Logging',
				items: [
					this.toggleDef('Enable logging', 'Write completed and abandoned sessions to a Markdown log file', 'enableLogging'),
					this.textDef('Log folder', 'Vault folder for log files', 'recordFolder', 'Apple'),
					this.dropdownDef('Log file rotation', 'How often a new log file is started', 'rotation', {
						none: 'No rotation',
						daily: 'Daily',
						monthly: 'Monthly',
						yearly: 'Yearly',
					}),
					this.toggleDef('Ask what moved forward', 'After a focus session completes, offer an optional one-line progress note in the panel', 'askWrapUpNote'),
				],
			},
			{
				type: 'group',
				heading: 'Task linking',
				items: [
					this.toggleDef('Write child line under task', 'After a completed focus session anchored to a task, append a summary child line under it', 'writeTaskChildLine'),
					this.toggleDef('Auto-append block reference', 'Add a ^apple-xxxxxx block reference to the task line when anchoring, if it has none', 'autoBlockId'),
				],
			},
			{
				type: 'group',
				heading: 'Sound',
				items: [
					this.toggleDef('Enable sound', 'Play a sound when a session ends', 'enableSound'),
					{
						name: 'Alert sound',
						desc: 'Built-in synthesized sounds, or any audio file in your vault',
						render: (setting: Setting) => {
							setting.setName('Alert sound').setDesc('Built-in synthesized sounds, or any audio file in your vault')
							setting.addDropdown((dropdown) => {
								for (const choice of BUILTIN_SOUNDS) {
									dropdown.addOption(choice.id, choice.label)
								}
								const files = listAudioFiles(this.app.vault)
								const known = new Set([...BUILTIN_SOUNDS.map((c) => c.id), ...files.map((f) => f.path)])
								for (const file of files) {
									dropdown.addOption(file.path, file.basename)
								}
								// keep a dangling selection visible instead of silently resetting
								if (!known.has(this.s.sound)) {
									dropdown.addOption(this.s.sound, this.s.sound)
								}
								dropdown.setValue(this.s.sound).onChange(async (value) => {
									this.s.sound = value
									await this.save()
								})
							})
							setting.addButton((button) =>
								button.setButtonText('Preview').onClick(() => {
									void this.host.previewSound?.()
								})
							)
						},
					},
					this.sliderDef('Volume', 'Playback volume for the alert sound', 'volume', 0, 100, 1),
					this.sliderDef('Repeat', 'Play the alert sound this many times, with a short gap between plays', 'soundRepeat', REPEAT_MIN, REPEAT_MAX, 1),
					this.sliderDef('Repeat gap', 'Silence between repeat plays, in seconds', 'soundGapSec', GAP_MIN_SEC, GAP_MAX_SEC, 0.1),
					this.toggleDef('Also alert on break end', 'Play a sound when a break ends, too', 'notifyBreakEnd'),
					this.toggleDef('System notification', 'Show a desktop notification when a session ends (desktop only; disabled gracefully on mobile)', 'systemNotification'),
				],
			},
			{
				type: 'group',
				heading: 'Appearance & author',
				items: [
					this.toggleDef('Show status bar timer', 'Display a compact countdown in the status bar', 'showStatusBar'),
					this.toggleDef('Show attention badges', 'Cumulative focus time beside note titles and apple counts at task line ends', 'showAttentionBadges'),
					this.toggleDef('Show apple counts on task lines', 'Cumulative completed-session apples at the end of anchored task lines', 'showTaskApples'),
					this.dropdownDef('Task apple style', 'How the task apple count is drawn', 'taskAppleStyle', {
						multiplier: 'Multiplier (🍎×3)',
						repeat: 'Repeated apples (🍎🍎)',
					}),
					this.dropdownDef('Cycle display', "How the current cycle's progress is drawn", 'panelCycleStyle', {
						dots: 'Dots (default)',
						twig: 'Storybook twig',
					}),
					this.textDef('Author name', 'Optional. Written as the author field in log records (for shared-vault setups)', 'author', 'Your name'),
				],
			},
		]
	}

	display(): void {
		const { containerEl } = this
		containerEl.empty()

		// ---- Group 1: Timers ----
		new Setting(containerEl).setName('Timers').setHeading()

		new Setting(containerEl)
			.setName('Seconds mode (testing)')
			.setDesc(
				'Duration sliders use seconds instead of minutes for fast end-to-end testing. '
				+ 'Numbers keep their value and change unit when toggled — reset your durations after switching back'
			)
			.addToggle((toggle) =>
				toggle.setValue(this.s.secondsMode).onChange(async (value) => {
					this.s.secondsMode = value
					await this.save()
					this.display()
				})
			)

		const focusSpec = durationSliderSpec(this.s.secondsMode, 'focus')
		new Setting(containerEl)
			.setName('Focus duration')
			.setDesc('Length of a focus session, in minutes')
			.addSlider((slider) =>
				slider
					.setLimits(focusSpec.min, focusSpec.max, focusSpec.step)
					.setValue(minutesToSlider(this.s.secondsMode, this.s.focusMinutes))
					.onChange(async (value) => {
						this.s.focusMinutes = sliderToMinutes(this.s.secondsMode, value)
						await this.save()
					})
			)

		const breakSpec = durationSliderSpec(this.s.secondsMode, 'break')
		new Setting(containerEl)
			.setName('Short break duration')
			.setDesc('Length of a short break, in minutes')
			.addSlider((slider) =>
				slider
					.setLimits(breakSpec.min, breakSpec.max, breakSpec.step)
					.setValue(minutesToSlider(this.s.secondsMode, this.s.shortBreakMinutes))
					.onChange(async (value) => {
						this.s.shortBreakMinutes = sliderToMinutes(this.s.secondsMode, value)
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Long break duration')
			.setDesc('Length of a long break, in minutes')
			.addSlider((slider) =>
				slider
					.setLimits(breakSpec.min, breakSpec.max, breakSpec.step)
					.setValue(minutesToSlider(this.s.secondsMode, this.s.longBreakMinutes))
					.onChange(async (value) => {
						this.s.longBreakMinutes = sliderToMinutes(this.s.secondsMode, value)
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Long break interval')
			.setDesc('Take a long break every N focus sessions')
			.addSlider((slider) =>
				slider
					.setLimits(2, 8, 1)
					.setValue(this.s.longBreakInterval)
					.onChange(async (value) => {
						this.s.longBreakInterval = value
						await this.save()
					})
			)

		// ---- Group 2: Automation ----
		new Setting(containerEl).setName('Automation').setHeading()

		new Setting(containerEl)
			.setName('Auto-start breaks')
			.setDesc('Start the break countdown automatically when a focus session completes')
			.addToggle((toggle) =>
				toggle.setValue(this.s.autoStartBreak).onChange(async (value) => {
					this.s.autoStartBreak = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Auto-start next focus session')
			.setDesc('Start the next focus session automatically when a break ends (reuses the previous title and anchor)')
			.addToggle((toggle) =>
				toggle.setValue(this.s.autoStartFocus).onChange(async (value) => {
					this.s.autoStartFocus = value
					await this.save()
				})
			)

		// ---- Group 3: Logging ----
		new Setting(containerEl).setName('Logging').setHeading()

		new Setting(containerEl)
			.setName('Enable logging')
			.setDesc('Write completed and abandoned sessions to a Markdown log file')
			.addToggle((toggle) =>
				toggle.setValue(this.s.enableLogging).onChange(async (value) => {
					this.s.enableLogging = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Log folder')
			.setDesc('Vault folder for log files')
			.addText((text) =>
				text
					.setPlaceholder('Apple')
					.setValue(this.s.recordFolder)
					.onChange(async (value) => {
						this.s.recordFolder = value
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Log file rotation')
			.setDesc('How often a new log file is started')
			.addDropdown((dropdown) =>
				dropdown
					.addOptions({
						none: 'No rotation',
						daily: 'Daily',
						monthly: 'Monthly',
						yearly: 'Yearly',
					})
					.setValue(this.s.rotation)
					.onChange(async (value) => {
						this.s.rotation = value as Rotation
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Ask what moved forward')
			.setDesc('After a focus session completes, offer an optional one-line progress note in the panel')
			.addToggle((toggle) =>
				toggle.setValue(this.s.askWrapUpNote).onChange(async (value) => {
					this.s.askWrapUpNote = value
					await this.save()
				})
			)

		// ---- Group 4: Task linking ----
		new Setting(containerEl).setName('Task linking').setHeading()

		new Setting(containerEl)
			.setName('Write child line under task')
			.setDesc('After a completed focus session anchored to a task, append a summary child line under it')
			.addToggle((toggle) =>
				toggle.setValue(this.s.writeTaskChildLine).onChange(async (value) => {
					this.s.writeTaskChildLine = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Auto-append block reference')
			.setDesc('Add a ^apple-xxxxxx block reference to the task line when anchoring, if it has none')
			.addToggle((toggle) =>
				toggle.setValue(this.s.autoBlockId).onChange(async (value) => {
					this.s.autoBlockId = value
					await this.save()
				})
			)

		// ---- Group 5: Sound ----
		new Setting(containerEl).setName('Sound').setHeading()

		new Setting(containerEl)
			.setName('Enable sound')
			.setDesc('Play a sound when a session ends')
			.addToggle((toggle) =>
				toggle.setValue(this.s.enableSound).onChange(async (value) => {
					this.s.enableSound = value
					await this.save()
				})
			)

		const soundSetting = new Setting(containerEl)
			.setName('Alert sound')
			.setDesc('Built-in synthesized sounds, or any audio file in your vault')
		soundSetting.addDropdown((dropdown) => {
			for (const choice of BUILTIN_SOUNDS) {
				dropdown.addOption(choice.id, choice.label)
			}
			const files = listAudioFiles(this.app.vault)
			const known = new Set([...BUILTIN_SOUNDS.map((c) => c.id), ...files.map((f) => f.path)])
			for (const file of files) {
				dropdown.addOption(file.path, file.basename)
			}
			// keep a dangling selection visible instead of silently resetting
			if (!known.has(this.s.sound)) {
				dropdown.addOption(this.s.sound, this.s.sound)
			}
			dropdown.setValue(this.s.sound).onChange(async (value) => {
				this.s.sound = value
				await this.save()
			})
		})
		soundSetting.addButton((button) =>
			button.setButtonText('Preview').onClick(() => {
				// Wired to SoundPlayer.preview in Task 8.
				void this.host.previewSound?.()
			})
		)

		new Setting(containerEl)
			.setName('Volume')
			.setDesc('Playback volume for the alert sound')
			.addSlider((slider) =>
				slider
					.setLimits(0, 100, 1)
					.setValue(this.s.volume)
					.onChange(async (value) => {
						this.s.volume = value
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Repeat')
			.setDesc('Play the alert sound this many times, with a short gap between plays')
			.addSlider((slider) =>
				slider
					.setLimits(REPEAT_MIN, REPEAT_MAX, 1)
					.setValue(clampRepeat(this.s.soundRepeat))
					.onChange(async (value) => {
						this.s.soundRepeat = value
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Repeat gap')
			.setDesc('Silence between repeat plays, in seconds')
			.addSlider((slider) =>
				slider
					.setLimits(GAP_MIN_SEC, GAP_MAX_SEC, 0.1)
					.setValue(clampGap(this.s.soundGapSec))
					.onChange(async (value) => {
						this.s.soundGapSec = value
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Also alert on break end')
			.setDesc('Play a sound when a break ends, too')
			.addToggle((toggle) =>
				toggle.setValue(this.s.notifyBreakEnd).onChange(async (value) => {
					this.s.notifyBreakEnd = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('System notification')
			.setDesc('Show a desktop notification when a session ends (desktop only; disabled gracefully on mobile)')
			.addToggle((toggle) =>
				toggle.setValue(this.s.systemNotification).onChange(async (value) => {
					this.s.systemNotification = value
					if (value) requestSystemNotificationPermission()
					await this.save()
				})
			)

		// ---- Group 6: Appearance & author ----
		new Setting(containerEl).setName('Appearance & author').setHeading()

		new Setting(containerEl)
			.setName('Show status bar timer')
			.setDesc('Display a compact countdown in the status bar')
			.addToggle((toggle) =>
				toggle.setValue(this.s.showStatusBar).onChange(async (value) => {
					this.s.showStatusBar = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Show attention badges')
			.setDesc('Cumulative focus time beside note titles and apple counts at task line ends')
			.addToggle((toggle) =>
				toggle.setValue(this.s.showAttentionBadges).onChange(async (value) => {
					this.s.showAttentionBadges = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Show apple counts on task lines')
			.setDesc('Cumulative completed-session apples at the end of anchored task lines')
			.addToggle((toggle) =>
				toggle.setValue(this.s.showTaskApples).onChange(async (value) => {
					this.s.showTaskApples = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Task apple style')
			.setDesc('How the task apple count is drawn')
			.addDropdown((dropdown) =>
				dropdown
					.addOption('multiplier', 'Multiplier (🍎×3)')
					.addOption('repeat', 'Repeated apples (🍎🍎)')
					.setValue(this.s.taskAppleStyle)
					.onChange(async (value) => {
						this.s.taskAppleStyle = value as TaskAppleStyle
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Cycle display')
			.setDesc("How the current cycle's progress is drawn")
			.addDropdown((dropdown) =>
				dropdown
					.addOption('dots', 'Dots (default)')
					.addOption('twig', 'Storybook twig')
					.setValue(this.s.panelCycleStyle)
					.onChange(async (value) => {
						this.s.panelCycleStyle = value as PanelCycleStyle
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Author name')
			.setDesc('Optional. Written as the author field in log records (for shared-vault setups)')
			.addText((text) =>
				text.setPlaceholder('Your name').setValue(this.s.author).onChange(async (value) => {
					this.s.author = value
					await this.save()
				})
			)

		// ---- Group 7: Presence ----
		new Setting(containerEl).setName('Presence').setHeading()

		new Setting(containerEl)
			.setName('Enable presence')
			.setDesc(
				'Show live focus status between people who connect to the same self-hosted relay. '
				+ 'OFF = zero network requests — no packets, no timers'
			)
			.addToggle((toggle) =>
				toggle.setValue(this.s.enablePresence).onChange(async (value) => {
					this.s.enablePresence = value
					await this.save()
					this.display()
				})
			)

		new Setting(containerEl)
			.setName('Relay URL')
			.setDesc(
				'Your self-hosted relay, e.g. https://relay.example.ts.net or http://100.x.y.z:8787 — '
				+ 'run relay/apple-presence-relay.mjs on any always-on machine (see relay/README.md)'
			)
			.addText((text) =>
				text.setPlaceholder('https://relay.example.ts.net').setValue(this.s.relayUrl).onChange(async (value) => {
					this.s.relayUrl = value.trim()
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Room token')
			.setDesc('Shared room token — anyone holding it can read and write the room')
			.addText((text) => {
				text.setPlaceholder('Paste token').setValue(this.s.roomToken).onChange(async (value) => {
					this.s.roomToken = value.trim()
					await this.save()
				})
				// masked like a password (design §10)
				text.inputEl.type = 'password'
			})

		new Setting(containerEl)
			.setName('Display name')
			.setDesc('Shown to peers. Falls back to Author name, then "Anonymous". Importing a pairing string never changes this')
			.addText((text) =>
				text.setPlaceholder('Anonymous').setValue(this.s.presenceName).onChange(async (value) => {
					this.s.presenceName = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Let peers see my status')
			.setDesc('Turn off to watch without being seen — this device stops broadcasting entirely')
			.addToggle((toggle) =>
				toggle.setValue(this.s.broadcastMyPresence).onChange(async (value) => {
					this.s.broadcastMyPresence = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Show peers in my panel')
			.setDesc('Turn off to be seen without watching — hides the Peers section')
			.addToggle((toggle) =>
				toggle.setValue(this.s.watchPeers).onChange(async (value) => {
					this.s.watchPeers = value
					await this.save()
					this.display()
				})
			)

		new Setting(containerEl)
			.setName('Receive focus-together invites')
			.setDesc('Show invitations to start a focus session together with the room. Requires broadcasting and watching peers to be on. Turning this off only affects new invitations — a countdown you already joined runs on; use Leave to exit')
			.addToggle((toggle) =>
				toggle.setValue(this.s.receiveInvites).onChange(async (value) => {
					this.s.receiveInvites = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Poll interval')
			.setDesc('How often presence is exchanged with the relay')
			.addDropdown((dropdown) =>
				dropdown
					.addOptions({ '2': '2 seconds', '3': '3 seconds', '5': '5 seconds', '10': '10 seconds' })
					.setValue(String(this.s.pollIntervalSec))
					.onChange(async (value) => {
						this.s.pollIntervalSec = Number(value)
						await this.save()
					})
			)

		// Room members — person-level rows (design §9.6): known contacts ∪ discovered peers
		new Setting(containerEl).setName('Room members').setHeading()
		const members = this.host.getPresenceMembers?.() ?? []
		if (members.length === 0) {
			new Setting(containerEl).setDesc(
				'Peers appear here after they connect, or paste a pairing string to add one'
			)
		}
		for (const member of members) {
			const label = member.name !== '' ? member.name : `member ${member.personId.slice(-4)}`
			const row = new Setting(containerEl)
				.setName(label)
				.setDesc(`personId …${member.personId.slice(-4)}`)
			// visible labels between the toggles: three bare switches in a row
			// proved indistinguishable (user feedback 2026-12-09); tooltips stay
			// as the long-form explanation. Each label+toggle lives in an
			// inline-flex pair so the control can wrap whole pairs on narrow
			// settings panels: Obsidian's @container (max-width:400px) stacking
			// excludes .mod-toggle rows, so the control itself must wrap or the
			// three pairs + reset button overflow the row.
			row.controlEl.addClass('at-member-control')
			const addOptInPair = (text: string, tooltip: string, isOn: boolean, apply: (value: boolean) => void) => {
				const pair = row.controlEl.createSpan({ cls: 'at-toggle-pair' })
				pair.createSpan({ text, cls: 'at-toggle-label' })
				row.addToggle((toggle) => {
					toggle
						.setTooltip(tooltip)
						.setValue(isOn)
						.onChange(async (value) => {
							apply(value)
							await this.save()
						})
					pair.appendChild(toggle.toggleEl)
				})
			}
			addOptInPair(
				'share my title',
				'Share my title with them',
				this.s.shareTitleWith[member.personId] === true,
				(value) => {
					if (value) this.s.shareTitleWith[member.personId] = true
					else delete this.s.shareTitleWith[member.personId]
				},
			)
			addOptInPair(
				'share my records',
				'Share my settled focus/break records with them',
				this.s.shareRecordsWith[member.personId] === true,
				(value) => {
					if (value) this.s.shareRecordsWith[member.personId] = true
					else delete this.s.shareRecordsWith[member.personId]
				},
			)
			addOptInPair(
				'copy their records',
				'Copy their settled records into my log file',
				this.s.copyPeerLogFrom[member.personId] === true,
				(value) => {
					if (value) this.s.copyPeerLogFrom[member.personId] = true
					else delete this.s.copyPeerLogFrom[member.personId]
				},
			)
			// reset button: visible only when there is something to reset (a
			// contact registration or any opt-in). Discovered peers with no state
			// stay button-free — there is nothing to clear. Resetting a peer who
			// is live in the room leaves their row, fully unchecked (2026-12-10)
			const hasState =
				this.s.knownContacts[member.personId] !== undefined
				|| this.s.shareTitleWith[member.personId] === true
				|| this.s.shareRecordsWith[member.personId] === true
				|| this.s.copyPeerLogFrom[member.personId] === true
			if (hasState) {
				row.addButton((button) =>
					button
						.setIcon('x')
						.setTooltip('Reset this person: drop the contact registration and turn every sharing choice off')
						.onClick(() => {
							new ConfirmModal(
								this.app,
								`Reset ${label}? The contact registration and every sharing choice with them are cleared. If they are currently in the room, their row stays with all choices off.`,
								{ yes: 'Reset', no: 'Cancel' },
								() => {
									forgetContact(this.s, member.personId)
									void this.save().then(() => this.display())
								}
							).open()
						})
				)
			}
		}

		const pairingRow = new Setting(containerEl)
		pairingRow.addButton((button) =>
			button.setButtonText('Copy pairing string').onClick(() => {
				void (async () => {
					const copied = await this.host.copyPairingString?.()
					if (copied === null) new Notice('Presence: set relay URL and room token first')
					else if (copied !== undefined) new Notice('Pairing string copied — send it to your peer privately')
				})()
			})
		)
		pairingRow.addButton((button) =>
			button.setButtonText('Paste pairing string').onClick(() => {
				void (async () => {
					await this.host.pastePairingString?.()
					this.display()
				})()
			})
		)
		pairingRow.addButton((button) =>
			button.setButtonText('Test connection').onClick(() => {
				void (async () => {
					const result = await this.host.testPresenceConnection?.()
					if (result === 'ok') new Notice('Presence: relay reachable')
					else if (result === 'unreachable') new Notice('Presence: relay unreachable — check URL and token')
					else new Notice('Presence: set relay URL and room token first')
				})()
			})
		)

		// ---- Reset ----
		new Setting(containerEl)
			.setName('Restore default settings')
			.setDesc(
				'Reset timers, automation, logging, task linking, sound, appearance and presence switches to their defaults. '
				+ 'Author name, display name, relay URL, room token, contacts and sharing choices are kept'
			)
			.addButton((button) => {
				button
					.setButtonText('Restore defaults')
					.onClick(() => {
						new ConfirmModal(
							this.app,
							'Restore all behavior settings to their defaults? Identity and pairing data (names, relay URL, room token, contacts, sharing choices) are not affected. Presence is turned off but its configuration is kept.',
							{ yes: 'Restore defaults', no: 'Cancel' },
							() => {
								// in-place assign keeps the plugin.settings object identity
								Object.assign(this.s, resetToDefaults(this.s))
								void this.save().then(() => {
									this.display()
									new Notice('Settings restored to defaults — identity and pairing kept')
								})
							}
						).open()
					})
				// setDestructive needs Obsidian 1.13.0 (minAppVersion is 1.7.2, and
				// raising it belongs to the declarative-settings task). Guard it so
				// older builds keep an unstyled button — the ConfirmModal still guards
				// the reset — instead of the deprecated setWarning.
				if (requireApiVersion('1.13.0')) button.setDestructive()
			})
	}
}
