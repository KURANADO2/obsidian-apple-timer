import { App, Plugin, PluginSettingTab, Setting } from 'obsidian'
import {
	AUDIO_EXTENSIONS,
	BUILTIN_SOUNDS,
	listAudioFiles,
	requestSystemNotificationPermission,
} from './sound/sound'

export { AUDIO_EXTENSIONS, listAudioFiles }

export interface DurationSliderSpec {
	min: number
	max: number
	step: number
}

/** slider range for a duration control, in the active unit (minutes or seconds) */
export function durationSliderSpec(secondsMode: boolean, which: 'focus' | 'break'): DurationSliderSpec {
	if (secondsMode) {
		return which === 'focus' ? { min: 5, max: 600, step: 5 } : { min: 1, max: 300, step: 1 }
	}
	return which === 'focus' ? { min: 1, max: 60, step: 1 } : { min: 1, max: 30, step: 1 }
}

/** slider value (in the active unit) → stored minutes (fractional in seconds mode) */
export function sliderToMinutes(secondsMode: boolean, value: number): number {
	return secondsMode ? value / 60 : value
}

/** stored minutes → slider value in the active unit */
export function minutesToSlider(secondsMode: boolean, minutes: number): number {
	return secondsMode ? Math.round(minutes * 60) : Math.round(minutes)
}

export type Rotation = 'none' | 'daily' | 'monthly' | 'yearly'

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
	// Sound
	enableSound: boolean
	sound: string
	volume: number
	notifyBreakEnd: boolean
	systemNotification: boolean
	// Appearance / multi-user reserve
	showStatusBar: boolean
	author: string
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
	enableSound: true,
	sound: 'chime',
	volume: 70,
	notifyBreakEnd: true,
	systemNotification: false,
	showStatusBar: true,
	author: '',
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
					.setDynamicTooltip()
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
					.setDynamicTooltip()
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
					.setDynamicTooltip()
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
					.setDynamicTooltip()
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
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.s.volume = value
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
			.setName('Author name')
			.setDesc('Optional. Written as the author field in log records (for shared-vault setups)')
			.addText((text) =>
				text.setPlaceholder('Your name').setValue(this.s.author).onChange(async (value) => {
					this.s.author = value
					await this.save()
				})
			)
	}
}
