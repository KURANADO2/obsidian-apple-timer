import { formatClock } from '../format/time'
import type { PersonView } from '../presence/peerStore'

/** geometry of the progress ring — SVG circle, r=54 in a 120×120 viewBox */
export const RING_RADIUS = 54
export const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

/**
 * stroke-dashoffset for the progress ring:
 * full remaining → 0 (ring complete), empty → circumference (ring gone).
 */
export function ringDashOffset(remainingMs: number, totalMs: number): number {
	if (totalMs <= 0 || remainingMs <= 0) return RING_CIRCUMFERENCE
	const fraction = Math.min(1, remainingMs / totalMs)
	return RING_CIRCUMFERENCE * (1 - fraction)
}

/**
 * delay until the countdown's floor-displayed MM:SS next flips: the fractional
 * part of the remaining milliseconds. Scheduling the refresh with this delay
 * (instead of a fixed-phase 1s interval) makes the digit flip land on the
 * whole-second boundary, so stray renders (presence polls, engine events)
 * between boundaries can never advance the digit early — the uneven
 * "long second, short second" alternation disappears.
 * Exactly on a boundary (or past the end) → a full second, never 0.
 */
export function msToNextSecondBoundary(remainingMs: number): number {
	if (remainingMs <= 0) return 1000
	return remainingMs % 1000 || 1000
}

export interface AppleRowState {
	/** how many apples are filled (completed focuses in the current cycle) */
	filled: number
	/** index of the slot pulsing for the running focus, null when not focusing */
	pulsingIndex: number | null
}

/** apple row state: cycleIndex filled slots, running focus pulses at its slot */
export function appleRow(interval: number, cycleIndex: number, focusRunning: boolean): AppleRowState {
	const filled = Math.max(0, Math.min(cycleIndex, interval))
	return {
		filled,
		pulsingIndex: focusRunning ? Math.min(cycleIndex, interval - 1) : null,
	}
}

/**
 * Label of the interruption button — carries the running count so every click
 * gives visible feedback (the number also lands in the record's interruptions field).
 */
export function interruptButtonLabel(interruptions: number): string {
	return interruptions > 0 ? `Interrupted +1 (${interruptions})` : 'Interrupted +1'
}

// ---- peers section (presence) ----

/** phase words for peer cards — same vocabulary as the panel's own phase label */
const PEER_PHASE_LABEL: Record<PersonView['phase'], string> = {
	idle: 'Ready',
	focus: 'Focus',
	shortBreak: 'Short break',
	longBreak: 'Long break',
}

export interface PeerCardModel {
	/** status dot color class: focusing red (pulsing), break green, idle/stale gray */
	dotClass: string
	/** phase word; paused sessions carry a ' (paused)' suffix */
	phaseLabel: string
	/** MM:SS from the interpolated countdown; '' hides the clock (idle) */
	clockText: string
	/** '🍎 N · M min today' */
	todayText: string
	/** '2 devices' when more than one active device merged into this card; else null */
	deviceHint: string | null
	/** 'last seen Xm ago' for stale cards; else null */
	lastSeenText: string | null
	title: string | null
	task: string | null
}

/** pure view-model of one peer card — all display decisions in one testable place */
export function peerCardModel(p: PersonView): PeerCardModel {
	let dotClass = 'at-dot-idle'
	if (p.stale) dotClass = 'at-dot-stale'
	else if (p.phase === 'focus' && p.running) dotClass = 'at-dot-focus'
	else if ((p.phase === 'shortBreak' || p.phase === 'longBreak') && p.running) dotClass = 'at-dot-break'

	const paused = !p.running && p.phase !== 'idle'
	return {
		dotClass,
		phaseLabel: paused ? `${PEER_PHASE_LABEL[p.phase]} (paused)` : PEER_PHASE_LABEL[p.phase],
		clockText: p.phase === 'idle' ? '' : formatClock(p.remainingMs),
		todayText: `🍎 ${p.today.count} · ${p.today.minutes} min today`,
		deviceHint: p.activeDeviceCount > 1 ? `${p.activeDeviceCount} devices` : null,
		lastSeenText: p.stale
			? `last seen ${Math.max(1, Math.floor(p.lastSeenAgeMs / 60_000))}m ago`
			: null,
		title: p.title ?? null,
		task: p.task ?? null,
	}
}
