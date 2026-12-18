/**
 * Clock-offset math for synchronized focus (sync-focus design §6.5).
 *
 * `startAtMs` on the wire is ALWAYS on the relay clock. Every device —
 * initiator and joiner alike — converts with the same formulas:
 *   offset = localNow − relayNow   (local ahead → positive)
 *   local start = startAtMs + offset
 *   relay now   = localMs − offset
 * A skew beyond 24h is treated as a broken sample (null) and the caller
 * falls back to the raw local clock. Zero obsidian imports — pure TDD module.
 */

/** samples beyond this skew are rejected as anomalous (24h) */
export const OFFSET_CLAMP_MS = 86_400_000

/** offset = local − relay; null when the skew exceeds the clamp */
export function estimateOffset(localArrivalMs: number, relayNow: number): number | null {
	const offset = localArrivalMs - relayNow
	if (Math.abs(offset) > OFFSET_CLAMP_MS) return null
	return offset
}

/** relay-clock start instant → this device's local clock (local ahead → later local reading) */
export function toLocalStart(startAtMs: number, offset: number | null): number {
	return offset === null ? startAtMs : startAtMs + offset
}

/** this device's local instant → the relay clock (offset null → raw value) */
export function toRelayNow(localMs: number, offset: number | null): number {
	return offset === null ? localMs : localMs - offset
}