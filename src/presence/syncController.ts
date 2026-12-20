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
import { InviteGuest, InviteHost, buildInviteRowModel, hostAllowed, syncFeatureEnabled, type InviteRowModel } from './invite'
import { buildSlotId, type OutboundSync } from './protocol'
import type { SlotEntry } from './peerStore'
import type { PresenceClock } from './client'
import type { Settings } from '../settings'
import type { Anchor, TimerSnapshot } from '../types'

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
}