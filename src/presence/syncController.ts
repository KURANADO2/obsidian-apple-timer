/**
 * Sync-focus orchestration controller (P3 extraction, spec 2026-12-19).
 * Pure logic — zero obsidian imports, zero direct Date.now()/window: every
 * instant and timer arrives through the injected clock, every side effect
 * through injected callbacks. Owns the host/guest commitment state, the single
 * gathering start timer (ownership rules), the released-banner timer, and the
 * synced marker. main.ts constructs it at field-declaration time with lazy
 * deps closures and keeps only wiring + obsidian adapters.
 *
 * Behavior is preserved verbatim from the former main.ts glue; the behavior
 * inventory (spec §7) is pinned by tests/syncController.test.ts. Three
 * out-of-scope defects are pinned as-is (B1 join-guard predicate, E5 released
 * banner priority) — see the registry pointers in those tests.
 */
import { InviteGuest, InviteHost, buildInviteRowModel, hostAllowed, nextFocusMs, syncFeatureEnabled, syncStartTooLate, yieldAction, type InviteRowModel } from './invite'
import { estimateOffset, toLocalStart } from './clockOffset'
import { buildSlotId, type InviteWire, type OutboundSync } from './protocol'
import type { SlotEntry } from './peerStore'
import type { PresenceClock } from './client'
import type { Settings } from '../settings'
import type { Anchor, TimerEvent, TimerSnapshot } from '../types'

/** the narrow engine surface the controller may touch (TimerEngine satisfies it structurally) */
export interface SyncEnginePort {
	getSnapshot(): TimerSnapshot
	abandon(): void
	skipBreak(autoStart: boolean): void
	editPendingDuration(ms: number): void
	startFocus(opts: { title?: string; anchor?: Anchor | null }): void
}

export interface SyncFocusDeps {
	clock: PresenceClock
	engine: SyncEnginePort
	unlockSound(): void
	getSettings(): Settings
	getIdentity(): { personId: string; deviceSuffix: string }
	getSlots(): readonly SlotEntry[]
	notifyPresence(): void
	refreshUI(): void
}

export class SyncFocusController {
	// ---- sync-focus state (memory-only, restart = leave; spec §7 G3) ----
	private inviteHost: InviteHost | null = null
	private inviteGuest = new InviteGuest()
	private syncOffset: number | null = null
	private syncStartTimerId: number | null = null
	private syncTimerInviteId: string | null = null
	private syncedInviteId: string | null = null
	private syncReleaseTimerId: number | null = null

	constructor(private deps: SyncFocusDeps) {}

	/** openInviteModal's refusal decision (Notice copy stays in main): feature
	 * gate first, then the symmetric hostAllowed gate (joined/synced owns the row) */
	hostRefusal(): 'feature-off' | 'busy' | null {
		if (!syncFeatureEnabled(this.deps.getSettings())) return 'feature-off'
		if (!hostAllowed(this.inviteGuest.state.phase, this.syncedInviteId !== null)) return 'busy'
		return null
	}

	/** sync-focus outbound: host invite WRAPPED (not spread) + guest joined/synced
	 * + the shared synced marker (initiator and joiner alike) */
	outbound(): OutboundSync {
		const invite = this.inviteHost?.outbound(this.deps.clock.now(), this.syncOffset)
		return {
			...(invite !== undefined ? { invite } : {}),
			...this.inviteGuest.outbound(),
			...(this.syncedInviteId !== null ? { synced: this.syncedInviteId } : {}),
		}
	}

	/** the slim invite row's display model (getSyncInvite replacement) */
	rowModel(): InviteRowModel | null {
		const snap = this.deps.engine.getSnapshot()
		const now = this.deps.clock.now()
		const remainingMs = snap.running && snap.endsAtMs !== null
			? Math.max(0, snap.endsAtMs - now)
			: snap.remainingMs ?? 0
		const s = this.deps.getSettings()
		const { personId, deviceSuffix } = this.deps.getIdentity()
		return buildInviteRowModel({
			host: this.inviteHost,
			guest: this.inviteGuest,
			slots: this.deps.getSlots(),
			myPersonId: personId,
			enginePhase: snap.phase,
			engineRemainingMs: remainingMs,
			nowLocalMs: now,
			offset: this.syncOffset,
			pollIntervalMs: s.pollIntervalSec * 1000,
			featureEnabled: syncFeatureEnabled(s),
			mySlotId: buildSlotId(personId, deviceSuffix),
			syncedInviteId: this.syncedInviteId,
		})
	}

	/** create a host invite and arm my own gathering timer (the initiator is a
	 * participant too — same yield-at-T path). focusMs is the NEXT focus length. */
	hostInvite(leadMs: number): void {
		const { personId } = this.deps.getIdentity()
		if (this.inviteHost === null) this.inviteHost = new InviteHost(personId)
		const invite = this.inviteHost.create({
			leadMs,
			// the NEXT focus length, never the current phase's (final review I1)
			focusMs: nextFocusMs(this.deps.engine.getSnapshot(), this.deps.getSettings().focusMinutes),
			nowLocalMs: this.deps.clock.now(),
			offset: this.syncOffset,
		})
		this.scheduleSyncStart(toLocalStart(invite.startAtMs, this.syncOffset), invite)
		this.deps.notifyPresence()
		this.deps.refreshUI()
	}

	/** the single gathering start timer — clear any prior owner first (ownership rule) */
	private scheduleSyncStart(localStartMs: number, invite: InviteWire): void {
		this.clearSyncTimer()
		this.syncTimerInviteId = invite.id
		const delay = Math.max(0, localStartMs - this.deps.clock.now())
		this.syncStartTimerId = this.deps.clock.setTimer(() => {
			this.syncStartTimerId = null
			this.syncTimerInviteId = null
			this.handleSyncStart(invite)
		}, delay)
	}

	private clearSyncTimer(): void {
		if (this.syncStartTimerId !== null) {
			this.deps.clock.clearTimer(this.syncStartTimerId)
			this.syncStartTimerId = null
		}
		this.syncTimerInviteId = null
	}

	/** gathering instant: yield the current session, then start the synced focus.
	 * Never checks relay reachability — the commitment is local (anti-goal 5). */
	private handleSyncStart(invite: InviteWire): void {
		// machine sleep can overshoot the gathering instant by hours — a stale
		// commitment lapses silently, never yields a session late (M4 regrade)
		if (syncStartTooLate(invite, this.deps.clock.now(), this.syncOffset)) {
			this.inviteGuest.leave()
			this.inviteGuest.endSynced()
			this.syncedInviteId = null
			this.deps.refreshUI()
			return
		}
		this.deps.unlockSound()
		const action = yieldAction(this.deps.engine.getSnapshot().phase)
		if (action === 'abandon') this.deps.engine.abandon()
		else if (action === 'skip-break') this.deps.engine.skipBreak(false)
		this.deps.engine.editPendingDuration(invite.focusMs)
		this.deps.engine.startFocus({ title: '', anchor: null })
		if (this.inviteGuest.state.phase === 'joined' && this.inviteGuest.state.invite?.id === invite.id) {
			this.inviteGuest.markSynced()
		}
		this.syncedInviteId = invite.id
		this.deps.notifyPresence()
		this.deps.refreshUI()
	}

	/** the four row actions (join/leave/ignore/cancel) — verbatim from the former
	 * syncInviteAction, including the single-timer ownership rules */
	action(a: 'join' | 'leave' | 'ignore' | 'cancel'): void {
		const now = this.deps.clock.now()
		if (a === 'join') {
			// join guard (§13.2.3): a live host invite owns the single start timer;
			// in the clock-drift window the host row is gone but the timer is not —
			// joining then would swap my own gathering for someone else's
			if (this.inviteHost?.liveInvite(now, this.syncOffset) != null) {
				this.deps.refreshUI()
				return
			}
			if (this.inviteGuest.join(now, this.syncOffset)) {
				const local = this.inviteGuest.localStartMs(this.syncOffset)
				const inv = this.inviteGuest.state.invite
				if (local !== null && inv !== null) this.scheduleSyncStart(local, inv)
				this.deps.notifyPresence()
			}
		} else if (a === 'leave') {
			const invId = this.inviteGuest.state.invite?.id ?? null
			this.inviteGuest.leave()
			// mid-session Leave (synced row, host or joiner): exit the group but
			// keep the running focus — drop the synced marker so peers stop counting me
			this.inviteGuest.endSynced()
			this.syncedInviteId = null
			if (this.syncTimerInviteId === invId) this.clearSyncTimer()
			this.deps.notifyPresence()
		} else if (a === 'ignore') {
			this.inviteGuest.ignore()
		} else {
			// cancel clears only the HOST's own timer — a guest commitment's
			// timer must survive (final review I3, ownership rule)
			const hostInvId = this.inviteHost?.activeInvite()?.id ?? null
			this.inviteHost?.cancel(now, this.syncOffset)
			if (this.syncTimerInviteId === hostInvId) this.clearSyncTimer()
			this.deps.notifyPresence()
		}
		this.deps.refreshUI()
	}

	/** called by main AFTER upsertSlots on every fresh room: clock-offset sample,
	 * guest state advance, release detection (own-timer ownership), banner timer.
	 * Own network down = no onRoom = commitment kept (§6.11). */
	onRoom(relayNow: number): void {
		const now = this.deps.clock.now()
		// sync-focus: clock-offset sample on every FRESH room
		this.syncOffset = estimateOffset(now, relayNow) ?? this.syncOffset
		const guestBefore = this.inviteGuest.state.phase
		const guestInviteId = this.inviteGuest.state.invite?.id ?? null
		const s = this.deps.getSettings()
		this.inviteGuest.onRoom(this.deps.getSlots(), this.deps.getIdentity().personId, now, {
			pollIntervalMs: s.pollIntervalSec * 1000,
			offset: this.syncOffset,
			receiveInvites: s.receiveInvites,
		})
		if ((guestBefore === 'joined' || guestBefore === 'synced') && this.inviteGuest.state.phase === 'none') {
			// released by positive evidence — drop only the guest's own timer
			if (this.syncTimerInviteId === guestInviteId) this.clearSyncTimer()
			if (guestBefore === 'synced' && this.syncedInviteId === guestInviteId) this.syncedInviteId = null
		}
		if (this.inviteGuest.state.releaseReason !== null && this.syncReleaseTimerId === null) {
			this.syncReleaseTimerId = this.deps.clock.setTimer(() => {
				this.syncReleaseTimerId = null
				this.inviteGuest.clearRelease()
				this.deps.refreshUI()
			}, 10_000)
		}
	}

	/** the synced session ending (done or abandoned) clears the marker so the row
	 * falls back and peers stop counting me as synced (main's third engine.on) */
	onEngineEvent(event: TimerEvent): void {
		if ((event.type === 'focus-completed' || event.type === 'focus-abandoned') && this.syncedInviteId !== null) {
			this.syncedInviteId = null
			this.inviteGuest.endSynced()
			this.deps.notifyPresence()
		}
	}

	/** settings saved: commitments survive while the feature is enabled; a disabled
	 * feature releases everything — no orphan timers, no ghost broadcasts (§6.13).
	 * No self notify/refresh (main's saveSettings tail refreshes). */
	onSettingsSaved(): void {
		if (!syncFeatureEnabled(this.deps.getSettings())) {
			this.clearSyncTimer()
			this.inviteHost = null
			this.inviteGuest.leave()
			// leave() is a no-op on synced — without endSynced the guest would
			// broadcast a ghost synced marker forever (final review M1 regrade)
			this.inviteGuest.endSynced()
			this.syncedInviteId = null
		}
	}

	/** plugin unload: drop both timers, no notifications */
	dispose(): void {
		this.clearSyncTimer()
		if (this.syncReleaseTimerId !== null) {
			this.deps.clock.clearTimer(this.syncReleaseTimerId)
			this.syncReleaseTimerId = null
		}
	}
}