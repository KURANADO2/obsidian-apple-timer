import { App, Editor, Modal, Notice, Platform, Plugin, requestUrl, TFile } from 'obsidian'
import { anchorFromActiveFile, anchorFromTask, getTaskContextAtCursor } from './anchor/editor'
import { ensureBlockId, newBlockId, parseTaskEstimate, setTaskEstimate } from './anchor/taskLine'
import { broadcastName, shouldBroadcast } from './broadcast'
import { dayKey } from './format/time'
import { PresenceClient, httpResultFromError, type HttpResult, type PresenceHttp, type SeatCredentials } from './presence/client'
import { mergeByPerson, upsertSlots, visibleDiscovered, type PresencePanelState, type SlotEntry } from './presence/peerStore'
import type { InviteRowModel } from './presence/invite'
import { SyncFocusController } from './presence/syncController'
import {
	DEVICE_SUFFIX_KEY,
	PAIRING_PREFIX,
	REQUEST_TIMEOUT_MS,
	SETUP_PREFIX,
	WINDOW_MS,
	ensureDeviceSuffix,
	forgetContact,
	mergeMemberRoster,
	pairingImportDecision,
	parsePairingStringV2,
	parseRoomStateV2,
	parseSetupString,
	recordToWire,
	slotAgeMs,
	type ConnectionState,
	type DeviceKind,
	type KeyValueStore,
	type ProbeVerdict,
} from './presence/protocol'
import { generateRoomKey } from './presence/crypto'
import { checkInviteSeat, clearRoomSettings, makeSeatInvite, probeRelay, remoteKick, revokeAllSeats, seatHeaders, type InviteVerdict } from './presence/roomActions'
import { executePlan, planCopies, pruneCopiedKeys } from './presence/peerCopy'
import { parseRecordLines } from './records/format'
import { RecordIndex, type IndexedRecord } from './records/index'
import { buildRecentReasons } from './records/interruptions'
import { TaskFactIndex } from './records/taskFacts'
import { todayStats as computeTodayStats } from './records/stats'
import { obsidianVaultIO, RecordStore } from './records/store'
import { initialStatsNote, insertStatsBlock, normalizeStatsOrder, parentFolderPath, removeStatsBlock, reorderStatsBlocks, statsNotePath, STATS_NOTE_HEADING, type StatsViewName } from './records/statsNote'
import { STATS_TOGGLE_VIEWS } from './settings/controlValues'
import { AppleTimerSettingTab, DEFAULT_SETTINGS, Settings, SettingsHost } from './settings'
import { notifySystem, SoundPlayer, type SoundPhase } from './sound/sound'
import { TimerEngine } from './timer/engine'
import { clampDurationMs } from './timer/duration'
import { ExpiredSessionModal } from './ui/restartModal'
import { ConfirmModal, confirmAsync } from './ui/confirmModal'
import { EstimateModal } from './ui/estimateModal'
import { InviteModal } from './ui/inviteModal'
import { StatusBarDisplay } from './ui/statusBar'
import { StatsBlockRegistry } from './ui/statsBlock'
import { BadgeRegistry } from './ui/badgeRegistry'
import { badgeEditorExtension } from './ui/badgeEditor'
import { pickTaskAnchorVaultWide } from './ui/taskPicker'
import { activateTimerView, TimerView, VIEW_TYPE } from './ui/timerView'
import { msToNextSecondBoundary, shouldOfferWrapUp } from './ui/viewHelpers'
import { parseStartParams } from './uri'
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
	/** person-level presence identity (design §9.2) — generated once, syncs with the vault */
	presenceId?: string
	/** dedup keys of peer records already copied into my log (design §5.4.3) */
	copiedRecordKeys?: string[]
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
	/** true when the record's (startMs, endMs) span is already in the log —
	 * the C1-residual dedup: a crash between the backfill write and the
	 * snapshot clear re-prompts on the next start; the second ruling must
	 * not append a duplicate record */
	alreadyRecorded?(record: SessionRecord): Promise<boolean>
}

/** pure dedup predicate: same start AND end instant = same session, whatever
 * status the earlier ruling wrote (done vs abandoned must not double-log) */
export function alreadyHasRecord(rows: SessionRecord[], record: SessionRecord): boolean {
	return rows.some((r) => r.startMs === record.startMs && r.endMs === record.endMs)
}

/**
 * Pure orchestration of the restart ruling (spec §8.1.7, Review Focus 1):
 * only an expired focus prompts the user; whatever they rule gets written.
 */
export async function handleRestart(resolution: RestartResolution, deps: RestartDeps): Promise<void> {
	if (resolution.action !== 'prompt-expired-focus') return
	const status = await deps.showModal(resolution.record)
	if (deps.alreadyRecorded && await deps.alreadyRecorded(resolution.record)) return
	await deps.write({ ...resolution.record, status })
}

/**
 * The snapshot worth persisting, or null to clear data.json. Idle keeps no
 * residue (plan Task 11, behavior 1) — EXCEPT a one-shot focus override, which
 * must survive restart so the next focus keeps the edited length (spec §5.3).
 * Extracted pure so the guard is testable (the readState closure was untestable).
 */
export function persistableSnapshot(s: TimerSnapshot): TimerSnapshot | null {
	return s.phase === 'idle' && s.pendingFocusMs == null ? null : s
}

/**
 * Snapshot persistence with three guards (review C1 + iCloud courtesy):
 * - rulingPending: while an expired focus awaits the user's ruling, the stale
 *   snapshot MUST stay in data.json — the idle engine's periodic save would
 *   otherwise null it and an app exit before the ruling would silently drop
 *   the record (Review Focus 1).
 * - memoization: identical JSON is never rewritten (a running focus snapshot
 *   is constant, so the per-second call costs zero writes).
 * - throttle ≥2s with a trailing forced write, so the latest state is never lost.
 */
export class SnapshotPersistence {
	rulingPending = false
	private lastJson = ''
	private lastSaveMs = 0
	private trailingTimer: number | null = null

	constructor(
		private readState: () => TimerSnapshot | null,
		private commit: (snapshot: TimerSnapshot | null) => Promise<void>,
		private throttleMs = 2000
	) {}

	async save(force = false, nowMs: number = Date.now()): Promise<void> {
		if (this.rulingPending) return
		const toStore = this.readState()
		const json = JSON.stringify(toStore)
		if (!force && json === this.lastJson) return
		if (!force && nowMs - this.lastSaveMs < this.throttleMs) {
			this.scheduleTrailing()
			return
		}
		this.lastSaveMs = nowMs
		this.lastJson = json
		await this.commit(toStore)
	}

	private scheduleTrailing(): void {
		if (this.trailingTimer !== null) return
		this.trailingTimer = window.setTimeout(() => {
			this.trailingTimer = null
			void this.save(true)
		}, this.throttleMs)
	}

	dispose(): void {
		if (this.trailingTimer !== null) {
			window.clearTimeout(this.trailingTimer)
			this.trailingTimer = null
		}
	}

	/** M3: best-effort final flush on plugin unload. dispose() cancels a pending
	 * trailing write, which would drop a pause/resume that landed inside the
	 * throttle window (records are safe — they write separately). Bypasses
	 * throttle + memoization to commit the latest state, but respects
	 * rulingPending (C1): the stale snapshot must survive an unfinished ruling.
	 * Synchronous trigger of an async commit — onunload cannot await it. */
	flushOnUnload(): void {
		if (this.rulingPending) return
		if (this.trailingTimer !== null) {
			window.clearTimeout(this.trailingTimer)
			this.trailingTimer = null
		}
		void this.commit(this.readState())
	}
}

export default class AppleTimerPlugin extends Plugin implements SettingsHost {
	settings: Settings = DEFAULT_SETTINGS
	engine!: TimerEngine
	sound!: SoundPlayer
	statusBar!: StatusBarDisplay
	store!: RecordStore
	/** whole-folder record index behind the apple-stats blocks (design §7.2) */
	private recordIndex!: RecordIndex
	private taskFacts!: TaskFactIndex
	private statsBlocks!: StatsBlockRegistry
	/** attention badges: titles + task line ends (design 2026-12-13) */
	private badges!: BadgeRegistry
	/** last dayKey seen by the heartbeat — a midnight rollover re-renders mounted stats blocks */
	private heatmapDay = ''
	/** pending aligned heartbeat (setTimeout chain, not a fixed-phase interval) */
	private heartbeatTimerId: number | null = null

	/** in-memory today counters, seeded from the log file at startup and on day change */
	todayStats = { count: 0, minutes: 0 }
	/** bumped on every successful focus-completed increment; lets an in-flight
	 * baseline reload detect that a completion landed after its file snapshot (M2) */
	private todayStatsGen = 0
	private statsDay = ''

	/** the just-completed focus awaiting an optional wrap-up note (design 2026-12-17 §7.1);
	 * lives only in memory — never persisted, cleared on the next focus-started */
	private pendingWrapUp: SessionRecord | null = null
	/** in-flight submit guard: the write is async, a second submit must not race it */
	private wrapUpSubmitting = false

	/**
	 * authoritative in-memory copy of data.json, loaded once at startup —
	 * every save path mutates this object and writes it whole, so concurrent
	 * settings/snapshot saves can never roll each other back (review I2)
	 */
	private data: PluginData = {}
	private snapshots!: SnapshotPersistence

	// ---- presence state (design §9.4 wiring row; all gated by enablePresence) ----
	private presence: PresenceClient | null = null
	private presenceSlots: SlotEntry[] = []
	private presenceConnection: ConnectionState = 'retrying'
	/** personId → latest display name, accumulated from room responses (settings roster source) */
	private presenceDiscovered = new Map<string, string>()
	/** cached owner roster (admin/seats) for the settings member list — unbound seats + bans */
	private roomSeats: { seats: Array<{ seatId: string; personId: string | null; revoked: boolean }>; bans: string[] } = { seats: [], bans: [] }
	/** settings tab instance, so config-clearing flows (leave/kicked) can refresh it immediately */
	private settingTab: AppleTimerSettingTab | null = null
	private personId = ''
	private deviceSuffix = ''
	private deviceKind: DeviceKind = 'desktop'
	/** dedup keys for peer-copied records, persisted in data.json (design §5.4.3) */
	private copiedKeys: string[] = []

	// ---- sync-focus orchestration (P3 extraction; memory-only, restart = leave) ----
	// constructed at declaration time with lazy deps closures so the plugin-shell
	// tests (panelWiring/taskCommand/todayCounter) that never call onload still work
	private sync = new SyncFocusController({
		clock: {
			now: () => Date.now(),
			setTimer: (fn, ms) => window.setTimeout(fn, ms),
			clearTimer: (id) => window.clearTimeout(id),
		},
		engine: {
			getSnapshot: () => this.engine.getSnapshot(),
			abandon: () => this.engine.abandon(),
			skipBreak: (autoStart) => this.engine.skipBreak(autoStart),
			editPendingDuration: (ms) => this.engine.editPendingDuration(ms),
			startFocus: (opts) => this.engine.startFocus(opts),
		},
		unlockSound: () => this.sound.unlock(),
		getSettings: () => this.settings,
		getIdentity: () => ({ personId: this.personId, deviceSuffix: this.deviceSuffix }),
		getSlots: () => this.presenceSlots,
		notifyPresence: () => this.presence?.notifyEngineEvent(),
		refreshUI: () => this.refreshUI(),
	})

	async onload(): Promise<void> {
		this.data = ((await this.loadData()) ?? {}) as PluginData
		this.settings = Object.assign({}, DEFAULT_SETTINGS, this.data.settings ?? {})
		// Object.assign shares record references with DEFAULT_SETTINGS — re-copy so
		// roster/opt-in writes never pollute the defaults (tests/presenceSettings.test.ts)
		this.settings.shareTitleWith = { ...this.settings.shareTitleWith }
		this.settings.knownContacts = { ...this.settings.knownContacts }
		this.settings.shareRecordsWith = { ...this.settings.shareRecordsWith }
		this.settings.copyPeerLogFrom = { ...this.settings.copyPeerLogFrom }
		// statsOrder: fresh array (never share the default's reference) + sanitize
		// unknown/missing views from a stale or hand-edited data.json
		this.settings.statsOrder = normalizeStatsOrder(this.settings.statsOrder)

		// two-level presence identity (design §9.2): the person lives in data.json
		// (syncs with the vault to the same person's other devices), the device
		// suffix lives in localStorage (outside the vault, never synced).
		// personId itself is generated lazily on first enable (spec §10) — see
		// ensurePersonId(); a vault that already has one reuses it forever.
		this.personId = typeof this.data.presenceId === 'string' ? this.data.presenceId : ''
		this.copiedKeys = Array.isArray(this.data.copiedRecordKeys)
			? this.data.copiedRecordKeys.filter((k): k is string => typeof k === 'string')
			: []
		this.deviceSuffix = ensureDeviceSuffix(localStorageStore(), DEVICE_SUFFIX_KEY, () => randomHex(8))
		this.deviceKind = Platform.isIosApp ? 'ios' : Platform.isAndroidApp ? 'android' : 'desktop'

		this.sound = new SoundPlayer(this.app)
		this.store = new RecordStore(obsidianVaultIO(this.app.vault), () => this.settings)

		// apple-stats code blocks (design §9): one shared index feeds every
		// mounted block; the registry debounces re-renders on dirty
		this.recordIndex = new RecordIndex(obsidianVaultIO(this.app.vault), () => this.settings)
		// calibration reads task lines from the files records anchor to (§7)
		this.taskFacts = new TaskFactIndex(obsidianVaultIO(this.app.vault))
		this.statsBlocks = new StatsBlockRegistry({
			app: this.app,
			index: this.recordIndex,
			taskFacts: this.taskFacts,
			getSettings: () => this.settings,
		})
		this.heatmapDay = dayKey(Date.now())
		this.registerMarkdownCodeBlockProcessor('apple-stats', (source, el, ctx) => {
			ctx.addChild(this.statsBlocks.mount(source, el))
		})

		// attention badges (design 2026-12-13 §6.5): one registry, three render
		// paths; dirty sources mirror apple-stats minus the midnight heartbeat
		this.badges = new BadgeRegistry({
			app: this.app,
			index: this.recordIndex,
			getSettings: () => this.settings,
		})
		this.registerEditorExtension(badgeEditorExtension(this.badges, () => this.settings))
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.badges.scheduleTitlePass()))
		this.registerEvent(this.app.workspace.on('file-open', () => this.badges.scheduleTitlePass()))
		this.registerEvent(this.app.workspace.on('layout-change', () => this.badges.scheduleTitlePass()))
		this.registerEvent(this.app.workspace.on('window-open', () => this.badges.scheduleTitlePass()))
		this.registerPanelWorkspaceEntries()
		// initial flush here too: onLayoutReady does not re-fire on plugin
		// reload/update, which would leave badges empty until the first dirty
		this.badges.markDirty()

		// restart resolution: restore (or rule on) a snapshot that outlived the app
		const restored = TimerEngine.restore(
			this.data.snapshot ?? null,
			settingsToTimerConfig(this.settings),
			Date.now()
		)
		this.engine = restored.engine
		this.engine.on((event) => {
			void this.handleEngineEvent(event)
		})
		// presence is a pure subscriber (design §8.8): engine stays untouched;
		// with the master switch off `presence` is null and this is a no-op
		this.engine.on(() => {
			this.presence?.notifyEngineEvent()
		})
		// sync-focus: the synced session ending (done or abandoned) clears the
		// marker so the row falls back and peers stop counting me as synced
		this.engine.on((event) => this.sync.onEngineEvent(event))
		// public broadcast (start-anywhere spec §5.2): a pure subscriber like
		// presence — synchronous side channel, never blocks the async record
		// funnel; tick is excluded so subscribers don't run every second
		this.engine.on((event) => {
			if (shouldBroadcast(event.type)) {
				this.app.workspace.trigger(broadcastName(event.type), event)
			}
		})

		this.snapshots = new SnapshotPersistence(
			() => persistableSnapshot(this.engine.getSnapshot()),
			async (snapshot) => {
				this.data.snapshot = snapshot
				try {
					await this.saveData(this.data)
				} catch (e) {
					console.warn('Apple Timer: snapshot save failed', e)
				}
			}
		)
		// until an expired-focus ruling is made, the stale snapshot must survive (review C1)
		this.snapshots.rulingPending = restored.resolution.action === 'prompt-expired-focus'

		this.registerView(VIEW_TYPE, (leaf) =>
			new TimerView(leaf, {
				engine: this.engine,
				sound: this.sound,
				getSettings: () => this.settings,
				getTodayStats: () => this.getTodayStats(),
				pickTaskAnchor: () => pickTaskAnchorVaultWide(this.app, this.settings),
				getActiveFileAnchor: () => anchorFromActiveFile(this.app),
				getPresence: () => this.getPresencePanelState(),
				getSyncInvite: () => this.getSyncInvite(),
				syncInviteAction: (action) => this.syncInviteAction(action),
				openInviteModal: () => this.openInviteModal(),
				getWrapUpPending: () => this.pendingWrapUp !== null,
				submitWrapUp: (text) => { void this.submitWrapUp(text) },
				dismissWrapUp: () => this.dismissWrapUp(),
				getRecentReasons: async () => buildRecentReasons(await this.recordIndex.getAllRecords(), 5),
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
		// persistence; the panel subscribes to engine events on its own.
		// Aligned to the countdown's whole-second boundaries (same fix as the
		// panel clock) so the status bar digit flips on the boundary, and the
		// phase completes right at endsAtMs instead of up to a second late
		this.scheduleHeartbeat()
		this.register(() => {
			if (this.heartbeatTimerId !== null) {
				window.clearTimeout(this.heartbeatTimerId)
				this.heartbeatTimerId = null
			}
		})

		// presence client exists ONLY while the master switch is on (design §8.6:
		// off = zero packets, zero timers — there is nothing to stop, it was never built)
		this.startPresence()

		this.settingTab = new AppleTimerSettingTab(this.app, this)
		this.addSettingTab(this.settingTab)

		this.registerEvent(
			this.app.workspace.on('editor-menu', (menu, editor) => {
				const ctx = getTaskContextAtCursor(editor)
				// fake task lines inside code fences get no menu entry (Review Focus 2)
				if (!ctx || ctx.inCodeFence) return
				menu.addItem((item) => {
					item
						.setTitle('🍎 Start a focus session for this task')
						.onClick(() => {
							this.startTaskSession(editor)
						})
				})
				// estimate entries (est-vs-actual design §5): presets for the
				// common counts, custom modal for anything else / clearing
				for (const n of [1, 3, 5]) {
					menu.addItem((item) =>
						item.setTitle(`🍎 Estimate ${n}`).onClick(() => this.writeEstimate(editor, n))
					)
				}
				menu.addItem((item) =>
					item.setTitle('🍎 Estimate custom…').onClick(() => {
						new EstimateModal(this.app, parseTaskEstimate(ctx.parsed.text), (n) => this.writeEstimate(editor, n)).open()
					})
				)
			})
		)

		// apple-stats refresh: external changes inside the log folder (sync,
		// manual edits, deletions) dirty the mounted blocks; the plugin's own
		// writes dirty them explicitly at the write site
		const inRecordFolder = (path: string): boolean => {
			const folder = this.settings.recordFolder.replace(/\/+$/, '').trim()
			// M7/⑤: an unconfigured (empty/whitespace) folder matches no log path —
			// external edits never dirty the stats blocks (consistent with the index
			// short-circuit in RecordIndex.load)
			if (folder === '') return false
			return path.startsWith(`${folder}/`) && path.endsWith('.md')
		}
		this.registerEvent(
			this.app.vault.on('create', (file) => {
				if (inRecordFolder(file.path)) {
					this.statsBlocks.markDirty()
					this.badges.markDirty()
				}
			})
		)
		this.registerEvent(
			this.app.vault.on('modify', (file) => {
				if (inRecordFolder(file.path)) {
					this.statsBlocks.markDirty()
					this.badges.markDirty()
				} else if (file.path.endsWith('.md')) {
					// task-file edits (checkbox toggles, estimate changes) drive
					// the calibration view and reading badges (design §7.4)
					this.statsBlocks.markDirty()
					this.badges.markDirty()
				}
			})
		)
		this.registerEvent(
			this.app.vault.on('delete', (file) => {
				if (inRecordFolder(file.path)) {
					this.statsBlocks.markDirty()
					this.badges.markDirty()
				}
			})
		)
		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				if (inRecordFolder(file.path) || inRecordFolder(oldPath)) {
					this.statsBlocks.markDirty()
					this.badges.markDirty()
				}
			})
		)

		this.addCommand({
			id: 'start-task',
			name: 'Start a focus session for the current task',
			editorCallback: (editor) => {
				this.startTaskSession(editor)
			},
		})

		this.addCommand({
			id: 'open-panel',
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
			id: 'toggle',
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
			id: 'abandon',
			name: 'Abandon current session',
			callback: () => {
				this.engine.abandon()
			},
		})

		this.addCommand({
			id: 'skip-break',
			name: 'Skip break',
			callback: () => {
				this.engine.skipBreak()
			},
		})

		// keyboard-only path to the vault-wide picker (user feedback 2026-12-17)
		this.addCommand({
			id: 'pick-task',
			name: 'Pick a task for the next session',
			callback: () => {
				void activateTimerView(this.app).then(() => {
					const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0]
					const view = leaf?.view
					if (view instanceof TimerView) void view.pickTask()
				})
			},
		})

		// sync-focus room invite (design 2026-12-18 §6.3); gated inside openInviteModal
		this.addCommand({
			id: 'invite-room-focus',
			name: 'Invite room to focus together',
			callback: () => this.openInviteModal(),
		})

		// system-wide start entry (start-anywhere spec §5.1): shortcuts, Alfred,
		// calendar automations — start-only, never interrupts a running phase
		this.registerObsidianProtocolHandler('apple-timer', (params) => this.handleUriStart(params))

		// GUI-dependent startup steps wait for the workspace to be ready
		this.app.workspace.onLayoutReady(() => {
			this.badges.markDirty()
			void this.finishStartup(restored.resolution)
			void this.ensureStatsNoteOnFirstLoad()
		})
	}

	/**
	 * Defaults-on materialization (2026-12-21): with the five chart toggles on
	 * by default, a fresh install would otherwise show ON switches with no
	 * note. Create the note ONCE when it is absent and any toggle is on —
	 * never opens it, never touches an existing note (no reconciliation: a
	 * note or block the user deleted stays deleted).
	 */
	private async ensureStatsNoteOnFirstLoad(): Promise<void> {
		const enabled: StatsViewName[] = []
		for (const [key, view] of Object.entries(STATS_TOGGLE_VIEWS)) {
			if (view && this.settings[key as keyof Settings] === true) enabled.push(view)
		}
		if (enabled.length === 0) return
		const path = statsNotePath(this.settings.statsNoteFolder)
		try {
			if (this.app.vault.getAbstractFileByPath(path) !== null) return
			const folder = parentFolderPath(path)
			if (folder !== '' && this.app.vault.getAbstractFileByPath(folder) === null) {
				await this.app.vault.createFolder(folder)
			}
			await this.app.vault.create(path, initialStatsNote(enabled, this.settings.statsOrder))
		} catch (e) {
			// creation race (another window/device got there first): top up
			// idempotently instead of surfacing a scary first-launch Notice
			const file = this.app.vault.getAbstractFileByPath(path)
			if (file instanceof TFile) {
				for (const view of enabled) {
					await this.app.vault.process(file, (text) => insertStatsBlock(text, view, this.settings.statsOrder)).catch(() => {})
				}
				return
			}
			new Notice(`Apple Timer: couldn't create the stats note — ${e instanceof Error ? e.message : String(e)}`)
		}
	}

	onunload(): void {
		this.stopPresence()
		this.sync.dispose()
		this.snapshots?.flushOnUnload()
		this.snapshots?.dispose()
		this.statsBlocks?.dispose()
		this.badges?.dispose()
		this.sound.stop()
	}

	getSettings(): Settings {
		return this.settings
	}

	async saveSettings(): Promise<void> {
		this.data.settings = this.settings
		await this.saveData(this.data)
		// recordFolder / rotation / author / focusMinutes may all have changed —
		// the index cache and every mounted block follow (design §7.3)
		this.recordIndex?.invalidateAll()
		this.statsBlocks?.markDirty()
		this.badges?.markDirty()
		// duration/automation changes apply to subsequent phases immediately
		this.engine?.setConfig(settingsToTimerConfig(this.settings))
		this.statusBar?.setVisible(this.settings.showStatusBar)
		// presence hot restart (design §9.4): stop → start picks up every settings
		// change; startPresence() no-ops while the master switch is off
		this.stopPresence()
		this.startPresence()
		// sync-focus: commitments survive settings saves, but a disabled feature
		// releases everything — no orphan timers, no ghost broadcasts (§6.13)
		this.sync.onSettingsSaved()
		// structure entry ① (panel design §8 R2): setConfig/setTitle emit no engine
		// event, so the panel's structure regions (watchPeers section, cycle style,
		// durations, waiting planned total) must be notified here — the retired
		// per-second full render used to pick these up within a second
		this.refreshUI()
	}

	/** settings-page Preview button */
	async previewSound(phase: SoundPhase = 'focus'): Promise<void> {
		await this.sound.preview(this.settings, phase)
	}

	/**
	 * Stats note toggles (design 2026-12-21): add/remove the view's block in
	 * the dedicated stats note. Surgical — vault.process keeps concurrent
	 * editor input safe; the note is never deleted, and a missing note on
	 * toggle-off is a silent no-op. First creation opens the note.
	 */
	async syncStatsNote(view: StatsViewName, enabled: boolean): Promise<void> {
		try {
			const path = statsNotePath(this.settings.statsNoteFolder)
			const existing = this.app.vault.getAbstractFileByPath(path)
			if (!enabled) {
				if (existing instanceof TFile) {
					await this.app.vault.process(existing, (text) => removeStatsBlock(text, view))
				}
				return
			}
			if (existing instanceof TFile) {
				await this.app.vault.process(existing, (text) => insertStatsBlock(text, view, this.settings.statsOrder))
				return
			}
			// first creation: ensure folder → create note (H1 + this block) → open
			const folder = parentFolderPath(path)
			if (folder !== '' && this.app.vault.getAbstractFileByPath(folder) === null) {
				await this.app.vault.createFolder(folder)
			}
			const file = await this.app.vault.create(path, insertStatsBlock(STATS_NOTE_HEADING + '\n', view, this.settings.statsOrder))
			await this.app.workspace.getLeaf(false).openFile(file)
		} catch (e) {
			new Notice(`Apple Timer: couldn't update the stats note — ${e instanceof Error ? e.message : String(e)}`)
		}
	}

	/**
	 * Stats ordering (design 2026-12-21): slot-swap the managed blocks into the
	 * settings order. Missing note = silent no-op; failure surfaces a Notice
	 * while the order itself stays saved (save happens before this call).
	 */
	async reorderStatsNote(order: StatsViewName[]): Promise<void> {
		try {
			const path = statsNotePath(this.settings.statsNoteFolder)
			const file = this.app.vault.getAbstractFileByPath(path)
			if (file instanceof TFile) {
				await this.app.vault.process(file, (text) => reorderStatsBlocks(text, order))
			}
		} catch (e) {
			new Notice(`Apple Timer: couldn't reorder the stats note — ${e instanceof Error ? e.message : String(e)}`)
		}
	}

	// ---- presence wiring (design §9.4) ----

	private startPresence(): void {
		if (!this.settings.enablePresence) return
		this.ensurePersonId()
		this.presence = new PresenceClient({
			http: obsidianPresenceHttp(),
			clock: {
				now: () => Date.now(),
				setTimer: (fn, ms) => window.setTimeout(fn, ms),
				clearTimer: (id) => window.clearTimeout(id),
			},
			getSnapshot: () => this.engine.getSnapshot(),
			getToday: () => this.getTodayStats(),
			getConfig: () => ({
				relayUrl: this.settings.relayUrl,
				roomToken: this.settings.roomToken,
				// encrypted-only (room-ux spec): the key is required, never a plaintext fallback
				roomKey: this.settings.roomKey,
				seatId: this.settings.seatId,
				seatSecret: this.settings.seatSecret,
				seatTicket: this.settings.seatTicket,
				name: this.effectivePresenceName(),
				broadcastMyPresence: this.settings.broadcastMyPresence,
				watchPeers: this.settings.watchPeers,
				pollIntervalMs: this.settings.pollIntervalSec * 1000,
				shareTitleWith: this.settings.shareTitleWith,
				shareRecordsWith: this.settings.shareRecordsWith,
			}),
			// sync-focus outbound: host invite + guest joined + the shared synced
			// marker (initiator and joiner alike, design §6.6). The invite must be
			// WRAPPED, not spread — InviteWire's own fields are not OutboundSync's
			getSync: () => this.sync.outbound(),
			personId: this.personId,
			deviceSuffix: this.deviceSuffix,
			device: this.deviceKind,
			onRoom: (room) => {
				this.presenceSlots = upsertSlots(this.presenceSlots, room, Date.now())
				// sync-focus orchestration (offset sample, guest advance, release
				// detection, banner timer) lives in the controller; main keeps the
				// presence ledger and UI notification (relative order preserved)
				this.sync.onRoom(room.relayNow)
				for (const member of room.members) {
					if (member.personId === this.personId) continue
					this.presenceDiscovered.set(member.personId, member.presence.name)
				}
				void this.copyPeerRecords(Date.now())
				this.refreshUI()
			},
			onConnection: (state) => {
				this.presenceConnection = state
				this.refreshUI()
			},
			onKeyMismatch: () => {
				new Notice('Apple Timer: room key does not match — ask the owner for a new invite string')
			},
			onRemoved: () => {
				// kicked (revoked/banned): clean slate — clear config + forget the room's
				// contacts so the settings show Create/Join and an empty member list
				this.clearRoomMembership(true)
				new Notice('Apple Timer: you have been removed from this room')
			},
			onInvalidSeat: () => {
				// credential invalid/expired: disconnect (Create/Join) but keep contacts —
				// not a ban, a fresh invite restores access
				this.clearRoomMembership(false)
				new Notice('Apple Timer: seat credential invalid — ask the room owner for a new invite')
			},
			onLegacyRelay: () => {
				new Notice('Apple Timer: relay version too old — re-run install.sh on the server, then rebuild the room')
			},
		})
		this.presence.start()
		// owner roster cache for the settings member list (admin/seats); sparse — only
		// on presence (re)start, never on the polling path
		if (this.isOwner()) void this.refreshRoomSeats()
	}

	private stopPresence(): void {
		this.presence?.stop()
		this.presence = null
	}

	/**
	 * design §5.4: copy settled records observed in the room into my log file.
	 * Gates live in planCopies (opt-in, slot age, dedup); this glue adds the
	 * logging gate, the write, and dedup-key persistence.
	 */
	private async copyPeerRecords(now: number): Promise<void> {
		if (!this.settings.enableLogging) return
		const candidates = this.presenceSlots
			.filter((slot) => slot.personId !== this.personId && (slot.recs?.length ?? 0) > 0)
			.map((slot) => ({
				personId: slot.personId,
				name: slot.name,
				ageMs: slotAgeMs(slot.seenAt, slot.relayNow, slot.localArrivalMs, now),
				recs: slot.recs ?? [],
			}))
		if (candidates.length === 0) return
		const plan = planCopies({
			candidates,
			copyPeerLogFrom: this.settings.copyPeerLogFrom,
			loggingEnabled: true,
			windowMs: WINDOW_MS,
			copiedKeys: this.copiedKeys,
		})
		if (plan.records.length === 0) return
		// keys are claimed synchronously inside executePlan (review fix: no
		// duplicate rows from overlapping polls, failed writes release their key)
		await executePlan(
			plan,
			{ get: () => this.copiedKeys, set: (v) => void (this.copiedKeys = v) },
			{
				write: (record) => this.store.write(record),
				onWriteFail: (_record, e) => {
					new Notice(`Apple Timer: failed to save peer record — ${errMsg(e)}`)
				},
			}
		)
		this.copiedKeys = pruneCopiedKeys(this.copiedKeys, now)
		this.data.copiedRecordKeys = this.copiedKeys
		try {
			await this.saveData(this.data)
		} catch (e) {
			console.warn('Apple Timer: could not persist copied-record keys', e)
		}
	}

	/** display name resolution chain (design §10): presenceName → author → Anonymous */
	private effectivePresenceName(): string {
		return this.settings.presenceName.trim() || this.settings.author.trim() || 'Anonymous'
	}

	/** spec §10: personId is generated on first enable, then permanent and vault-synced */
	private ensurePersonId(): void {
		if (this.personId !== '') return
		this.personId = newRandomId()
		this.data.presenceId = this.personId
		this.saveData(this.data).catch((e) => {
			console.warn('Apple Timer: could not persist presence identity', e)
		})
	}

	/** null = the section is not rendered at all (zero UI trace, design §9.5.1) */
	private getPresencePanelState(): PresencePanelState | null {
		if (!this.settings.enablePresence || !this.settings.watchPeers) return null
		return {
			connection: this.presenceConnection,
			persons: mergeByPerson(this.presenceSlots, Date.now(), {
				myPersonId: this.personId,
				pollIntervalMs: this.settings.pollIntervalSec * 1000,
			}),
		}
	}

	// ---- sync-focus glue (design 2026-12-18 §6.10/§8) ----

	private getSyncInvite(): InviteRowModel | null {
		return this.sync.rowModel()
	}

	private syncInviteAction(action: 'join' | 'leave' | 'ignore' | 'cancel'): void {
		this.sync.action(action)
	}

	private openInviteModal(): void {
		const refusal = this.sync.hostRefusal()
		if (refusal === 'feature-off') {
			new Notice('Apple Timer: enable presence, broadcasting and watching peers to focus together')
			return
		}
		// symmetric refusal: a joined commitment OR a running synced session
		// (host or joiner) owns the start timer and the row — refuse with a way out
		if (refusal === 'busy') {
			new Notice('Apple Timer: finish or leave the current focus-together session before inviting the room')
			return
		}
		new InviteModal(this.app, (leadMs) => this.sync.hostInvite(leadMs)).open()
	}

	// ---- SettingsHost presence actions (settings.ts renders, main.ts acts) ----

	getPresenceMembers(): Array<{ personId: string; name: string }> {
		// ghost gate (2026-12-16): stale discovered-only identities (e.g. a
		// presenceId regenerated by a data.json reset, relay slot kept 24h)
		// must not show as undeletable rows; anyone with pairing state stays
		const statefulPersonIds = new Set<string>([
			...Object.keys(this.settings.knownContacts),
			...Object.keys(this.settings.shareTitleWith),
			...Object.keys(this.settings.shareRecordsWith),
			...Object.keys(this.settings.copyPeerLogFrom),
		])
		const discovered = visibleDiscovered(
			[...this.presenceDiscovered.entries()].map(([personId, name]) => ({ personId, name })),
			this.presenceSlots,
			Date.now(),
			{
				pollIntervalMs: this.settings.pollIntervalSec * 1000,
				statefulPersonIds,
			}
		)
		return mergeMemberRoster(this.settings.knownContacts, discovered, this.personId)
	}

	// ---- room-ux host actions (design 2026-12-24 §6.5/§6.6/§6.7) ----

	isOwner(): boolean {
		return this.settings.ownerToken !== ''
	}

	getRoomSeats(): { seats: Array<{ seatId: string; personId: string | null; revoked: boolean }>; bans: string[] } {
		return this.roomSeats
	}

	/** pull the owner roster (admin/seats) into the cache the settings member list reads */
	async refreshRoomSeats(): Promise<void> {
		if (!this.isOwner() || this.settings.relayUrl.trim() === '') {
			this.roomSeats = { seats: [], bans: [] }
			return
		}
		const base = this.settings.relayUrl.replace(/\/+$/, '')
		const res = await obsidianPresenceHttp().get(`${base}/apple-presence/v2/admin/seats`, this.settings.ownerToken)
		if (res.status === 200) {
			try {
				const j = JSON.parse(res.body) as { seats?: Array<{ seatId: string; personId: string | null; revoked: boolean }>; bans?: string[] }
				this.roomSeats = { seats: j.seats ?? [], bans: j.bans ?? [] }
			} catch {
				/* leave the previous cache on a malformed response */
			}
		}
	}

	private adminPost(action: string, body: Record<string, unknown>): Promise<HttpResult> {
		const base = this.settings.relayUrl.replace(/\/+$/, '')
		return obsidianPresenceHttp().post(`${base}/apple-presence/v2/admin/${action}`, this.settings.ownerToken, JSON.stringify(body))
	}

	async copyInviteString(): Promise<string | null> {
		if (!this.isOwner() || this.settings.relayUrl.trim() === '' || this.settings.roomToken.trim() === '' || this.settings.roomKey.trim() === '') return null
		this.ensurePersonId()
		const { invite } = await makeSeatInvite(
			this.settings.ownerToken, this.settings.roomKey,
			{ url: this.settings.relayUrl, token: this.settings.roomToken, personId: this.personId, name: this.effectivePresenceName() },
			Date.now(),
		)
		try {
			await navigator.clipboard.writeText(invite)
		} catch {
			new TextDisplayModal(this.app, 'Your invite string', invite).open()
		}
		return invite
	}

	async createRoomFlow(): Promise<void> {
		const setup = await promptSetupModal(this.app)
		if (setup === null) return
		const verdict = await probeRelay(obsidianPresenceHttp(), setup.url, setup.token, setup.ownerToken)
		if (verdict !== 'ready') {
			new Notice(`Apple Timer: ${probeGuidance(verdict)}`)
			return
		}
		this.ensurePersonId()
		const key = generateRoomKey()
		const { seat } = await makeSeatInvite(
			setup.ownerToken, key,
			{ url: setup.url, token: setup.token, personId: this.personId, name: this.effectivePresenceName() },
			Date.now(),
		)
		Object.assign(this.settings, {
			relayUrl: setup.url, roomToken: setup.token, ownerToken: setup.ownerToken, roomKey: key,
			seatId: seat.seatId, seatSecret: seat.seatSecret, seatTicket: seat.ticket,
		})
		await this.saveSettings()
		await this.refreshRoomSeats()
		new Notice('Apple Timer: room created — copy an invite string to add each member')
	}

	async joinRoomFlow(): Promise<void> {
		// always an explicit input box — the user pastes the invite string themselves
		// (no silent clipboard read), so joining is a deliberate, visible action
		const text = await promptTextModal(this.app, 'Paste invite string')
		if (text === null) return
		const trimmed = text.trim()
		if (trimmed.startsWith(SETUP_PREFIX)) {
			new Notice('Apple Timer: this is a setup string — use "Create a room", not "Join a room"')
			return
		}
		if (trimmed.startsWith(PAIRING_PREFIX)) {
			new Notice('Apple Timer: this invite is from an old version — ask the room owner for a new invite')
			return
		}
		const payload = parsePairingStringV2(trimmed)
		if (payload === null) {
			new Notice('Apple Timer: invalid invite — ask the room owner for a new invite string')
			return
		}
		if (payload.personId === this.personId) {
			new Notice('Apple Timer: this is your own invite string — send it to your peer instead')
			return
		}
		// validate the seat BEFORE applying config or registering the contact, so a revoked
		// invite gets one accurate "no longer valid" notice — not "imported" then "removed"
		const verdict = await checkInviteSeat(
			obsidianPresenceHttp(), payload.url, payload.token,
			{ seatId: payload.seatId, seatSecret: payload.seatSecret, ticket: payload.ticket },
		)
		if (verdict !== 'ok') {
			new Notice(`Apple Timer: ${inviteVerdictGuidance(verdict)}`)
			return
		}
		const decision = pairingImportDecision(
			{ relayUrl: this.settings.relayUrl, roomToken: this.settings.roomToken, roomKey: this.settings.roomKey, seatId: this.settings.seatId },
			{ url: payload.url, token: payload.token, key: payload.key, seatId: payload.seatId },
		)
		const apply = async (replaceRelay: boolean): Promise<void> => {
			if (replaceRelay) {
				// atomic room swap; joining as a member clears any owner credential
				Object.assign(this.settings, {
					relayUrl: payload.url, roomToken: payload.token, roomKey: payload.key,
					seatId: payload.seatId, seatSecret: payload.seatSecret, seatTicket: payload.ticket, ownerToken: '',
				})
			}
			this.settings.knownContacts[payload.personId] = payload.name
			await this.saveSettings()
			const label = payload.name !== '' ? payload.name : `member ${payload.personId.slice(-4)}`
			new Notice(`Apple Timer: invite imported — ${label} added to your contacts`)
		}
		if (decision.differs) {
			new ConfirmModal(
				this.app,
				"Replace your current room with this invite's room? Your relay URL, room key and seat credential are swapped atomically.",
				{ yes: 'Replace', no: 'Keep mine' },
				() => { void apply(true) },
				() => { void apply(false) },
			).open()
		} else {
			await apply(true)
		}
	}

	async rebuildRoomFlow(): Promise<void> {
		let url = this.settings.relayUrl
		let token = this.settings.roomToken
		let owner = this.settings.ownerToken
		// ownerToken empty (e.g. a migrated plaintext room) → a new setup string is mandatory,
		// otherwise no owner seat can be signed and every member would 403 (spec §6.7)
		if (owner === '') {
			const setup = await promptSetupModal(this.app)
			if (setup === null) return
			url = setup.url; token = setup.token; owner = setup.ownerToken
		}
		const verdict = await probeRelay(obsidianPresenceHttp(), url, token, owner)
		if (verdict !== 'ready') {
			new Notice(`Apple Timer: ${probeGuidance(verdict)}`)
			return
		}
		const ok = await confirmAsync(
			this.app,
			'Rebuild the room from scratch? A new room key is generated and ALL old seats are revoked — every old invite stops working and each member must be re-invited. The ban list is kept. Use this for a suspected key leak, token rotation, or moving hosts.',
			{ yes: 'Rebuild', no: 'Cancel' },
		)
		if (!ok) return
		const http = obsidianPresenceHttp()
		// abort if revocation cannot be completed — the confirmation promises ALL
		// old seats revoked; proceeding after a partial failure would overclaim
		const revoked = await revokeAllSeats(http, url, owner)
		if (!revoked) {
			new Notice('Apple Timer: rebuild aborted — could not revoke all old seats (check connection / owner token); try again')
			return
		}
		this.ensurePersonId()
		const key = generateRoomKey()
		const { seat } = await makeSeatInvite(owner, key, { url, token, personId: this.personId, name: this.effectivePresenceName() }, Date.now())
		Object.assign(this.settings, {
			relayUrl: url, roomToken: token, ownerToken: owner, roomKey: key,
			seatId: seat.seatId, seatSecret: seat.seatSecret, seatTicket: seat.ticket,
		})
		await this.saveSettings()
		await this.refreshRoomSeats()
		await this.copyInviteString()
		new Notice('Apple Timer: room rebuilt — send the new invite string to every member')
	}

	/**
	 * Clear the room view + config when we are out of the room (leave / kicked /
	 * credential error). forgetContacts also drops the room's contacts and opt-ins
	 * (user decision 2026-12-24). Clears the panel slots and discovered names so the
	 * Peers section and settings roster empty immediately, then hot-restarts presence.
	 */
	private clearRoomMembership(forgetContacts: boolean): void {
		clearRoomSettings(this.settings, forgetContacts)
		this.presenceSlots = []
		this.presenceDiscovered.clear()
		this.roomSeats = { seats: [], bans: [] }
		void this.saveSettings()
		// refresh the settings tab now (config is already cleared synchronously) so a
		// kicked member who re-joined with a dead invite sees Create/Join immediately,
		// not a stale Room card until they reopen settings
		this.settingTab?.update()
	}

	async leaveRoom(): Promise<void> {
		// await the decision so the settings tab's `.then(() => update())` refreshes
		// AFTER the config is cleared, not when the modal merely opens
		const ok = await confirmAsync(
			this.app,
			'Leave this room? Your relay URL, room key, owner token and seat credential are cleared, along with this room\'s contacts and sharing choices.',
			{ yes: 'Leave', no: 'Cancel' },
		)
		if (!ok) return
		this.clearRoomMembership(true)
		new Notice('Apple Timer: left the room')
	}

	async kickMember(personId: string): Promise<void> {
		const ok = await remoteKick(obsidianPresenceHttp(), this.settings.relayUrl, this.settings.ownerToken, personId)
		if (!ok) {
			// do NOT mutate local state on a failed kick — the person would still have access
			new Notice('Apple Timer: kick failed — check the connection and that you are the room owner')
			return
		}
		forgetContact(this.settings, personId)
		this.presenceDiscovered.delete(personId)
		this.presenceSlots = this.presenceSlots.filter((s) => s.personId !== personId)
		await this.refreshRoomSeats()
		await this.saveSettings()
	}

	async revokeSeat(seatId: string): Promise<void> {
		await this.adminPost('revoke', { seatId })
		await this.refreshRoomSeats()
	}

	async unbanPerson(personId: string): Promise<void> {
		await this.adminPost('unban', { personId })
		await this.refreshRoomSeats()
	}

	async testPresenceConnection(): Promise<'ok' | 'unreachable' | 'unconfigured'> {
		const url = this.settings.relayUrl.trim()
		const token = this.settings.roomToken.trim()
		if (url === '' || token === '' || this.settings.roomKey.trim() === '') return 'unconfigured'
		const base = url.replace(/\/+$/, '')
		const seat: SeatCredentials = { seatId: this.settings.seatId, seatSecret: this.settings.seatSecret, ticket: this.settings.seatTicket }
		const result = await Promise.race([
			obsidianPresenceHttp().get(`${base}/apple-presence/v2/room`, token, seat),
			new Promise<HttpResult>((resolve) => {
				window.setTimeout(() => resolve({ status: 0, body: '' }), REQUEST_TIMEOUT_MS)
			}),
		])
		return result.status === 200 && parseRoomStateV2(result.body) !== null ? 'ok' : 'unreachable'
	}

	// ---- startup restore ----

	private async finishStartup(resolution: RestartResolution): Promise<void> {
		await this.loadTodayBaseline()
		await handleRestart(resolution, {
			write: async (record) => {
				try {
					await this.store.write(record)
					this.statsBlocks.markDirty()
					this.badges.markDirty()
				} catch (e) {
					new Notice(`Apple Timer: failed to save record — ${errMsg(e)}`)
				}
			},
			alreadyRecorded: async (record) => {
				try {
					// the record's OWN day file (startMs), not necessarily today —
					// an overnight focus belongs to yesterday's rotation file
					const content = await this.store.readToday(record.startMs)
					return alreadyHasRecord(parseRecordLines(content), record)
				} catch {
					// unreadable log → fall through to the write; its own catch
					// surfaces the IO error to the user
					return false
				}
			},
			showModal: (record) =>
				new Promise<'done' | 'abandoned'>((resolve) => {
					new ExpiredSessionModal(this.app, record, resolve).open()
				}),
		})
		// the ruling is done (or nothing was pending): snapshots may follow the engine again
		this.snapshots.rulingPending = false
		await this.snapshots.save(true)
		this.refreshUI()
	}

	private async loadTodayBaseline(): Promise<void> {
		const now = Date.now()
		this.statsDay = dayKey(now)
		try {
			// M2: a focus completion can land (store.write + in-memory increment)
			// while this read is in flight. Applying the pre-write snapshot would
			// clobber that increment. Re-read while a completion landed during the
			// read (bounded — the window is microscopic, one re-read normally wins).
			// B (P4 polish 2026-12-20): the baseline reads the WHOLE-FOLDER index,
			// same source as the heatmap — mixed layouts after a rotation change
			// and cross-file dedupe stay consistent. An unconfigured (empty)
			// recordFolder short-circuits the index to [], zeroing the panel exactly
			// like the heatmap. The sync getTodayStats shape is unchanged.
			let records: IndexedRecord[]
			let gen: number
			let tries = 0
			do {
				gen = this.todayStatsGen
				records = await this.recordIndex.getAllRecords()
				tries++
			} while (this.todayStatsGen !== gen && tries < 4)
			this.todayStats = computeTodayStats(records, now, this.settings.author)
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
			// the reload is async and the panel no longer re-dispatches structure
			// every second (panel design §5.3) — notify the views when the baseline
			// lands, or the reloaded counts would wait for the next engine event
			void this.loadTodayBaseline().then(() => this.refreshUI())
		}
		return this.todayStats
	}

	// ---- engine event wiring ----

	/**
	 * obsidian://apple-timer?minutes=45&title=… — start-only URI entry.
	 * Mirrors the right-click start semantics (user feedback 2026-12-17):
	 * a pending or running break yields to the explicit new focus (implicit
	 * skip, no record); a running/paused focus still refuses. Without minutes
	 * the engine consumes whatever pending duration the panel set (one-shot
	 * override survives restarts) — URI start == pressing start.
	 * sound.unlock() is best-effort: a URI launch carries no user gesture,
	 * so the completion chime may stay muted (documented degradation).
	 */
	private handleUriStart(params: Record<string, string>): void {
		const phase = this.engine.getSnapshot().phase
		if (phase === 'shortBreak' || phase === 'longBreak') {
			this.engine.skipBreak(false)
		} else if (phase !== 'idle') {
			new Notice('Apple Timer: a focus session is already running — finish or abandon it first')
			return
		}
		const { minutes, title } = parseStartParams(params)
		this.sound.unlock()
		if (minutes !== null) {
			// the parameter's unit is minutes: clamp in minute space (1–60),
			// never the panel's seconds-mode slider bounds (user feedback:
			// minutes=45 ran 10 minutes in a seconds-mode vault)
			this.engine.editPendingDuration(clampDurationMs(minutes * 60_000, 'focus', false))
		}
		this.engine.startFocus({ title, anchor: anchorFromActiveFile(this.app) })
	}

	private async handleEngineEvent(event: TimerEvent): Promise<void> {
		const s = this.settings
		switch (event.type) {
			case 'focus-started': {
				// the wrap-up window closes when the next focus begins (design §7.3)
				this.pendingWrapUp = null
				break
			}
			case 'focus-completed':
			case 'focus-abandoned': {
				const record = event.record
				if (record) {
					// share with opted-in peers regardless of local write success
					// (design §5.2.1); logging off means no record to share (§5.4.5)
					if (s.enableLogging) this.presence?.noteSettledRecord(recordToWire(record))
					try {
						await this.store.write(record)
						this.statsBlocks.markDirty()
						this.badges.markDirty()
						// offer the wrap-up note only after the record is safely on disk;
						// only COMPLETED focus asks — abandoned never (shouldOfferWrapUp)
						if (shouldOfferWrapUp(event.type, s)) this.pendingWrapUp = record
						// M1: the today counter follows the LOG, not the attempt — only a
						// successful write increments it (a failed write surfaces a Notice
						// and leaves the count untouched, matching the heatmap's truth)
						if (event.type === 'focus-completed') {
							this.todayStats.count += 1
							this.todayStats.minutes += record.durationMinutes
							// M2: signal any in-flight baseline reload that a completion
							// landed after its snapshot was taken (see loadTodayBaseline)
							this.todayStatsGen++
						}
					} catch (e) {
						// IO failures surface to the user, never swallowed (Review Focus 3)
						new Notice(`Apple Timer: failed to save record — ${errMsg(e)}`)
					}
				}
				if (event.type === 'focus-completed') {
					await this.sound.playSettingSound(s, 'focus')
					if (shouldNotifySystem(event.type, s)) {
						notifySystem('Apple Timer', 'Focus session completed')
					}
				}
				break
			}
			case 'break-completed': {
				if (event.record) {
					if (s.enableLogging) this.presence?.noteSettledRecord(recordToWire(event.record))
					try {
						await this.store.write(event.record)
						this.statsBlocks.markDirty()
						this.badges.markDirty()
					} catch (e) {
						new Notice(`Apple Timer: failed to save record — ${errMsg(e)}`)
					}
				}
				// playSettingSound honors the enableSound master switch itself
				if (s.notifyBreakEnd) {
					await this.sound.playSettingSound(s, 'break')
				}
				if (shouldNotifySystem(event.type, s)) {
					notifySystem('Apple Timer', 'Break finished')
				}
				break
			}
			case 'break-skipped': {
				if (s.notifyBreakEnd) {
					await this.sound.playSettingSound(s, 'break')
				}
				break
			}
			default:
				break
		}
		// every event refreshes the UI and persists the snapshot
		this.refreshUI()
		await this.snapshots.save()
	}

	/** submit the pending wrap-up note (design 2026-12-17 §7.1); IO errors keep
	 * pending so the user can retry, a missing record clears it with a Notice */
	private async submitWrapUp(text: string): Promise<void> {
		const r = this.pendingWrapUp
		if (r === null || this.wrapUpSubmitting) return
		this.wrapUpSubmitting = true
		try {
			const ok = await this.store.writeWrapUpNote(r, text)
			if (ok) {
				this.statsBlocks.markDirty()
				this.badges.markDirty()
			} else {
				new Notice('Apple Timer: the record is no longer in the log — note not saved')
			}
			this.pendingWrapUp = null
			this.refreshUI()
		} catch (e) {
			new Notice(`Apple Timer: failed to save note — ${errMsg(e)}`)
		} finally {
			this.wrapUpSubmitting = false
		}
	}

	private dismissWrapUp(): void {
		this.pendingWrapUp = null
		this.refreshUI()
	}

	/** the shared discrete structure entry (panel design §5.3/§8 R2): engine
	 * events, presence arrivals, settings saves, workspace anchor changes and
	 * the midnight rollover all land here — every mounted view assembles a
	 * PanelState and routes dispatchStructure (popouts included) */
	private refreshUI(): void {
		this.statusBar?.update()
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof TimerView) leaf.view.requestRender()
		}
	}

	/** structure entry ② (panel design §8 R2): the anchor row falls back to the
	 * active file in idle/break, and switching notes emits no engine event — the
	 * panel needs its own workspace entries (the retired per-second full render
	 * used to cover the follow implicitly) */
	private registerPanelWorkspaceEntries(): void {
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.refreshUI()))
		this.registerEvent(this.app.workspace.on('file-open', () => this.refreshUI()))
	}

	/** self-rescheduling heartbeat: each fire lands on the next MM:SS flip boundary */
	private scheduleHeartbeat(): void {
		const snap = this.engine.getSnapshot()
		const delay = snap.running && snap.endsAtMs !== null
			? msToNextSecondBoundary(snap.endsAtMs - Date.now())
			: 1000 // idle/paused: nothing flips, keep the cheap 1s cadence
		this.heartbeatTimerId = window.setTimeout(() => {
			this.heartbeatTimerId = null
			this.engine.tick()
			this.statusBar.update()
			void this.snapshots.save()
			// midnight rollover: mounted apple-stats blocks must re-anchor their
			// "today" cell (design §7.3); the panel's today summary follows too
			// (structure entry ③, panel design §8 R2) — getTodayStats, read while
			// assembling PanelState, zeroes the counters and reloads the baseline
			const dk = dayKey(Date.now())
			if (dk !== this.heatmapDay) {
				this.heatmapDay = dk
				this.statsBlocks.markDirty()
				this.refreshUI()
			}
			this.scheduleHeartbeat()
		}, delay)
	}

	// ---- snapshot persistence lives in SnapshotPersistence (see above) ----

	/** shared logic of context-menu click and the `start-task` command */
	private startTaskSession(editor: Editor): void {
		// task context first: the implicit break skip below mutates the engine,
		// so a misfired command (cursor off-task / in a fence / no file) must
		// bail before anything is discarded (review I1, polish review Important 2)
		const ctx = getTaskContextAtCursor(editor)
		const file = this.app.workspace.getActiveFile()
		if (!ctx || !file || ctx.inCodeFence) {
			new Notice('Apple Timer: put the cursor on a task line first')
			return
		}
		// a pending or running break yields to an explicit new focus: implicit
		// skip (no record, no dialog); a focus phase still refuses (polish 2026-12-13)
		const phase = this.engine.getSnapshot().phase
		if (phase === 'shortBreak' || phase === 'longBreak') {
			this.engine.skipBreak(false)
		} else if (phase !== 'idle') {
			new Notice('Apple Timer: a focus session is already running — finish or abandon it first')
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

	/** write/replace/clear the estimate on the cursor's task line (design §5) */
	private writeEstimate(editor: Editor, n: number | null): void {
		// re-fetch: the cursor may have moved while the custom modal was open
		const ctx = getTaskContextAtCursor(editor)
		if (!ctx || ctx.inCodeFence) {
			new Notice('Apple Timer: put the cursor on a task line first')
			return
		}
		const result = setTaskEstimate(editor.getLine(ctx.lineNo), n)
		let line = result.line
		let changed = result.changed
		// an estimate without a block id can never collect actuals: ensure one
		// under the same setting gate as startTaskSession (est before ^id)
		if (n !== null && this.settings.autoBlockId) {
			const ensured = ensureBlockId(line, () => newBlockId())
			if (ensured.changed) {
				line = ensured.line
				changed = true
			}
		}
		if (changed) editor.setLine(ctx.lineNo, line)
		// reading badges + calibration refresh via the registry; live preview
		// rebuilds its decorations on docChanged on its own
		this.badges.markDirty()
	}
}

// ---- presence glue (module-level; obsidian-facing adapters and modals) ----

/**
 * Wrap Obsidian's requestUrl into the client's injected HTTP seam (design §8.7).
 * requestUrl bypasses the webview network stack: no CORS preflight (the relay's
 * 404 silence stays intact) and native handling of plain-http LAN addresses on
 * mobile. Every failure mode (thrown error, non-2xx, unreachable) normalizes to
 * a single backoff signal for the client: status !== 200.
 */
function obsidianPresenceHttp(): PresenceHttp {
	const headers = (token: string, seat?: SeatCredentials) => ({
		Authorization: `Bearer ${token}`,
		...(seat ? seatHeaders(seat) : {}),
	})
	return {
		async post(url, token, bodyText, seat): Promise<HttpResult> {
			try {
				const r = await requestUrl({
					url,
					method: 'POST',
					headers: headers(token, seat),
					contentType: 'application/json',
					body: bodyText,
				})
				return { status: r.status, body: r.text }
			} catch (e) {
				return httpResultFromError(e)
			}
		},
		async get(url, token, seat): Promise<HttpResult> {
			try {
				const r = await requestUrl({ url, headers: headers(token, seat) })
				return { status: r.status, body: r.text }
			} catch (e) {
				return httpResultFromError(e)
			}
		},
	}
}

/** 8 random hex chars for the device suffix (identity only, not a secret) */
function randomHex(length: number): string {
	const bytes = new Uint8Array(Math.ceil(length / 2))
	crypto.getRandomValues(bytes)
	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, length)
}

/** person-level id: crypto.randomUUID with a timestamp+random fallback (design §8.7) */
function newRandomId(): string {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
	return `${Date.now().toString(36)}-${randomHex(8)}`
}

/** localStorage behind the KeyValueStore seam; blocked storage degrades to memory */
function localStorageStore(): KeyValueStore {
	try {
		const ls = window.localStorage
		// touch once — access itself can throw in locked-down contexts
		ls.getItem(DEVICE_SUFFIX_KEY)
		return {
			getItem: (key) => ls.getItem(key),
			setItem: (key, value) => ls.setItem(key, value),
		}
	} catch {
		const memory = new Map<string, string>()
		return {
			getItem: (key) => memory.get(key) ?? null,
			setItem: (key, value) => {
				memory.set(key, value)
			},
		}
	}
}

/** clipboard fallback: show text for manual copy (mobile contexts without clipboard API) */
class TextDisplayModal extends Modal {
	constructor(
		app: App,
		private heading: string,
		private text: string
	) {
		super(app)
	}

	onOpen(): void {
		this.titleEl.setText(this.heading)
		this.contentEl.createEl('p', { text: 'Long-press to select and copy:' })
		const area = this.contentEl.createEl('textarea')
		area.value = this.text
		area.rows = 4
		area.addClass('at-modal-textarea')
		area.readOnly = true
		const row = this.contentEl.createDiv({ cls: 'at-modal-buttons' })
		const close = row.createEl('button', { text: 'Close' })
		close.addEventListener('click', () => this.close())
	}

	onClose(): void {
		this.contentEl.empty()
	}
}

/** clipboard fallback: let the user paste the pairing string by hand */
class PromptTextModal extends Modal {
	private resolved = false

	constructor(
		app: App,
		private heading: string,
		private resolve: (value: string | null) => void
	) {
		super(app)
	}

	onOpen(): void {
		this.titleEl.setText(this.heading)
		const area = this.contentEl.createEl('textarea')
		area.rows = 4
		area.addClass('at-modal-textarea')
		area.placeholder = 'apple-presence:v2:…'
		const row = this.contentEl.createDiv({ cls: 'at-modal-buttons' })
		const ok = row.createEl('button', { text: 'OK' })
		ok.addClass('mod-cta')
		ok.addEventListener('click', () => {
			this.resolved = true
			this.close()
			this.resolve(area.value)
		})
		const cancel = row.createEl('button', { text: 'Cancel' })
		cancel.addEventListener('click', () => {
			this.resolved = true
			this.close()
			this.resolve(null)
		})
	}

	onClose(): void {
		this.contentEl.empty()
		// dismissed without a choice → cancelled
		if (!this.resolved) {
			this.resolved = true
			this.resolve(null)
		}
	}
}

function promptTextModal(app: App, heading: string): Promise<string | null> {
	return new Promise((resolve) => {
		new PromptTextModal(app, heading, resolve).open()
	})
}

/** actionable guidance for each probe verdict (room-ux spec §6.6 / compatibility matrix) */
function probeGuidance(verdict: ProbeVerdict): string {
	switch (verdict) {
		case 'legacy-v2':
		case 'legacy-v1':
			return 'relay version too old — re-run install.sh on the server, then rebuild the room'
		case 'bad-owner-token':
			return 'owner token rejected — check the setup string S (it must come from the current install.sh)'
		case 'bad-token-or-url':
			return 'relay address or room token wrong — check the setup string S'
		case 'unreachable':
			return 'relay unreachable — check the URL and network'
		default:
			return 'relay not ready'
	}
}

/** one accurate notice for a refused invite (validated before joining) */
function inviteVerdictGuidance(verdict: InviteVerdict): string {
	switch (verdict) {
		case 'revoked':
		case 'banned':
			return 'this invite is no longer valid — you were removed from this room. Ask the owner for a new invite'
		case 'invalid':
			return 'invite credential invalid or expired — ask the owner for a new invite'
		case 'unreachable':
			return 'relay unreachable — check the invite URL and your network, then try again'
		case 'bad-url':
			return 'invite invalid — relay address or room token wrong; ask the owner for a new invite'
		default:
			return 'invite not accepted'
	}
}

/**
 * Create-a-room input (room-ux spec §6.6): paste the setup string S, or fall back
 * to manual URL / room token / owner token fields for old scripts / custom deployments.
 * S is the owner's private credential — the modal warns never to share it.
 */
class SetupModal extends Modal {
	private resolved = false

	constructor(app: App, private resolve: (value: { url: string; token: string; ownerToken: string } | null) => void) {
		super(app)
	}

	onOpen(): void {
		this.titleEl.setText('Create a room')
		this.contentEl.createEl('p', { text: 'Paste the setup string S printed by install.sh. S contains your owner token — keep it to yourself, never send it to members.' })
		const area = this.contentEl.createEl('textarea')
		area.rows = 3
		area.addClass('at-modal-textarea')
		area.placeholder = 'apple-presence:setup:v1:…'

		const details = this.contentEl.createEl('details')
		details.createEl('summary', { text: 'Advanced: manual setup (URL + tokens)' })
		const urlInput = details.createEl('input', { type: 'text', placeholder: 'https://relay.example.ts.net' })
		const tokenInput = details.createEl('input', { type: 'password', placeholder: 'Room token' })
		const ownerInput = details.createEl('input', { type: 'password', placeholder: 'Owner token' })
		for (const el of [urlInput, tokenInput, ownerInput]) el.addClass('at-setup-field')

		const row = this.contentEl.createDiv({ cls: 'at-modal-buttons' })
		const ok = row.createEl('button', { text: 'Create' })
		ok.addClass('mod-cta')
		ok.addEventListener('click', () => {
			const pasted = area.value.trim()
			if (pasted !== '') {
				const parsed = parseSetupString(pasted)
				if (parsed === null) {
					new Notice('Apple Timer: invalid setup string — paste the full S from install.sh')
					return
				}
				this.finish(parsed)
				return
			}
			const url = urlInput.value.trim()
			const token = tokenInput.value.trim()
			const ownerToken = ownerInput.value.trim()
			const lower = url.toLowerCase()
			if (url === '' || token === '' || ownerToken === '' || (!lower.startsWith('http://') && !lower.startsWith('https://'))) {
				new Notice('Apple Timer: fill URL (http/https), room token and owner token, or paste S')
				return
			}
			this.finish({ url, token, ownerToken })
		})
		const cancel = row.createEl('button', { text: 'Cancel' })
		cancel.addEventListener('click', () => this.finish(null))
	}

	private finish(value: { url: string; token: string; ownerToken: string } | null): void {
		this.resolved = true
		this.close()
		this.resolve(value)
	}

	onClose(): void {
		this.contentEl.empty()
		if (!this.resolved) {
			this.resolved = true
			this.resolve(null)
		}
	}
}

function promptSetupModal(app: App): Promise<{ url: string; token: string; ownerToken: string } | null> {
	return new Promise((resolve) => {
		new SetupModal(app, resolve).open()
	})
}
