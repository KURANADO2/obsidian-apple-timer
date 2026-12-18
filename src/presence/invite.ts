/**
 * Synchronized-focus invite state machines (sync-focus design 2026-12-18).
 * Pure logic — zero obsidian imports, zero Date.now(): every instant arrives
 * as a parameter so tests drive fake time.
 *
 * All deadline comparisons run on the RELAY clock (toRelayNow), so initiator
 * and joiners judge expiry against the same time base (§6.5).
 */
import type { InviteWire, OutboundSync } from './protocol'
import { slotAgeMs, staleThresholdMs } from './protocol'
import type { SlotEntry } from './peerStore'
import type { Phase } from '../types'
import { toLocalStart, toRelayNow } from './clockOffset'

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

export type InviteReleaseReason = 'inviter-left' | 'cancelled' | 'replaced' | 'expired'

export interface GuestState {
	phase: 'none' | 'offered' | 'joined' | 'synced'
	invite: InviteWire | null
	inviterPersonId: string | null
	inviterName: string
	releaseReason: InviteReleaseReason | null
}

/**
 * Receiver side (§6.9). Release only on POSITIVE evidence from a fresh room
 * snapshot — the glue calls onRoom only on fresh GETs, so own-network-down
 * keeps the commitment (anti-goal 5: start locally at T regardless).
 * A joined commitment outranks any new offer; ignore suppresses one invite id.
 */
export class InviteGuest {
	private s: GuestState = { phase: 'none', invite: null, inviterPersonId: null, inviterName: '', releaseReason: null }
	private ignoredId: string | null = null

	get state(): GuestState {
		return this.s
	}

	onRoom(
		slots: readonly SlotEntry[],
		myPersonId: string,
		nowLocalMs: number,
		opts: { pollIntervalMs: number; offset: number | null; receiveInvites: boolean }
	): void {
		const threshold = staleThresholdMs(opts.pollIntervalMs)
		const relayNow = toRelayNow(nowLocalMs, opts.offset)
		const isFresh = (slot: SlotEntry): boolean =>
			slotAgeMs(slot.seenAt, slot.relayNow, slot.localArrivalMs, nowLocalMs) <= threshold

		// 1. release detection while committed — aggregate across ALL the
		// inviter's fresh slots (their other devices never carry the invite)
		if ((this.s.phase === 'joined' || this.s.phase === 'synced') && this.s.invite !== null && this.s.inviterPersonId !== null) {
			const committedId = this.s.invite.id
			const inviterSlots = slots.filter((x) => x.personId === this.s.inviterPersonId && isFresh(x))
			const live = inviterSlots.some((x) => x.invite !== undefined && x.invite.id === committedId && x.invite.cancelled !== true)
			if (!live) {
				let reason: InviteReleaseReason
				if (inviterSlots.length === 0) reason = 'inviter-left'
				else if (inviterSlots.some((x) => x.invite?.id === committedId && x.invite.cancelled === true)) reason = 'cancelled'
				else if (inviterSlots.some((x) => x.invite !== undefined)) reason = 'replaced'
				else reason = 'inviter-left'
				this.release(reason)
			}
		}

		// 2. offer selection while uncommitted (none/offered) — latest seenAt wins
		if (this.s.phase === 'none' || this.s.phase === 'offered') {
			if (!opts.receiveInvites) {
				if (this.s.phase === 'offered') this.clearOffer()
				return
			}
			let best: SlotEntry | null = null
			for (const slot of slots) {
				if (slot.personId === myPersonId || !isFresh(slot)) continue
				const inv = slot.invite
				if (inv === undefined || inv.cancelled === true) continue
				if (relayNow > inv.startAtMs + INVITE_GRACE_MS) continue
				if (inv.id === this.ignoredId) continue
				if (best === null || slot.seenAt > best.seenAt) best = slot
			}
			if (best !== null && best.invite !== undefined) {
				this.s = {
					phase: 'offered',
					invite: best.invite,
					inviterPersonId: best.personId,
					inviterName: best.name,
					releaseReason: this.s.releaseReason,
				}
			} else if (this.s.phase === 'offered') {
				this.clearOffer()
			}
		}
	}

	/** explicit consent — only while offered and the local start is still future */
	join(nowLocalMs: number, offset: number | null): boolean {
		if (this.s.phase !== 'offered' || this.s.invite === null) return false
		if (toLocalStart(this.s.invite.startAtMs, offset) <= nowLocalMs) {
			this.clearOffer()
			return false
		}
		this.s = { ...this.s, phase: 'joined' }
		return true
	}

	leave(): void {
		if (this.s.phase === 'joined') this.release(null)
	}

	ignore(): void {
		if (this.s.phase !== 'offered' || this.s.invite === null) return
		this.ignoredId = this.s.invite.id
		this.clearOffer()
	}

	markSynced(): void {
		if (this.s.phase === 'joined') this.s = { ...this.s, phase: 'synced' }
	}

	endSynced(): void {
		if (this.s.phase === 'synced') this.release(null)
	}

	outbound(): OutboundSync {
		if (this.s.invite === null) return {}
		if (this.s.phase === 'joined') return { joined: this.s.invite.id }
		if (this.s.phase === 'synced') return { synced: this.s.invite.id }
		return {}
	}

	localStartMs(offset: number | null): number | null {
		if ((this.s.phase === 'joined' || this.s.phase === 'synced') && this.s.invite !== null) {
			return toLocalStart(this.s.invite.startAtMs, offset)
		}
		return null
	}

	/** glue hides the released row after ~10s (Task 10 §6) */
	clearRelease(): void {
		this.s = { ...this.s, releaseReason: null }
	}

	private release(reason: InviteReleaseReason | null): void {
		this.s = { phase: 'none', invite: null, inviterPersonId: null, inviterName: '', releaseReason: reason }
	}

	private clearOffer(): void {
		this.s = { ...this.s, phase: 'none', invite: null, inviterPersonId: null, inviterName: '' }
	}
}

/**
 * What the gathering instant does to the current phase (§6.10, Review Focus 5):
 * a running/paused focus is abandoned (fallen record via the existing event
 * path), a break is skipped WITHOUT the inherited auto-start, idle starts directly.
 */
export function yieldAction(phase: Phase): 'abandon' | 'skip-break' | 'start' {
	if (phase === 'focus') return 'abandon'
	if (phase === 'shortBreak' || phase === 'longBreak') return 'skip-break'
	return 'start'
}