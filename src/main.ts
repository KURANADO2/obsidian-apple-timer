import { Editor, Notice, Plugin } from 'obsidian'
import { anchorFromActiveFile, anchorFromTask, getTaskContextAtCursor } from './anchor/editor'
import { ensureBlockId, newBlockId } from './anchor/taskLine'
import { dayKey } from './format/time'
import { parseRecordLines } from './records/format'
import { todayStats as computeTodayStats } from './records/stats'
import { obsidianVaultIO, RecordStore } from './records/store'
import { AppleTimerSettingTab, DEFAULT_SETTINGS, Settings, SettingsHost } from './settings'
import { notifySystem, SoundPlayer } from './sound/sound'
import { TimerEngine } from './timer/engine'
import { ExpiredSessionModal } from './ui/restartModal'
import { StatusBarDisplay } from './ui/statusBar'
import { pickTaskAnchorViaModal } from './ui/taskPicker'
import { activateTimerView, TimerView, VIEW_TYPE } from './ui/timerView'
import type {
	RestartResolution,
	SessionRecord,
	TimerConfig,
	TimerEvent,
	TimerEventType,
	TimerSnapshot,
} from './types'

function errMsg(e: unknown): string {
	return e instanceof Error ? e.message : String(e)
}

/** data.json shape — settings and timer snapshot coexist in one object */
interface PluginData {
	settings?: Partial<Settings>
	snapshot?: TimerSnapshot | null
}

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

/** pure: which events deserve a desktop notification under these settings */
export function shouldNotifySystem(type: TimerEventType, s: Settings): boolean {
	switch (type) {
		case 'focus-completed':
			return s.systemNotification
		case 'break-completed':
			return s.systemNotification && s.notifyBreakEnd
		default:
			return false
	}
}

export interface RestartDeps {
	write(record: SessionRecord): Promise<void>
	showModal(record: SessionRecord): Promise<'done' | 'abandoned'>
}

/**
 * Pure orchestration of the restart ruling (spec §8.1.7, Review Focus 1):
 * only an expired focus prompts the user; whatever they rule gets written.
 */
export async function handleRestart(resolution: RestartResolution, deps: RestartDeps): Promise<void> {
	if (resolution.action !== 'prompt-expired-focus') return
	const status = await deps.showModal(resolution.record)
	await deps.write({ ...resolution.record, status })
}

export default class AppleTimerPlugin extends Plugin implements SettingsHost {
	settings: Settings = DEFAULT_SETTINGS
	engine!: TimerEngine
	sound!: SoundPlayer
	statusBar!: StatusBarDisplay
	store!: RecordStore

	/** in-memory today counters, seeded from the log file at startup and on day change */
	todayStats = { count: 0, minutes: 0 }
	private statsDay = ''

	private lastSnapshotSaveMs = 0
	private lastSnapshotJson = ''
	private snapshotTrailingTimer: number | null = null

	async onload(): Promise<void> {
		const data = ((await this.loadData()) ?? {}) as PluginData
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings ?? {})

		this.sound = new SoundPlayer(this.app)
		this.store = new RecordStore(obsidianVaultIO(this.app.vault), () => this.settings)

		// restart resolution: restore (or rule on) a snapshot that outlived the app
		const restored = TimerEngine.restore(
			data.snapshot ?? null,
			settingsToTimerConfig(this.settings),
			Date.now()
		)
		this.engine = restored.engine
		this.engine.on((event) => {
			void this.handleEngineEvent(event)
		})

		this.registerView(VIEW_TYPE, (leaf) =>
			new TimerView(leaf, {
				engine: this.engine,
				sound: this.sound,
				getSettings: () => this.settings,
				getTodayStats: () => this.getTodayStats(),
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

		// one heartbeat drives the state machine, status bar and snapshot
		// persistence; the panel subscribes to engine events on its own
		this.registerInterval(
			window.setInterval(() => {
				this.engine.tick()
				this.statusBar.update()
				void this.saveSnapshot()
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

		// GUI-dependent startup steps wait for the workspace to be ready
		this.app.workspace.onLayoutReady(() => {
			void this.finishStartup(restored.resolution)
		})
	}

	onunload(): void {
		if (this.snapshotTrailingTimer !== null) {
			window.clearTimeout(this.snapshotTrailingTimer)
			this.snapshotTrailingTimer = null
		}
	}

	getSettings(): Settings {
		return this.settings
	}

	async saveSettings(): Promise<void> {
		const data = ((await this.loadData()) ?? {}) as PluginData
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

	// ---- startup restore ----

	private async finishStartup(resolution: RestartResolution): Promise<void> {
		await this.loadTodayBaseline()
		await handleRestart(resolution, {
			write: async (record) => {
				try {
					await this.store.write(record)
				} catch (e) {
					new Notice(`Apple Timer: failed to save record — ${errMsg(e)}`)
				}
			},
			showModal: (record) =>
				new Promise<'done' | 'abandoned'>((resolve) => {
					new ExpiredSessionModal(this.app, record, resolve).open()
				}),
		})
		// persist the post-ruling state (e.g. silent-idle clears the snapshot)
		await this.saveSnapshot(true)
		this.refreshUI()
	}

	private async loadTodayBaseline(): Promise<void> {
		const now = Date.now()
		this.statsDay = dayKey(now)
		try {
			const content = await this.store.readToday(now)
			this.todayStats = computeTodayStats(parseRecordLines(content), now)
		} catch (e) {
			// a broken/unreachable log must not break startup — the panel shows zeros
			console.warn('Apple Timer: could not load today stats baseline', e)
			this.todayStats = { count: 0, minutes: 0 }
		}
	}

	/** sync read for the panel; a day change zeroes the counters and reloads the baseline */
	getTodayStats(): { count: number; minutes: number } {
		const key = dayKey(Date.now())
		if (key !== this.statsDay) {
			this.statsDay = key
			this.todayStats = { count: 0, minutes: 0 }
			void this.loadTodayBaseline()
		}
		return this.todayStats
	}

	// ---- engine event wiring ----

	private async handleEngineEvent(event: TimerEvent): Promise<void> {
		const s = this.settings
		switch (event.type) {
			case 'focus-completed':
			case 'focus-abandoned': {
				const record = event.record
				if (record) {
					try {
						await this.store.write(record)
					} catch (e) {
						// IO failures surface to the user, never swallowed (Review Focus 3)
						new Notice(`Apple Timer: failed to save record — ${errMsg(e)}`)
					}
					if (event.type === 'focus-completed') {
						this.todayStats.count += 1
						this.todayStats.minutes += record.durationMinutes
					}
				}
				if (event.type === 'focus-completed') {
					await this.sound.playSettingSound(s)
					if (shouldNotifySystem(event.type, s)) {
						notifySystem('Apple Timer', 'Focus session completed')
					}
				}
				break
			}
			case 'break-completed':
			case 'break-skipped': {
				// playSettingSound honors the enableSound master switch itself
				if (s.notifyBreakEnd) {
					await this.sound.playSettingSound(s)
				}
				if (shouldNotifySystem(event.type, s)) {
					notifySystem('Apple Timer', 'Break finished')
				}
				break
			}
			default:
				break
		}
		// every event refreshes the UI and persists the snapshot
		this.refreshUI()
		await this.saveSnapshot()
	}

	private refreshUI(): void {
		this.statusBar?.update()
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof TimerView) leaf.view.requestRender()
		}
	}

	// ---- snapshot persistence (data.json = { settings, snapshot }) ----

	private async saveSnapshot(force = false): Promise<void> {
		const snap = this.engine.getSnapshot()
		// idle keeps no residue (plan Task 11, behavior 1)
		const toStore: TimerSnapshot | null = snap.phase === 'idle' ? null : snap
		const json = JSON.stringify(toStore)
		// unchanged state → no write (courtesy to the iCloud-synced vault)
		if (!force && json === this.lastSnapshotJson) return
		const now = Date.now()
		if (!force && now - this.lastSnapshotSaveMs < 2000) {
			// throttle to ≥2s but never lose the latest state: schedule a trailing write
			if (this.snapshotTrailingTimer === null) {
				this.snapshotTrailingTimer = window.setTimeout(() => {
					this.snapshotTrailingTimer = null
					void this.saveSnapshot(true)
				}, 2000)
			}
			return
		}
		this.lastSnapshotSaveMs = now
		this.lastSnapshotJson = json
		try {
			const data = ((await this.loadData()) ?? {}) as PluginData
			data.snapshot = toStore
			await this.saveData(data)
		} catch (e) {
			console.warn('Apple Timer: snapshot save failed', e)
		}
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
