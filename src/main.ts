import { Plugin } from 'obsidian'
import { AppleTimerSettingTab, DEFAULT_SETTINGS, Settings, SettingsHost } from './settings'

export default class AppleTimerPlugin extends Plugin implements SettingsHost {
	settings: Settings = DEFAULT_SETTINGS

	async onload(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData())?.settings ?? {})

		this.addRibbonIcon('timer', 'Apple Timer', () => {
			// placeholder — panel activation lands in Task 9
		})

		this.addSettingTab(new AppleTimerSettingTab(this.app, this))
	}

	getSettings(): Settings {
		return this.settings
	}

	async saveSettings(): Promise<void> {
		const data = (await this.loadData()) ?? {}
		data.settings = this.settings
		await this.saveData(data)
	}
}
