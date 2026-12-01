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
