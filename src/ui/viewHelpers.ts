import { formatClock } from '../format/time'
import type { PersonView } from '../presence/peerStore'
import type { Phase, TimerEventType, TimerSnapshot } from '../types'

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
 * delay until the countdown's floor-displayed MM:SS has flipped: the fractional
 * part of the remaining milliseconds plus a small overshoot, so the refresh
 * lands just PAST the whole-second boundary, never exactly on it.
 *
 * The overshoot fixes an intermittent skipped digit ("55 → 53"): at remaining
 * = N*1000 the floor-displayed digit is still N (it becomes N-1 only once
 * remaining drops BELOW N*1000). A zero-lateness fire landing exactly on the
 * boundary therefore showed the old digit, the fractional part was 0, and the
 * old `|| 1000` fallback scheduled a full extra second — so the next fire jumped
 * two digits. Overshooting by a couple of ms guarantees remaining < N*1000 at
 * every fire, so the digit always flips by exactly one; the chain still
 * self-corrects to a precise 1000ms cadence (regression: viewHelpers.test.ts).
 *
 * Aligning to the boundary (vs a fixed-phase 1s interval) keeps stray renders
 * (presence polls, engine events) from advancing the digit early, so the uneven
 * "long second, short second" alternation stays gone.
 * Past the end (remaining <= 0) → a full second; completion is the engine's job.
 */
const CLOCK_FLIP_OVERSHOOT_MS = 2
export function msToNextSecondBoundary(remainingMs: number): number {
	if (remainingMs <= 0) return 1000
	return (remainingMs % 1000) + CLOCK_FLIP_OVERSHOOT_MS
}

/**
 * The remaining milliseconds the panel displays — pure port of the view's
 * former private remainingMs(), with `now` injected so the rAF ring and the
 * second clock can both call it without reading Date.now themselves.
 * running → time left until endsAt (clamped at 0); paused/waiting (non-idle,
 * not running) → the snapshot's frozen remainingMs; idle → totalMs (full ring).
 */
export function resolveRemaining(snap: TimerSnapshot, totalMs: number, nowMs: number): number {
	if (snap.running && snap.endsAtMs !== null) {
		return Math.max(0, snap.endsAtMs - nowMs)
	}
	if (!snap.running && snap.phase !== 'idle' && snap.remainingMs !== null) {
		return snap.remainingMs
	}
	return totalMs // idle: full ring
}

/**
 * Which duration a waiting window edits: idle → the NEXT focus, any break →
 * THIS break. Shared by the clock's in-place editor commit and the center-wide
 * wheel gesture so the two can never drift (Task 5 carry: the ternary used to be
 * duplicated in clock.ts and timerView.editWhich).
 */
export function durationEditWhich(phase: Phase): 'focus' | 'break' {
	return phase === 'idle' ? 'focus' : 'break'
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

/** everything the dots row draws from: the row state plus the slot count */
export interface AppleRenderState {
	interval: number
	state: AppleRowState
}

/**
 * Skip-rebuild equality for the dots row — the dots counterpart of
 * twigRenderUnchanged (fix D1). The panel re-renders on every clock tick (1s)
 * AND every presence poll (default 3s); rebuilding the dots each time restarts
 * the 1.2s at-pulse CSS animation from 0%, so the pulse inherits the render
 * cadence instead of its own — the poll lands mid-second and splits one 1s gap
 * into two ~0.5s gaps, heard as "two slow blinks, two fast blinks" per 3s.
 * When the full render state is unchanged, the mounted dots and their running
 * pulse animation are kept as-is; any change rebuilds. null prev = first dots
 * frame (or return from twig, whose DOM replaced the dots) → always rebuild.
 */
export function appleRenderUnchanged(prev: AppleRenderState | null, next: AppleRenderState): boolean {
	if (prev === null) return false
	return (
		prev.interval === next.interval
		&& prev.state.filled === next.state.filled
		&& prev.state.pulsingIndex === next.state.pulsingIndex
	)
}

/**
 * Label of the interruption button — carries the running count so every click
 * gives visible feedback (the number also lands in the record's interruptions field).
 */
export function interruptButtonLabel(interruptions: number): string {
	return interruptions > 0 ? `Interrupted +1 (${interruptions})` : 'Interrupted +1'
}

/**
 * Signature of everything the button row's OUTPUT depends on: which buttons
 * exist, their labels, and which handler branch they take. Equal signature →
 * the row may keep its DOM nodes; rebuilding it per render would swallow any
 * click whose mousedown lands before the rebuild and mouseup after (the browser
 * only dispatches click when both land on the same element).
 *
 * Deliberately EXCLUDES the time-bearing values (endsAtMs, remainingMs value,
 * startedAtMs) and title/anchor/cycle counters — those change per tick or per
 * session without changing a single button. remainingMs enters only as
 * null-vs-set (waiting break vs running/paused), and durationEditable splits
 * the waiting break's "Start break" from a paused phase's "Resume".
 */
export function buttonsSignature(snap: TimerSnapshot, durationEditable: boolean): string {
	return [snap.phase, snap.running, snap.remainingMs !== null, durationEditable, snap.interruptions].join('|')
}

export type NoteKeyAction = 'submit' | 'skip' | 'ignore'

/**
 * Quick-note input key decision. IME composition keys MUST be ignored: with a
 * pinyin IME, Enter confirms the candidate list and Esc cancels it — acting on
 * those would submit half-typed pinyin (or collapse the row) and the append-only
 * log cannot be corrected afterwards. keyCode 229 is the legacy composition
 * signal for browsers that do not set isComposing.
 */
/**
 * Whether to offer the wrap-up note (design 2026-12-17 §3.2). Only a COMPLETED
 * focus asks — abandoned sessions are never interrogated (user ruling: the
 * ritual rewards completion, it does not question failure), breaks never ask,
 * and the toggle/logging gates apply. Pure so the policy is unit-testable
 * outside the obsidian glue (final-review Critical 1 lived in that seam).
 */
export function shouldOfferWrapUp(
	eventType: TimerEventType,
	s: { askWrapUpNote: boolean; enableLogging: boolean },
): boolean {
	return eventType === 'focus-completed' && s.askWrapUpNote && s.enableLogging
}

export function noteKeyAction(
	e: { key: string; isComposing: boolean; keyCode: number },
	text: string,
): NoteKeyAction {
	if (e.isComposing || e.keyCode === 229) return 'ignore'
	if (e.key === 'Enter') return text.trim() !== '' ? 'submit' : 'skip'
	if (e.key === 'Escape') return 'skip'
	return 'ignore'
}

// ---- storybook twig (panel cycle display, pure view model) ----

/** max fallen apples drawn under the twig; the rest surface as a "+N" label */
export const TWIG_FALLEN_CAP = 6

export interface TwigRowState {
	/** how many apples are filled (completed focuses in the current cycle) */
	filled: number
	/** index of the slot pulsing for the running focus, null when not focusing */
	pulsingIndex: number | null
	/** fallen apples actually drawn on the ground (capped at TWIG_FALLEN_CAP) */
	fallenDisplayed: number
	/** overflow beyond the cap, shown as "+N" (displayed + extra = true total) */
	fallenExtra: number
}

/**
 * twig row state: filled/pulsingIndex share appleRow's formulas exactly
 * (delegated so the two displays can never drift), plus the capped fallen
 * display for the ground under the twig.
 */
export function twigRow(interval: number, cycleIndex: number, cycleFallen: number, focusRunning: boolean): TwigRowState {
	const { filled, pulsingIndex } = appleRow(interval, cycleIndex, focusRunning)
	return {
		filled,
		pulsingIndex,
		fallenDisplayed: Math.min(cycleFallen, TWIG_FALLEN_CAP),
		fallenExtra: Math.max(0, cycleFallen - TWIG_FALLEN_CAP),
	}
}

export interface TwigLayout {
	/** x center of each apple slot, evenly spread across the twig */
	slotXs: number[]
	/** apple scale factor, stepped down as slots get denser */
	appleK: number
	viewBoxW: number
	viewBoxH: number
}

/**
 * Deterministic twig geometry for interval∈[2,8] (the settings slider's range):
 * slots evenly spread in [24,224] of a 248×78 viewBox, apple scale stepped down
 * (≤4→1, ≤6→0.85, else 0.7) so every apple's horizontal extents around its slot
 * center (−8k … +11k, from the shared apple builder's body and right leaf) stay
 * inside the viewBox — 8 slots never overflow.
 */
export function twigLayout(interval: number): TwigLayout {
	const minX = 24
	const maxX = 224
	const slotXs = Array.from({ length: interval }, (_, i) => minX + ((maxX - minX) * i) / (interval - 1))
	const appleK = interval <= 4 ? 1 : interval <= 6 ? 0.85 : 0.7
	return { slotXs, appleK, viewBoxW: 248, viewBoxH: 78 }
}

export interface TwigAnim {
	/** slot whose newly filled apple plays the pop animation, null = no pop */
	popSlot: number | null
	/** whether the newest fallen apple plays its drop animation */
	dropFallen: boolean
}

/**
 * Increment-only animation diff — the panel re-renders every second, so
 * animations must fire only when a count actually grows (otherwise the twig
 * flashes like a christmas tree on every tick). First frame (prev null) and
 * cycle resets (filled decreased) stay calm; unchanged state never replays.
 */
export function twigAnimDiff(
	prev: { filled: number; fallen: number } | null,
	next: { filled: number; fallen: number },
): TwigAnim {
	if (prev === null || next.filled < prev.filled) return { popSlot: null, dropFallen: false }
	return {
		popSlot: next.filled > prev.filled ? next.filled - 1 : null,
		dropFallen: next.fallen > prev.fallen,
	}
}

/** everything renderTwigDom draws from: the row state plus the slot count (layout) */
export interface TwigRenderState {
	interval: number
	state: TwigRowState
}

/**
 * Skip-rebuild equality for the panel twig (fix D1): the panel re-renders on
 * every engine event, clock tick and heartbeat — often several times within
 * one event loop. Rebuilding the SVG each time kills the increment-only pop /
 * drop animations milliseconds after they start. When the FULL render state
 * is unchanged (all four row fields + interval), the mounted SVG and its
 * in-flight animations are kept as-is; any change rebuilds and plays the diff.
 * TwigPrev{filled,fallen} alone is NOT enough — pulsingIndex (focus start/stop)
 * and interval (layout) changes must rebuild too. null prev = first twig frame
 * (or return from dots, whose DOM replaced the twig) → always rebuild.
 */
export function twigRenderUnchanged(prev: TwigRenderState | null, next: TwigRenderState): boolean {
	if (prev === null) return false
	return (
		prev.interval === next.interval
		&& prev.state.filled === next.state.filled
		&& prev.state.pulsingIndex === next.state.pulsingIndex
		&& prev.state.fallenDisplayed === next.state.fallenDisplayed
		&& prev.state.fallenExtra === next.state.fallenExtra
	)
}

// ---- peers section (presence) ----

/**
 * Structure gate for the peers cards (spec §8 R1): true when the ordered
 * structural projection — personId / name / phase / title / task per person —
 * differs, i.e. the cards must be rebuilt. Time-derived fields (remainingMs,
 * stale, lastSeen age, running, today, cycleIndex, device count) are updated
 * per second on the existing nodes and deliberately do NOT trigger a rebuild.
 * Field-by-field comparison (not a joined key) so a '|' inside a name or title
 * can never fake equality.
 *
 * The helper itself is an ORDERED projection (a pure reorder reads as a change).
 * Callers that want a pure stale/running-driven reorder to reach the in-place
 * path instead of rebuilding canonicalize BOTH lists by personId before calling
 * (peers.ts does exactly this); the tested implementation here stays unchanged.
 */
export function peerStructureChanged(prev: PersonView[], next: PersonView[]): boolean {
	if (prev.length !== next.length) return true
	for (let i = 0; i < prev.length; i++) {
		const a = prev[i]
		const b = next[i]
		if (
			a.personId !== b.personId
			|| a.name !== b.name
			|| a.phase !== b.phase
			|| (a.title ?? null) !== (b.title ?? null)
			|| (a.task ?? null) !== (b.task ?? null)
		) return true
	}
	return false
}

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

/**
 * apple-stats⑥: cap the warnings a stats block renders so a malformed block
 * (many unknown options / garbage lines) cannot flood the note. The tail
 * collapses to a single "and N more" line. Pure display helper — returns a
 * new array, never mutates the model's warnings.
 */
export function capWarnings(warnings: readonly string[], max = 3): string[] {
	if (warnings.length <= max) return [...warnings]
	return [...warnings.slice(0, max), `and ${warnings.length - max} more`]
}
