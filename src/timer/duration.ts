/**
 * Pure duration helpers for the ring-clock one-shot override (design 2026-12-14).
 * Zero obsidian imports — vitest-covered. The slider spec lives here (moved out
 * of settings.ts) so pure modules can clamp without importing the settings tab.
 */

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

/**
 * Parse the inline clock editor's text into milliseconds.
 * Accepts `MM:SS` (minutes 1–3 digits, seconds 00–59, minutes not capped at 60 —
 * matches formatClock) or a bare number meaning minutes (decimals allowed).
 * Non-positive results and invalid shapes return null.
 */
export function parseDurationInput(text: string): number | null {
	const t = text.trim()
	const clock = /^(\d{1,3}):([0-5]\d)$/.exec(t)
	if (clock) {
		const ms = (Number(clock[1]) * 60 + Number(clock[2])) * 1000
		return ms > 0 ? ms : null
	}
	if (/^\d+(\.\d+)?$/.test(t)) {
		const ms = Number(t) * 60_000
		return ms > 0 ? ms : null
	}
	return null
}

/** clamp to the slider bounds, converted from the active unit to milliseconds */
export function clampDurationMs(ms: number, which: 'focus' | 'break', secondsMode: boolean): number {
	const spec = durationSliderSpec(secondsMode, which)
	const unitMs = secondsMode ? 1000 : 60_000
	return Math.min(spec.max * unitMs, Math.max(spec.min * unitMs, ms))
}

/**
 * Trackpad-safe wheel accumulation: small deltas pile up until they cross the
 * threshold, then carry the remainder. Positive steps = scrolled down.
 */
export function wheelSteps(acc: number, deltaY: number, threshold = 100): { acc: number; steps: number } {
	const total = acc + deltaY
	const steps = Math.trunc(total / threshold)
	return { acc: total - steps * threshold, steps }
}

/** one wheel notch in milliseconds — follows the slider step in the active unit */
export function durationStepMs(which: 'focus' | 'break', secondsMode: boolean): number {
	return durationSliderSpec(secondsMode, which).step * (secondsMode ? 1000 : 60_000)
}