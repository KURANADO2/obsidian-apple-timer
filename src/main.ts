import { Editor, Notice, Plugin } from 'obsidian'
import { anchorFromActiveFile, anchorFromTask, getTaskContextAtCursor } from './anchor/editor'
import { ensureBlockId, newBlockId } from './anchor/taskLine'
import { AppleTimerSettingTab, DEFAULT_SETTINGS, Settings, SettingsHost } from './settings'
import { SoundPlayer } from './sound/sound'
import { TimerEngine } from './timer/engine'
import { pickTaskAnchorViaModal } from './ui/taskPicker'
import { StatusBarDisplay } from './ui/statusBar'
import { activateTimerView, TimerView, VIEW_TYPE } from './ui/timerView'
import type { TimerConfig } from './types'

/** pure mapping — engine config derives from user settings */
export function settingsToTimerConfig(s: Settings): TimerConfig {
	return {
		focusMinutes: s.focusMinutes,
		shortBreakMinutes: s.shortBreakMinutes,
		longBreakMinutes: s.longBreakMinutes,
		longBreakInterval: s.longBreakInterval,
		autoStartBreak: s.autoStartBreak,
		autoStartFocus: s.autoStartFocus,
		author: s.author,
	}
}

export default class AppleTimerPlugin extends Plugin implements SettingsHost {
	settings: Settings = DEFAULT_SETTINGS
	engine!: TimerEngine
	sound!: SoundPlayer
	statusBar!: StatusBarDisplay
	/** in-memory today counters — event increments + startup baseline land in Task 11 */
	todayStats = { count: 0, minutes: 0 }

	async onload(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData())?.settings ?? {})
		this.engine = new TimerEngine(settingsToTimerConfig(this.settings))
		this.sound = new SoundPlayer(this.app)

		this.registerView(VIEW_TYPE, (leaf) =>
			new TimerView(leaf, {
				engine: this.engine,
				sound: this.sound,
				getSettings: () => this.settings,
				getTodayStats: () => this.todayStats,
				pickTaskAnchor: () => pickTaskAnchorViaModal(this.app, this.settings),
				getActiveFileAnchor: () => anchorFromActiveFile(this.app),
			})
		)

		this.addRibbonIcon('timer', 'Apple Timer', () => {
			void activateTimerView(this.app)
		})

		this.statusBar = new StatusBarDisplay(this.addStatusBarItem(), this.engine, () => {
			void activateTimerView(this.app)
		})
		this.statusBar.setVisible(this.settings.showStatusBar)

		// one heartbeat drives the state machine and the status bar; the panel
		// subscribes to engine events and keeps its own per-second render
		this.registerInterval(
			window.setInterval(() => {
				this.engine.tick()
				this.statusBar.update()
			}, 1000)
		)

		this.addSettingTab(new AppleTimerSettingTab(this.app, this))

		this.registerEvent(
			this.app.workspace.on('editor-menu', (menu, editor) => {
				const ctx = getTaskContextAtCursor(editor)
				// fake task lines inside code fences get no menu entry (Review Focus 2)
				if (!ctx || ctx.inCodeFence) return
				menu.addItem((item) => {
					item
						.setTitle('🍎 Start a pomodoro for this task')
						.onClick(() => {
							this.startTaskPomodoro(editor)
						})
				})
			})
		)

		this.addCommand({
			id: 'apple-timer-start-task',
			name: 'Start a pomodoro for the current task',
			editorCallback: (editor) => {
				this.startTaskPomodoro(editor)
			},
		})

		this.addCommand({
			id: 'apple-timer-open-panel',
			name: 'Open timer panel',
			callback: () => {
				void activateTimerView(this.app).then(() => {
					const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0]
					const view = leaf?.view
					if (view instanceof TimerView) view.focusTitle()
				})
			},
		})

		this.addCommand({
			id: 'apple-timer-toggle',
			name: 'Start or pause',
			callback: () => {
				const snap = this.engine.getSnapshot()
				if (snap.phase === 'idle') {
					this.sound.unlock()
					this.engine.startFocus({ anchor: anchorFromActiveFile(this.app) })
				} else if (snap.running) {
					this.engine.pause()
				} else {
					this.sound.unlock()
					this.engine.start()
				}
			},
		})

		this.addCommand({
			id: 'apple-timer-abandon',
			name: 'Abandon current session',
			callback: () => {
				this.engine.abandon()
			},
		})

		this.addCommand({
			id: 'apple-timer-skip-break',
			name: 'Skip break',
			callback: () => {
				this.engine.skipBreak()
			},
		})
	}

	getSettings(): Settings {
		return this.settings
	}

	async saveSettings(): Promise<void> {
		const data = (await this.loadData()) ?? {}
		data.settings = this.settings
		await this.saveData(data)
		// duration/automation changes apply to subsequent phases immediately
		this.engine?.setConfig(settingsToTimerConfig(this.settings))
		this.statusBar?.setVisible(this.settings.showStatusBar)
	}

	/** settings-page Preview button */
	async previewSound(): Promise<void> {
		await this.sound.preview(this.settings)
	}

	/** shared logic of context-menu click and apple-timer-start-task command */
	private startTaskPomodoro(editor: Editor): void {
		const ctx = getTaskContextAtCursor(editor)
		const file = this.app.workspace.getActiveFile()
		if (!ctx || !file || ctx.inCodeFence) {
			new Notice('Apple Timer: put the cursor on a task line first')
			return
		}
		// release the AudioContext inside the user gesture
		this.sound.unlock()

		let blockId = ctx.parsed.blockId
		if (blockId === null && this.settings.autoBlockId) {
			const ensured = ensureBlockId(editor.getLine(ctx.lineNo), () => newBlockId())
			blockId = ensured.blockId
			if (ensured.changed) {
				editor.setLine(ctx.lineNo, ensured.line)
			}
		}

		this.engine.startFocus({ anchor: anchorFromTask(file.path, ctx.parsed, blockId) })
		void activateTimerView(this.app)
	}
}
