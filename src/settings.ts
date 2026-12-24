import { App, Notice, Plugin, PluginSettingTab } from 'obsidian'
import type { Setting, SettingDefinitionControl, SettingDefinitionItem, SettingDefinitionRender } from 'obsidian'
import type { TaskAppleStyle } from './records/badges'
import { forgetContact } from './presence/protocol'
import { ConfirmModal } from './ui/confirmModal'
import {
	AUDIO_EXTENSIONS,
	BUILTIN_SOUNDS,
	listAudioFiles,
	requestSystemNotificationPermission,
	type SoundPhase,
} from './sound/sound'
import { GAP_MAX_SEC, GAP_MIN_SEC, REPEAT_MAX, REPEAT_MIN } from './sound/schedule'
import { durationSliderSpec, type DurationSliderSpec } from './timer/duration'

export { AUDIO_EXTENSIONS, listAudioFiles }

// slider spec moved to the pure duration module (design 2026-12-14) — re-exported
// so existing import paths (settingsTab, tests) keep working
export { durationSliderSpec, type DurationSliderSpec }

// unit conversions moved to the pure control-value module (design 2026-12-19) —
// re-exported so existing import paths (tests) keep working
import { readControlValue, STATS_TOGGLE_VIEWS, writeControlValue, type ControlKey } from './settings/controlValues'
import { DEFAULT_STATS_ORDER, moveStatsView, type StatsViewName } from './records/statsNote'
export { minutesToSlider, sliderToMinutes } from './settings/controlValues'

export type Rotation = 'none' | 'daily' | 'monthly' | 'yearly'

/** frozen row copy for the five stats charts (wording-freeze contract); the
 * render rows keep these name/desc literals while adding grip + order buttons */
const STATS_ROW_META: Record<StatsViewName, { name: string; desc: string; key: ControlKey }> = {
	heatmap: { name: 'Heatmap', desc: 'GitHub-style heatmap of your completed focus sessions', key: 'statsHeatmap' },
	orchard: { name: 'Year orchard', desc: 'An apple tree growing your whole year of sessions', key: 'statsOrchard' },
	week: { name: 'Week orchard', desc: 'Seven day-trees for the current week', key: 'statsWeek' },
	calibration: { name: 'Estimate calibration', desc: 'How your estimates compare with actual sessions', key: 'statsCalibration' },
	interruptions: { name: 'Interruptions', desc: 'Reasons, hours and split of your interruption notes', key: 'statsInterruptions' },
}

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
	// Stats note (design 2026-12-21): per-chart toggles manage blocks in a dedicated note
	statsNoteFolder: string
	statsHeatmap: boolean
	statsOrchard: boolean
	statsWeek: boolean
	statsCalibration: boolean
	statsInterruptions: boolean
	/** display/note order of the five charts (ordering design 2026-12-21) */
	statsOrder: StatsViewName[]
	// Task linking
	writeTaskChildLine: boolean
	autoBlockId: boolean
	/** offer an optional one-line progress note when a focus session completes (design 2026-12-17) */
	askWrapUpNote: boolean
	// Sound
	enableSound: boolean
	sound: string
	/** break-end sound; 'same' follows the focus sound (design 2026-12-20) */
	breakSound: string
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
	/** E2E room key (base64url 32 bytes); encrypted-only — empty = unconfigured (room-ux spec) */
	roomKey: string
	/** owner credential (room-ux spec §6.1): non-empty = this vault is the room owner.
	 *  Lives only in the owner's data.json and the setup string S — never in an invite. */
	ownerToken: string
	/** this vault's seat credential (room-ux spec §6.1), sent as X-Seat-* headers */
	seatId: string
	seatSecret: string
	seatTicket: string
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
	statsNoteFolder: 'Apple',
	// defaults-on (2026-12-21): a fresh install shows every chart; the note is
	// materialized once on first load (ensureStatsNoteOnFirstLoad)
	statsHeatmap: true,
	statsOrchard: true,
	statsWeek: true,
	statsCalibration: true,
	statsInterruptions: true,
	statsOrder: [...DEFAULT_STATS_ORDER],
	writeTaskChildLine: true,
	autoBlockId: true,
	askWrapUpNote: true,
	enableSound: true,
	// school chime pair out of the box: class end for focus, class start for break
	// (user decision 2026-12-21 — nicer than the old chime default)
	sound: 'schoolEnd',
	breakSound: 'schoolStart',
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
	roomKey: '',
	ownerToken: '',
	seatId: '',
	seatSecret: '',
	seatTicket: '',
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
		statsOrder: [...DEFAULT_SETTINGS.statsOrder],
		author: current.author,
		presenceName: current.presenceName,
		relayUrl: current.relayUrl,
		roomToken: current.roomToken,
		roomKey: current.roomKey,
		ownerToken: current.ownerToken,
		seatId: current.seatId,
		seatSecret: current.seatSecret,
		seatTicket: current.seatTicket,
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
	/** stats note toggles: add/remove the view's block in the stats note (design 2026-12-21) */
	syncStatsNote?(view: StatsViewName, enabled: boolean): Promise<void>
	/** stats ordering: reorder the managed blocks in the stats note (design 2026-12-21) */
	reorderStatsNote?(order: StatsViewName[]): Promise<void>
	previewSound?(phase?: SoundPhase): Promise<void>
	/** person-level roster for the Presence member list: contacts ∪ discovered */
	getPresenceMembers?(): Array<{ personId: string; name: string }>
	/** room-ux spec §6.6: create from setup string S / join from invite string I */
	createRoomFlow?(): Promise<void>
	joinRoomFlow?(): Promise<void>
	/** owner generates a fresh per-person invite (returns the copied string, or null when not owner/configured) */
	copyInviteString?(): Promise<string | null>
	rebuildRoomFlow?(): Promise<void>
	leaveRoom?(): Promise<void>
	/** owner-only seat administration (room-ux spec §6.4/§6.5) */
	kickMember?(personId: string): Promise<void>
	revokeSeat?(seatId: string): Promise<void>
	unbanPerson?(personId: string): Promise<void>
	/** cached admin/seats roster for the owner's member list (unbound seats + bans) */
	getRoomSeats?(): { seats: Array<{ seatId: string; personId: string | null; revoked: boolean }>; bans: string[] }
	isOwner?(): boolean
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
		const statsView = STATS_TOGGLE_VIEWS[key as ControlKey]
		if (statsView) await this.host.syncStatsNote?.(statsView, value === true)
		// structural changes rebuild the definitions (slider limits/unit mapping,
		// presence roster); plain value changes need no re-render (spec §5.3)
		if (key === 'secondsMode' || key === 'enablePresence' || key === 'watchPeers') this.update()
	}

	// ---- stats chart ordering (design 2026-12-21) ----

	private statsRowDef(view: StatsViewName, idx: number): SettingDefinitionRender {
		const meta = STATS_ROW_META[view]
		const count = this.s.statsOrder.length
		return {
			name: meta.name,
			desc: meta.desc,
			render: (setting: Setting) => this.renderStatsRow(setting, view, idx, count),
		}
	}

	private renderStatsRow(setting: Setting, view: StatsViewName, idx: number, count: number): void {
		const meta = STATS_ROW_META[view]
		setting.setName(meta.name).setDesc(meta.desc)
		setting.addToggle((toggle) => {
			toggle.setValue(this.s[meta.key] as boolean).onChange(async (value) => {
				await this.setControlValue(meta.key, value)
			})
		})
		// ordering is buttons-only (2026-12-21 user decision): HTML5 drag felt
		// stiff and mis-committed in the popout settings window; a smooth custom
		// pointer-drag rewrite was disproportionate for a five-row list
		setting.addButton((b) => b.setIcon('arrow-up').setTooltip('Move up').setDisabled(idx === 0).onClick(() => this.moveStatsView(view, idx - 1)))
		setting.addButton((b) => b.setIcon('arrow-down').setTooltip('Move down').setDisabled(idx === count - 1).onClick(() => this.moveStatsView(view, idx + 1)))
	}

	/** reorder entry for the up/down buttons */
	async moveStatsView(view: StatsViewName, toIndex: number): Promise<void> {
		this.s.statsOrder = moveStatsView(this.s.statsOrder, view, toIndex)
		await this.save()
		await this.host.reorderStatsNote?.(this.s.statsOrder)
		this.update()
	}

	/** shared dropdown + Preview render for the focus/break sound rows (design 2026-12-20) */
	private renderSoundPicker(setting: Setting, phase: SoundPhase): void {
		const key = phase === 'focus' ? 'sound' : 'breakSound'
		const name = phase === 'focus' ? 'Focus sound' : 'Break sound'
		const desc = phase === 'focus'
			? 'Built-in synthesized sounds, or any audio file in your vault'
			: 'Sound for break end; "Same as focus sound" follows the focus setting'
		setting.setName(name).setDesc(desc)
		setting.addDropdown((dropdown) => {
			if (phase === 'break') {
				dropdown.addOption('same', 'Same as focus sound')
			}
			for (const choice of BUILTIN_SOUNDS) {
				dropdown.addOption(choice.id, choice.label)
			}
			const files = listAudioFiles(this.app.vault)
			const known = new Set([...BUILTIN_SOUNDS.map((c) => c.id), ...files.map((f) => f.path)])
			if (phase === 'break') known.add('same')
			for (const file of files) {
				dropdown.addOption(file.path, file.basename)
			}
			// keep a dangling selection visible instead of silently resetting
			const current = this.s[key]
			if (!known.has(current)) {
				dropdown.addOption(current, current)
			}
			dropdown.setValue(current).onChange(async (value) => {
				this.s[key] = value
				await this.save()
			})
		})
		setting.addButton((button) =>
			button.setButtonText('Preview').onClick(() => {
				void this.host.previewSound?.(phase)
			})
		)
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

	private sliderDef(name: string, desc: string, key: ControlKey, min: number, max: number, step: number, format: (v: number) => string = (v) => String(v)): SettingDefinitionControl {
		// show the inline value with a unit suffix so the user can read the current
		// setting (e.g. volume 70%). P2 hid it (() => '') to match the old imperative
		// look — a usability gap, restored 2026-12-20; unit suffixes added same day.
		// displayFormat is 1.13.1+; on exactly 1.13.0 the framework ignores it and
		// shows its own default value readout anyway.
		return { name, desc, control: { type: 'slider', key, min, max, step, displayFormat: format } }
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const focusSpec = durationSliderSpec(this.s.secondsMode, 'focus')
		const breakSpec = durationSliderSpec(this.s.secondsMode, 'break')
		// duration unit follows secondsMode live (definitions rebuild on toggle anyway)
		const durationFormat = (v: number): string => `${v}${this.s.secondsMode ? 's' : 'min'}`
		return [
			{
				type: 'group',
				heading: 'Timers',
				items: [
					this.toggleDef('Seconds mode (testing)',
						'Duration sliders use seconds instead of minutes for fast end-to-end testing. '
						+ 'Numbers keep their value and change unit when toggled — reset your durations after switching back',
						'secondsMode'),
					this.sliderDef('Focus duration', 'Length of a focus session, in minutes', 'focusMinutes', focusSpec.min, focusSpec.max, focusSpec.step, durationFormat),
					this.sliderDef('Short break duration', 'Length of a short break, in minutes', 'shortBreakMinutes', breakSpec.min, breakSpec.max, breakSpec.step, durationFormat),
					this.sliderDef('Long break duration', 'Length of a long break, in minutes', 'longBreakMinutes', breakSpec.min, breakSpec.max, breakSpec.step, durationFormat),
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
				heading: 'Stats',
				items: [
					this.textDef('Stats note folder',
						'Vault folder for the stats note (apple-stats.md). The toggles below add or remove each chart\'s block in that note',
						'statsNoteFolder', 'Apple'),
					...this.s.statsOrder.map((view, idx) => this.statsRowDef(view, idx)),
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
						name: 'Focus sound',
						desc: 'Built-in synthesized sounds, or any audio file in your vault',
						render: (setting: Setting) => this.renderSoundPicker(setting, 'focus'),
					},
					{
						name: 'Break sound',
						desc: 'Sound for break end; "Same as focus sound" follows the focus setting',
						render: (setting: Setting) => this.renderSoundPicker(setting, 'break'),
					},
					this.sliderDef('Volume', 'Playback volume for the alert sound', 'volume', 0, 100, 1, (v) => `${v}%`),
					this.sliderDef('Repeat', 'Play the alert sound this many times, with a short gap between plays', 'soundRepeat', REPEAT_MIN, REPEAT_MAX, 1, (v) => `${v}×`),
					this.sliderDef('Repeat gap', 'Silence between repeat plays, in seconds', 'soundGapSec', GAP_MIN_SEC, GAP_MAX_SEC, 0.1, (v) => `${v}s`),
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
					this.toggleDef('Show apple counts on task lines', 'Cumulative completed-session apples at the end of anchored task lines; turning this off also hides the 🎯 estimate badge', 'showTaskApples'),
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
			{
				type: 'group',
				heading: 'Presence',
				items: [
					this.toggleDef('Enable presence',
						'Show live focus status between people who connect to the same self-hosted relay. '
						+ 'OFF = zero network requests — no packets, no timers',
						'enablePresence'),
					...this.presenceRoomRows(),
					this.textDef('Display name', 'Shown to peers. Falls back to Author name, then "Anonymous". Importing an invite string never changes this', 'presenceName', 'Anonymous'),
					this.toggleDef('Let peers see my status', 'Turn off to watch without being seen — this device stops broadcasting entirely', 'broadcastMyPresence'),
					this.toggleDef('Show peers in my panel', 'Turn off to be seen without watching — hides the Peers section', 'watchPeers'),
					this.toggleDef('Receive focus-together invites', 'Show invitations to start a focus session together with the room. Requires broadcasting and watching peers to be on. Turning this off only affects new invitations — a countdown you already joined runs on; use Leave to exit', 'receiveInvites'),
					this.dropdownDef('Poll interval', 'How often presence is exchanged with the relay', 'pollIntervalSec', { '2': '2 seconds', '3': '3 seconds', '5': '5 seconds', '10': '10 seconds' }),
				],
			},
			{
				type: 'group',
				heading: 'Room members',
				items: [...this.memberItems(), this.pairingDef()],
			},
			this.restoreDef(),
		]
	}

	/** person-level member rows (design §9.6): known contacts ∪ discovered peers */
	/** Presence room rows (room-ux spec §6.6): unconfigured → Create/Join; configured → room card */
	private presenceRoomRows(): SettingDefinitionRender[] {
		const configured = this.s.relayUrl !== '' || this.s.roomToken !== ''
		if (!configured) {
			const createDesc = 'Paste the setup string S printed by install.sh on your server. S is owner-only — never share it with members'
			const joinDesc = 'Paste the invite string the room owner sent you'
			return [
				{
					name: 'Create a room',
					desc: createDesc,
					render: (setting: Setting) => {
						setting.setName('Create a room').setDesc(createDesc)
						setting.addButton((b) => b.setButtonText('Create a room').setCta().onClick(() => {
							void this.host.createRoomFlow?.().then(() => this.update())
						}))
					},
				},
				{
					name: 'Join a room',
					desc: joinDesc,
					render: (setting: Setting) => {
						setting.setName('Join a room').setDesc(joinDesc)
						setting.addButton((b) => b.setButtonText('Join a room').setCta().onClick(() => {
							void this.host.joinRoomFlow?.().then(() => this.update())
						}))
					},
				},
			]
		}
		const owner = this.host.isOwner?.() ?? false
		const hostLabel = this.s.relayUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '')
		const desc = `${owner ? 'Owner' : 'Member'} · ${hostLabel}`
		return [{
			name: 'Room',
			desc,
			render: (setting: Setting) => {
				setting.setName('Room').setDesc(desc)
				if (owner) {
					setting.addButton((b) => b.setButtonText('Copy invite string').setCta().onClick(() => {
						void (async () => {
							const copied = await this.host.copyInviteString?.()
							if (copied === null) new Notice('Only the room owner can copy invite strings')
							else if (copied !== undefined) new Notice('Invite copied — send it to one member. Send each person only one invite')
						})()
					}))
					setting.addButton((b) => b.setButtonText('Rebuild room').onClick(() => {
						void this.host.rebuildRoomFlow?.().then(() => this.update())
					}))
				}
				setting.addButton((b) => b.setButtonText('Leave room').onClick(() => {
					void this.host.leaveRoom?.().then(() => this.update())
				}))
			},
		}]
	}

	private memberItems(): SettingDefinitionRender[] {
		const members = this.host.getPresenceMembers?.() ?? []
		const owner = this.host.isOwner?.() ?? false
		const emptyDesc = 'Peers appear here after they connect, or paste an invite string to add one'
		const rows: SettingDefinitionRender[] = members.length === 0
			? [{ name: '', desc: emptyDesc, render: (setting: Setting) => { setting.setDesc(emptyDesc) } }]
			: members.map((member) => {
				const label = member.name !== '' ? member.name : `member ${member.personId.slice(-4)}`
				const desc = `personId …${member.personId.slice(-4)}`
				return {
					name: label,
					desc,
					render: (setting: Setting) => {
						setting.setName(label).setDesc(desc)
						// visible labels between the toggles (user feedback 2026-12-09); each
						// label+toggle lives in an inline-flex pair so the control wraps on
						// narrow settings panels instead of overflowing the row.
						setting.controlEl.addClass('at-member-control')
						const addOptInPair = (text: string, tooltip: string, isOn: boolean, apply: (value: boolean) => void) => {
							const pair = setting.controlEl.createSpan({ cls: 'at-toggle-pair' })
							pair.createSpan({ text, cls: 'at-toggle-label' })
							setting.addToggle((toggle) => {
								toggle.setTooltip(tooltip).setValue(isOn).onChange(async (value) => { apply(value); await this.save() })
								pair.appendChild(toggle.toggleEl)
							})
						}
						addOptInPair('share my title', 'Share my title with them', this.s.shareTitleWith[member.personId] === true, (value) => {
							if (value) this.s.shareTitleWith[member.personId] = true
							else delete this.s.shareTitleWith[member.personId]
						})
						addOptInPair('share my records', 'Share my settled focus/break records with them', this.s.shareRecordsWith[member.personId] === true, (value) => {
							if (value) this.s.shareRecordsWith[member.personId] = true
							else delete this.s.shareRecordsWith[member.personId]
						})
						addOptInPair('copy their records', 'Copy their settled records into my log file', this.s.copyPeerLogFrom[member.personId] === true, (value) => {
							if (value) this.s.copyPeerLogFrom[member.personId] = true
							else delete this.s.copyPeerLogFrom[member.personId]
						})
						if (owner) {
							// owner ✕ = real kick (room-ux spec §6.5): revoke all seats + ban identity
							setting.addButton((button) =>
								button.setIcon('x').setTooltip('Remove from room: revoke their seats and ban their identity').onClick(() => {
									new ConfirmModal(
										this.app,
										`Remove ${label} from the room? This revokes all their seats and bans their identity; other members are unaffected. Note: if you sent them more than one invite, an unused invite stays usable for 7 days — they could re-register, or watch silently via an unbound seat. Send each person only one invite, and watch the roster's unbound-seat rows (or rebuild the room).`,
										{ yes: 'Remove', no: 'Cancel' },
										() => { void this.host.kickMember?.(member.personId).then(() => this.update()) }
									).open()
								})
							)
						} else {
							// non-owner ✕ = forget this contact locally (unchanged semantics)
							const hasState =
								this.s.knownContacts[member.personId] !== undefined
								|| this.s.shareTitleWith[member.personId] === true
								|| this.s.shareRecordsWith[member.personId] === true
								|| this.s.copyPeerLogFrom[member.personId] === true
							if (hasState) {
								setting.addButton((button) =>
									button.setIcon('x').setTooltip('Forget this contact: drop the registration and turn every sharing choice off').onClick(() => {
										new ConfirmModal(
											this.app,
											`Forget ${label}? The contact registration and every sharing choice with them are cleared. If they are currently in the room, their row stays with all choices off.`,
											{ yes: 'Forget', no: 'Cancel' },
											() => { forgetContact(this.s, member.personId); void this.save().then(() => this.update()) }
										).open()
									})
								)
							}
						}
					},
				}
			})
		// owner roster admin rows (room-ux spec §6.5): unbound seats + banned identities
		if (owner) {
			const roster = this.host.getRoomSeats?.() ?? { seats: [], bans: [] }
			for (const seat of roster.seats) {
				if (seat.personId !== null || seat.revoked) continue
				const short = seat.seatId.slice(-4)
				const name = `Unbound seat …${short}`
				const desc = 'Registered but not yet broadcasting'
				rows.push({
					name, desc,
					render: (setting: Setting) => {
						setting.setName(name).setDesc(desc)
						setting.addButton((button) => button.setIcon('x').setTooltip('Revoke this seat').onClick(() => {
							new ConfirmModal(this.app, `Revoke seat …${short}? It can no longer read or write the room.`, { yes: 'Revoke', no: 'Cancel' },
								() => { void this.host.revokeSeat?.(seat.seatId).then(() => this.update()) }).open()
						}))
					},
				})
			}
			for (const personId of roster.bans) {
				const short = personId.slice(-4)
				const name = `Banned …${short}`
				const desc = 'Blocked from the room'
				rows.push({
					name, desc,
					render: (setting: Setting) => {
						setting.setName(name).setDesc(desc)
						setting.addButton((button) => button.setButtonText('Allow again').setTooltip('Unban this identity so a new invite can register').onClick(() => {
							void this.host.unbanPerson?.(personId).then(() => this.update())
						}))
					},
				})
			}
		}
		return rows
	}

	private pairingDef(): SettingDefinitionRender {
		return {
			name: '',
			aliases: ['pairing', 'copy pairing string', 'paste pairing string', 'paste invite string', 'test connection', 'invite'],
			render: (setting: Setting) => {
				// joining is the Presence section's "Join a room" entry (unconfigured);
				// switching rooms = Leave room then Join a room. No separate paste button
				// here — it would duplicate Join a room and add cognitive load (user decision).
				setting.addButton((button) =>
					button.setButtonText('Test connection').onClick(() => {
						void (async () => {
							const result = await this.host.testPresenceConnection?.()
							if (result === 'ok') new Notice('Presence: relay reachable')
							else if (result === 'unreachable') new Notice('Presence: relay unreachable — check URL, token and seat credential')
							else new Notice('Presence: create or join a room first')
						})()
					})
				)
			},
		}
	}

	private restoreDef(): SettingDefinitionRender {
		const desc = 'Reset timers, automation, logging, stats, task linking, sound, appearance and presence switches to their defaults. '
			+ 'Author name, display name, relay URL, room token, room key, owner token, seat credential, contacts and sharing choices are kept'
		return {
			name: 'Restore default settings',
			desc,
			render: (setting: Setting) => {
				setting.setName('Restore default settings').setDesc(desc)
				setting.addButton((button) => {
					button
						.setButtonText('Restore defaults')
						.onClick(() => {
							new ConfirmModal(
								this.app,
								'Restore all behavior settings to their defaults? Identity and room data (names, relay URL, room token, room key, owner token, seat credential, contacts, sharing choices) are not affected. Presence is turned off but its configuration is kept.',
								{ yes: 'Restore defaults', no: 'Cancel' },
								() => {
									// in-place assign keeps the plugin.settings object identity
									Object.assign(this.s, resetToDefaults(this.s))
									void this.save().then(() => {
										this.update()
										new Notice('Settings restored to defaults — identity and pairing kept')
									})
								}
							).open()
						})
					// minAppVersion 1.13.0 guarantees setDestructive (task 5 bumps it)
					button.setDestructive()
				})
			},
		}
	}

}
