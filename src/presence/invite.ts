/**
 * Synchronized-focus invite state machines (sync-focus design 2026-12-18).
 * Pure logic — zero obsidian imports, zero Date.now(): every instant arrives
 * as a parameter so tests drive fake time.
 *
 * All deadline comparisons run on the RELAY clock (toRelayNow), so initiator
 * and joiners judge expiry against the same time base (§6.5).
 */
import type { InviteWire } from './protocol'
import { slotAgeMs, staleThresholdMs } from './protocol'
import type { SlotEntry } from './peerStore'
import { toRelayNow } from './clockOffset'

/** an invite keeps riding broadcasts this long past its start instant (§6.9) */
export const INVITE_GRACE_MS = 60_000
/** a cancelled marker rides broadcasts this long so polling peers see it (§6.9) */
export const CANCEL_CARRY_MS = 60_000
/** lead-time presets offered by the invite modal (§6.2); 30s is the propagation floor */
export const LEAD_PRESETS_MS: readonly number[] = [30_000, 60_000, 300_000, 600_000]

/**
 * Initiator side (§6.9): one active invite per person. create supersedes any
 * previous invite (including an in-flight cancel marker); cancel broadcasts a
 * cancelled marker for CANCEL_CARRY_MS; expiry is startAtMs + INVITE_GRACE_MS
 * on the relay clock.
 */
export class InviteHost {
	private active: InviteWire | null = null
	private cancelCarryUntilRelayMs: number | null = null

	constructor(private readonly myPersonId: string) {}

	create(opts: { leadMs: number; focusMs: number; nowLocalMs: number; offset: number | null }): InviteWire {
		const invite: InviteWire = {
			id: `${this.myPersonId}-${opts.nowLocalMs}`,
			startAtMs: toRelayNow(opts.nowLocalMs, opts.offset) + opts.leadMs,
			focusMs: opts.focusMs,
		}
		this.active = invite
		this.cancelCarryUntilRelayMs = null
		return invite
	}

	cancel(nowLocalMs: number, offset: number | null): void {
		if (this.active === null) return
		this.active = { ...this.active, cancelled: true }
		this.cancelCarryUntilRelayMs = toRelayNow(nowLocalMs, offset) + CANCEL_CARRY_MS
	}

	/** the invite to broadcast right now, or undefined (expired / carry over / none) */
	outbound(nowLocalMs: number, offset: number | null): InviteWire | undefined {
		if (this.active === null) return undefined
		const relayNow = toRelayNow(nowLocalMs, offset)
		if (this.active.cancelled === true) {
			return this.cancelCarryUntilRelayMs !== null && relayNow <= this.cancelCarryUntilRelayMs
				? this.active
				: undefined
		}
		return relayNow <= this.active.startAtMs + INVITE_GRACE_MS ? this.active : undefined
	}

	/** the live (non-cancelled) invite — expiry is the caller's check via outbound/startAtMs */
	activeInvite(): InviteWire | null {
		return this.active !== null && this.active.cancelled !== true ? this.active : null
	}

	/** distinct non-stale persons joined to the active invite, excluding myself (§6.6) */
	joinedCount(slots: readonly SlotEntry[], nowLocalMs: number, pollIntervalMs: number): number {
		const active = this.activeInvite()
		if (active === null) return 0
		const threshold = staleThresholdMs(pollIntervalMs)
		const persons = new Set<string>()
		for (const slot of slots) {
			if (slot.personId === this.myPersonId) continue
			if (slot.joined !== active.id) continue
			if (slotAgeMs(slot.seenAt, slot.relayNow, slot.localArrivalMs, nowLocalMs) > threshold) continue
			persons.add(slot.personId)
		}
		return persons.size
	}
}