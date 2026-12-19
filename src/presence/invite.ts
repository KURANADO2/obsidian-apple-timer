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
import type { Phase, TimerSnapshot } from '../types'
import type { Settings } from '../settings'
import { toLocalStart, toRelayNow } from './clockOffset'

/**
 * The focus length an invite advertises: the NEXT focus, never the current
 * phase (final review I1 — a busy initiator in a break must not advertise
 * the break length). Override-aware, phase-independent (spec §6.4).
 */
export function nextFocusMs(snap: TimerSnapshot, focusMinutes: number): number {
	return snap.pendingFocusMs ?? focusMinutes * 60_000
}

/** hosting requires an uncommitted guest AND no active synced session —
 * symmetric for host and joiner: during a synced focus neither may start a
 * new invite (the single start timer and the row belong to the running
 * session; final review I3 + user discussion 2026-12-19) */
export function hostAllowed(phase: GuestState['phase'], syncedActive: boolean): boolean {
	return (phase === 'none' || phase === 'offered') && !syncedActive
}

/** a start timer firing after start + grace (e.g. machine sleep overshoot)
 * must lapse silently, never yield a session hours late (final review M4) */
export function syncStartTooLate(invite: InviteWire, nowLocalMs: number, offset: number | null): boolean {
	return toRelayNow(nowLocalMs, offset) > invite.startAtMs + INVITE_GRACE_MS
}

/**
 * The feature needs all three presence switches (§6.13): receiving invites
 * rides GET (watchPeers), broadcasting joined/synced rides POST
 * (broadcastMyPresence) — missing either produces ghost participants or a
 * blind initiator with no clock-offset samples.
 */
export function syncFeatureEnabled(s: Pick<Settings, 'enablePresence' | 'broadcastMyPresence' | 'watchPeers'>): boolean {
	return s.enablePresence && s.broadcastMyPresence && s.watchPeers
}

/** late-fire tolerance for the start timer (machine sleep overshoot, §6.9).
 * NOT an outbound window: invites stop broadcasting AT startAtMs — a dead
 * invite past the gathering instant serves no one (user testing issues 1/2) */
export const INVITE_GRACE_MS = 60_000
/** a cancelled marker rides broadcasts this long so polling peers see it (§6.9) */
export const CANCEL_CARRY_MS = 60_000
/** lead-time presets offered by the invite modal (§6.2); 30s is the propagation floor */
export const LEAD_PRESETS_MS: readonly number[] = [30_000, 60_000, 300_000, 600_000]
/** custom lead bounds in minutes (UX 1): floor keeps propagation margin */
export const CUSTOM_LEAD_MIN_MIN = 0.5
export const CUSTOM_LEAD_MAX_MIN = 120

/** custom lead input → ms; null when malformed or out of range (UX 1) */
export function parseCustomLead(raw: string): number | null {
	const trimmed = raw.trim()
	if (trimmed === '') return null
	const n = Number(trimmed)
	if (!Number.isFinite(n) || n < CUSTOM_LEAD_MIN_MIN || n > CUSTOM_LEAD_MAX_MIN) return null
	return Math.round(n * 60_000)
}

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
		// the invite dies AT the gathering instant: joining past T is impossible,
		// so riding it longer only shows dead offers / re-offers finished participants
		return relayNow < this.active.startAtMs ? this.active : undefined
	}

	/** the live (non-cancelled) invite — expiry is the caller's check via outbound/startAtMs */
	activeInvite(): InviteWire | null {
		return this.active !== null && this.active.cancelled !== true ? this.active : null
	}

	/** the invite still awaiting its gathering instant (§13.2.3): non-cancelled
	 * AND relayNow < startAtMs. activeInvite() alone is NOT this predicate — it
	 * keeps expired invites forever, so gating on it would lock hosting shut. */
	liveInvite(nowLocalMs: number, offset: number | null): InviteWire | null {
		const inv = this.activeInvite()
		if (inv === null) return null
		return toRelayNow(nowLocalMs, offset) < inv.startAtMs ? inv : null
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

export type InviteReleaseReason = 'inviter-left' | 'cancelled' | 'replaced' | 'expired' | 'revoked' | 'unreachable'

export interface GuestState {
	phase: 'none' | 'offered' | 'joined' | 'synced'
	invite: InviteWire | null
	inviterPersonId: string | null
	inviterName: string
	releaseReason: InviteReleaseReason | null
}

/** creation instant embedded in an invite id (`${personId}-${Date.now()}`);
 * unparseable ids sort oldest so a malformed id never wins a tie-break */
function inviteCreatedMs(inv: InviteWire): number {
	const n = Number(inv.id.slice(inv.id.lastIndexOf('-') + 1))
	return Number.isFinite(n) ? n : 0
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
			const inviterAll = slots.filter((x) => x.personId === this.s.inviterPersonId)
			const inviterSlots = inviterAll.filter(isFresh)
			const live = inviterSlots.some((x) => x.invite !== undefined && x.invite.id === committedId && x.invite.cancelled !== true)
			if (!live) {
				if (inviterAll.length === 0) {
					this.release('inviter-left')
				} else if (inviterSlots.length === 0) {
					// every slot of the inviter is stale: a network blip, not a
					// departure — honest wording, no grace (spec §13.1.3)
					this.release('unreachable')
				} else if (relayNow < this.s.invite.startAtMs) {
					// pre-gathering: invite gone/changed/cancelled is restart or
					// supersede evidence — release the commitment
					let reason: InviteReleaseReason
					if (inviterSlots.some((x) => x.invite?.id === committedId && x.invite.cancelled === true)) reason = 'cancelled'
					else if (inviterSlots.some((x) => x.invite !== undefined)) reason = 'replaced'
					else reason = 'revoked'
					this.release(reason)
				}
				// at/after T the invite expires NORMALLY (it stops broadcasting at
				// the gathering instant): a synced session runs on, a joined guest
				// waits for its local timer — neither is a release (user issue 2)
			}
		}

		// 2. offer selection while uncommitted (none/offered) — latest seenAt wins
		if (this.s.phase === 'none' || this.s.phase === 'offered') {
			if (!opts.receiveInvites) {
				if (this.s.phase === 'offered') this.clearOffer()
				return
			}
			// two-stage pick (§13.2.4): within one person the newer-CREATED invite
			// wins (two devices' POST phases drift; seenAt would flip-flop the row),
			// across persons the newest seenAt wins (pinned v1 semantics)
			const byPerson = new Map<string, SlotEntry>()
			for (const slot of slots) {
				if (slot.personId === myPersonId || !isFresh(slot)) continue
				const inv = slot.invite
				if (inv === undefined || inv.cancelled === true) continue
				if (relayNow >= inv.startAtMs) continue
				if (inv.id === this.ignoredId) continue
				const cur = byPerson.get(slot.personId)
				if (cur === undefined) {
					byPerson.set(slot.personId, slot)
					continue
				}
				const ca = inviteCreatedMs(inv)
				const cb = inviteCreatedMs(cur.invite!)
				if (ca > cb || (ca === cb && slot.seenAt > cur.seenAt)) byPerson.set(slot.personId, slot)
			}
			let best: SlotEntry | null = null
			for (const slot of byPerson.values()) {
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
		if (this.s.phase === 'joined') {
			// leaving is an explicit "not now" for THIS invite: suppress re-offer
			// of the same id (same mechanism as ignore), else the next fresh
			// snapshot re-picks the still-live invite and nags ~1s after Leave
			if (this.s.invite !== null) this.ignoredId = this.s.invite.id
			this.release(null)
		}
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

/** the slim row's display model (design §5.4) — pure assembly, no side effects */
export interface InviteRowModel {
	kind: 'offer' | 'joined' | 'host' | 'synced' | 'released'
	inviteId: string
	inviterName: string
	/** ms to the local gathering instant, clamped ≥ 0; 0 for synced/released */
	remainingMs: number
	focusMs: number
	joinerCount: number
	participantCount: number
	/** names of the OTHER synced participants, deduped by person, sorted (UX 2) */
	participantNames: string[]
	canJoin: boolean
	/** current session's remaining ms when the receiver is busy — the informed-consent cost */
	costWarningMs: number | null
	/** what yielding actually does: focus → fallen record, break → skipped, no record (I4) */
	costWarningKind: 'focus' | 'break' | null
	releaseReason: InviteReleaseReason | null
	joinedOnOtherDevice: boolean
}

/**
 * Priority: synced > host > released > joined > other-device-joined > offer.
 * (Hosting and joining simultaneously is a rare edge; the user's own initiative
 * wins the row — designer call, spec silent. A released banner must never mask
 * my own fresh host row: the 10s banner would hide my Cancel button — §13.2.2.)
 */
export function buildInviteRowModel(input: {
	host: InviteHost | null
	guest: InviteGuest
	slots: readonly SlotEntry[]
	myPersonId: string
	enginePhase: Phase
	engineRemainingMs: number
	nowLocalMs: number
	offset: number | null
	pollIntervalMs: number
	featureEnabled: boolean
	/** this device's own slot id — its residual joined broadcast is not "another device" (I2) */
	mySlotId: string
	/** the synced session this device is running (host or joiner), from main */
	syncedInviteId: string | null
}): InviteRowModel | null {
	if (!input.featureEnabled) return null
	const { host, guest, slots, myPersonId, nowLocalMs, offset, pollIntervalMs } = input
	const relayNow = toRelayNow(nowLocalMs, offset)
	const threshold = staleThresholdMs(pollIntervalMs)
	const isFresh = (s: SlotEntry): boolean => slotAgeMs(s.seenAt, s.relayNow, s.localArrivalMs, nowLocalMs) <= threshold
	const gs = guest.state
	const base = {
		joinerCount: 0,
		participantCount: 0,
		participantNames: [] as string[],
		canJoin: false,
		costWarningMs: null as number | null,
		costWarningKind: null as 'focus' | 'break' | null,
		releaseReason: null as InviteReleaseReason | null,
		joinedOnOtherDevice: false,
	}

	// synced session in progress — host AND joiner see the same "focusing
	// together" row (the host's invite is dead at T, its countdown must not linger)
	const syncedId = input.syncedInviteId ?? (gs.phase === 'synced' ? gs.invite?.id ?? null : null)
	if (syncedId !== null) {
		const persons = new Set<string>([myPersonId])
		const nameByPerson = new Map<string, string>()
		for (const s of slots) {
			if (s.synced !== syncedId || !isFresh(s)) continue
			persons.add(s.personId)
			if (s.personId !== myPersonId && !nameByPerson.has(s.personId)) nameByPerson.set(s.personId, s.name)
		}
		// focusMs must come from the invite this device is synced WITH — a
		// bystander offer lingering in the guest state must not leak its length
		const ownInv = gs.phase === 'synced' && gs.invite?.id === syncedId
			? gs.invite
			: host?.activeInvite()?.id === syncedId ? host.activeInvite() : null
		const focusMs = ownInv?.focusMs ?? 0
		return { ...base, kind: 'synced', inviteId: syncedId, inviterName: gs.phase === 'synced' ? gs.inviterName : '', remainingMs: 0, focusMs, participantCount: persons.size, participantNames: [...nameByPerson.values()].sort() }
	}

	const hostInv = host?.activeInvite() ?? null
	if (host !== null && hostInv !== null && relayNow < hostInv.startAtMs) {
		return {
			...base,
			kind: 'host',
			inviteId: hostInv.id,
			inviterName: '',
			remainingMs: Math.max(0, toLocalStart(hostInv.startAtMs, offset) - nowLocalMs),
			focusMs: hostInv.focusMs,
			joinerCount: host.joinedCount(slots, nowLocalMs, pollIntervalMs),
		}
	}

	if (gs.releaseReason !== null) {
		return { ...base, kind: 'released', inviteId: '', inviterName: '', remainingMs: 0, focusMs: 0, releaseReason: gs.releaseReason }
	}

	if (gs.phase === 'joined' && gs.invite !== null) {
		return {
			...base,
			kind: 'joined',
			inviteId: gs.invite.id,
			inviterName: gs.inviterName,
			remainingMs: Math.max(0, toLocalStart(gs.invite.startAtMs, offset) - nowLocalMs),
			focusMs: gs.invite.focusMs,
		}
	}

	// another device of mine joined — this device shows the state but never starts.
	// Applies while locally uncommitted (none OR offered): the offer is usually
	// still on screen when the other device's join arrives (GUI S7). The joined
	// invite must still be LIVE in the room — a residual slot joined to a dead
	// invite must not block the local offer (GUI S8)
	if (gs.phase === 'none' || gs.phase === 'offered') {
		const mine = slots.find((s) => s.personId === myPersonId && s.slotId !== input.mySlotId && s.joined !== undefined && isFresh(s))
		const inviterSlot = mine?.joined !== undefined ? slots.find((s) => s.invite?.id === mine.joined) : undefined
		if (mine !== undefined && mine.joined !== undefined && inviterSlot !== undefined) {
			const inv = inviterSlot.invite
			return {
				...base,
				kind: 'joined',
				inviteId: mine.joined,
				inviterName: inviterSlot.name,
				remainingMs: inv !== undefined ? Math.max(0, toLocalStart(inv.startAtMs, offset) - nowLocalMs) : 0,
				focusMs: inv?.focusMs ?? 0,
				joinedOnOtherDevice: true,
			}
		}
	}

	if (gs.phase === 'offered' && gs.invite !== null) {
		const localStart = toLocalStart(gs.invite.startAtMs, offset)
		return {
			...base,
			kind: 'offer',
			inviteId: gs.invite.id,
			inviterName: gs.inviterName,
			remainingMs: Math.max(0, localStart - nowLocalMs),
			focusMs: gs.invite.focusMs,
			canJoin: localStart > nowLocalMs,
			costWarningMs: input.enginePhase !== 'idle' ? input.engineRemainingMs : null,
			costWarningKind: input.enginePhase === 'idle' ? null : input.enginePhase === 'focus' ? 'focus' : 'break',
		}
	}

	return null
}