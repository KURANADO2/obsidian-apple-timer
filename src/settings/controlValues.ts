/**
 * Pure key↔settings mapping for the declarative settings controls
 * (design 2026-12-19). Zero obsidian imports — the tab bridges these into
 * getControlValue/setControlValue; side effects (save, permission request,
 * update) stay in the tab layer. Writes mutate in place, never touch the
 * presence Record fields (opt-ins are managed by the member-row renders).
 */
import type { PanelCycleStyle, Rotation, Settings } from '../settings'
import type { TaskAppleStyle } from '../records/badges'
import type { StatsViewName } from '../records/statsNote'
import { clampGap, clampRepeat } from '../sound/schedule'

/** slider value (in the active unit) → stored minutes (fractional in seconds mode) */
export function sliderToMinutes(secondsMode: boolean, value: number): number {
	return secondsMode ? value / 60 : value
}

/** stored minutes → slider value in the active unit */
export function minutesToSlider(secondsMode: boolean, minutes: number): number {
	return secondsMode ? Math.round(minutes * 60) : Math.round(minutes)
}

/** the 38 settings fields bound to standard declarative controls (spec §5.1; +6 stats 2026-12-21) */
export type ControlKey =
	| 'secondsMode' | 'focusMinutes' | 'shortBreakMinutes' | 'longBreakMinutes' | 'longBreakInterval'
	| 'autoStartBreak' | 'autoStartFocus'
	| 'enableLogging' | 'recordFolder' | 'rotation' | 'askWrapUpNote'
	| 'writeTaskChildLine' | 'autoBlockId'
	| 'enableSound' | 'volume' | 'soundRepeat' | 'soundGapSec' | 'notifyBreakEnd' | 'systemNotification'
	| 'showStatusBar' | 'showAttentionBadges' | 'showTaskApples' | 'taskAppleStyle' | 'panelCycleStyle' | 'author'
	| 'enablePresence' | 'relayUrl' | 'presenceName' | 'broadcastMyPresence' | 'watchPeers' | 'receiveInvites' | 'pollIntervalSec'
	| 'statsNoteFolder' | 'statsHeatmap' | 'statsOrchard' | 'statsWeek' | 'statsCalibration' | 'statsInterruptions'

/** stats toggle keys → the view whose block they manage (design 2026-12-21) */
export const STATS_TOGGLE_VIEWS: Partial<Record<ControlKey, StatsViewName>> = {
	statsHeatmap: 'heatmap',
	statsOrchard: 'orchard',
	statsWeek: 'week',
	statsCalibration: 'calibration',
	statsInterruptions: 'interruptions',
}

/** stored settings → control value (slider units, clamped, dropdown strings) */
export function readControlValue(s: Settings, key: ControlKey): unknown {
	switch (key) {
		case 'focusMinutes':
		case 'shortBreakMinutes':
		case 'longBreakMinutes':
			return minutesToSlider(s.secondsMode, s[key])
		case 'soundRepeat':
			return clampRepeat(s.soundRepeat)
		case 'soundGapSec':
			return clampGap(s.soundGapSec)
		case 'pollIntervalSec':
			return String(s.pollIntervalSec)
		default:
			return s[key]
	}
}

/** control value → stored settings, in place, no IO and no side effects */
export function writeControlValue(s: Settings, key: ControlKey, value: unknown): void {
	switch (key) {
		case 'focusMinutes':
		case 'shortBreakMinutes':
		case 'longBreakMinutes':
			s[key] = sliderToMinutes(s.secondsMode, value as number)
			break
		case 'relayUrl':
			s.relayUrl = (value as string).trim()
			break
		case 'pollIntervalSec':
			s.pollIntervalSec = Number(value)
			break
		case 'rotation':
			s.rotation = value as Rotation
			break
		case 'taskAppleStyle':
			s.taskAppleStyle = value as TaskAppleStyle
			break
		case 'panelCycleStyle':
			s.panelCycleStyle = value as PanelCycleStyle
			break
		default:
			// scalar pass-through — the tab only routes values whose type matches
			// the Settings field; Record fields are not ControlKeys
			;(s as unknown as Record<string, unknown>)[key] = value
	}
}