import { App, Plugin, PluginSettingTab, Setting, TFile, Vault } from 'obsidian'

export type Rotation = 'none' | 'daily' | 'monthly' | 'yearly'

export interface Settings {
	// Timers
	focusMinutes: number
	shortBreakMinutes: number
	longBreakMinutes: number
	longBreakInterval: number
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
	autoStartBreak: false,
	autoStartFocus: false,
	enableLogging: true,
	recordFolder: 'Pomodoro',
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

// Temporary home until Task 8 (sound.ts owns it, this file re-exports).
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'm4a', 'webm']

// Temporary builtin list until Task 8 provides BUILTIN_SOUNDS from sound.ts.
const BUILTIN_SOUND_CHOICES: { id: string; label: string }[] = [
	{ id: 'chime', label: 'Chime' },
	{ id: 'bell', label: 'Bell' },
	{ id: 'marimba', label: 'Marimba' },
	{ id: 'digital', label: 'Digital' },
	{ id: 'soft', label: 'Soft' },
]

export function listAudioFiles(vault: Vault): TFile[] {
	return vault.getFiles().filter((f) => AUDIO_EXTENSIONS.includes(f.extension.toLowerCase()))
}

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
		containerEl.createEl('h3', { text: 'Timers' })

		new Setting(containerEl)
			.setName('Focus duration')
			.setDesc('Length of a focus session, in minutes')
			.addSlider((slider) =>
				slider
					.setLimits(5, 60, 5)
					.setValue(this.s.focusMinutes)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.s.focusMinutes = value
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Short break duration')
			.setDesc('Length of a short break, in minutes')
			.addSlider((slider) =>
				slider
					.setLimits(1, 30, 1)
					.setValue(this.s.shortBreakMinutes)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.s.shortBreakMinutes = value
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Long break duration')
			.setDesc('Length of a long break, in minutes')
			.addSlider((slider) =>
				slider
					.setLimits(1, 30, 1)
					.setValue(this.s.longBreakMinutes)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.s.longBreakMinutes = value
						await this.save()
					})
			)

		new Setting(containerEl)
			.setName('Long break interval')
			.setDesc('Take a long break every N pomodoros')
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
		containerEl.createEl('h3', { text: 'Automation' })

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
			.setName('Auto-start next pomodoro')
			.setDesc('Start the next focus session automatically when a break ends (reuses the previous title and anchor)')
			.addToggle((toggle) =>
				toggle.setValue(this.s.autoStartFocus).onChange(async (value) => {
					this.s.autoStartFocus = value
					await this.save()
				})
			)

		// ---- Group 3: Logging ----
		containerEl.createEl('h3', { text: 'Logging' })

		new Setting(containerEl)
			.setName('Enable logging')
			.setDesc('Write completed and abandoned pomodoros to a markdown log file')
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
					.setPlaceholder('Pomodoro')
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
		containerEl.createEl('h3', { text: 'Task linking' })

		new Setting(containerEl)
			.setName('Write child line under task')
			.setDesc('After a completed pomodoro anchored to a task, append a summary child line under it')
			.addToggle((toggle) =>
				toggle.setValue(this.s.writeTaskChildLine).onChange(async (value) => {
					this.s.writeTaskChildLine = value
					await this.save()
				})
			)

		new Setting(containerEl)
			.setName('Auto-append block reference')
			.setDesc('Add a ^pomo-xxxxxx block reference to the task line when anchoring, if it has none')
			.addToggle((toggle) =>
				toggle.setValue(this.s.autoBlockId).onChange(async (value) => {
					this.s.autoBlockId = value
					await this.save()
				})
			)

		// ---- Group 5: Sound ----
		containerEl.createEl('h3', { text: 'Sound' })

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
			for (const choice of BUILTIN_SOUND_CHOICES) {
				dropdown.addOption(choice.id, choice.label)
			}
			const files = listAudioFiles(this.app.vault)
			const known = new Set([...BUILTIN_SOUND_CHOICES.map((c) => c.id), ...files.map((f) => f.path)])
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
					// Task 8 adds Notification.requestPermission() here (with typeof guard).
					await this.save()
				})
			)

		// ---- Group 6: Appearance & author ----
		containerEl.createEl('h3', { text: 'Appearance & author' })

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
