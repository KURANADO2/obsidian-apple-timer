/**
 * Pure helpers for repeating the alert sound (spec 2026-12-09 §6–§7).
 * Rounds are pre-scheduled on the WebAudio clock — never chain them with
 * setTimeout: Chromium throttles JS timers in hidden/minimized windows.
 */

export const REPEAT_MIN = 1
export const REPEAT_MAX = 5
export const GAP_MIN_SEC = 0.2
export const GAP_MAX_SEC = 2
export const DEFAULT_GAP_SEC = 0.5

/** sanitize the persisted repeat count: legacy data may miss the field entirely */
export function clampRepeat(n: number): number {
	if (!Number.isFinite(n)) return REPEAT_MIN
	return Math.min(REPEAT_MAX, Math.max(REPEAT_MIN, Math.round(n)))
}

/** sanitize the persisted gap (seconds): legacy data may miss the field entirely */
export function clampGap(n: number): number {
	if (!Number.isFinite(n)) return DEFAULT_GAP_SEC
	return Math.min(GAP_MAX_SEC, Math.max(GAP_MIN_SEC, n))
}

/** end time of the longest tone in a recipe: max(start + attack + decay) */
export function maxToneEnd(
	specs: readonly { start: number; attack: number; decay: number }[]
): number {
	let max = 0
	for (const s of specs) {
		const end = s.start + s.attack + s.decay
		if (end > max) max = end
	}
	return max
}

/** start offset of each round: [0, d+g, 2(d+g), …], count clamped to [REPEAT_MIN, REPEAT_MAX] */
export function repeatOffsets(durationSec: number, gapSec: number, count: number): number[] {
	const n = clampRepeat(count)
	const period = durationSec + gapSec
	return Array.from({ length: n }, (_, i) => i * period)
}
