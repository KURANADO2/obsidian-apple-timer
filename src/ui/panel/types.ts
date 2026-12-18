import type { PresencePanelState } from '../../presence/peerStore'
import type { InviteRowModel } from '../../presence/invite'
import type { ReasonChip } from '../../records/interruptions'
import type { Settings } from '../../settings'
import type { TimerEngine } from '../../timer/engine'
import type { Anchor, Phase } from '../../types'
import type { InteractionState } from './interaction'

/**
 * Component contract for the panel regions (design §5.1). Each component owns
 * its DOM: mount builds it once, dispose tears it down, and the three optional
 * hooks are the ONLY cadences at which it writes — structure events, whole
 * seconds, and animation frames. A component never rebuilds or writes another
 * component's DOM (§5.3 invariant); shared view-level interaction state is
 * read through ctx (§8 R4).
 */
export interface PanelComponent {
	/** build the component's DOM once; must be re-entrant after dispose (§8 R3) */
	mount(host: HTMLElement, ctx: PanelCtx): void
	/** unmount cleanup (listeners, subscriptions) */
	dispose(): void
	/** continuous cadence: shared rAF loop, only while active AND visible */
	onFrame?(nowMs: number): void
	/** discrete second cadence: aligned clock chain (with the overshoot fix) */
	onSecond?(state: PanelState): void
	/** structure cadence: engine events / presence arrivals / UI actions / settings / day change */
	onStructure?(state: PanelState): void
}

/**
 * Shared view-level interaction state (§8 R4) — the real definition lives in
 * interaction.ts (state flags + click-time DOM helpers); re-exported here so
 * components keep importing it from './types'. Components read/write it through
 * ctx.interaction instead of owning copies.
 */
export type { InteractionState }

/** everything a component may reach outside its own DOM */
export interface PanelCtx {
	engine: TimerEngine
	getSettings(): Settings
	interaction: InteractionState
	/** wrap-up note actions (design 2026-12-17 §7.2) — provided by main via the view */
	submitWrapUp?(text: string): void
	dismissWrapUp?(): void
	/** recent-reason chips for the quick-note row (design 2026-12-17 §6) — main reads the index */
	getRecentReasons?(): Promise<ReasonChip[]>
	/** sync-focus row actions (design 2026-12-18 §5.4) — main owns the state machines */
	syncInviteAction?(action: 'join' | 'leave' | 'ignore' | 'cancel'): void
	openInviteModal?(): void
}

/**
 * The state snapshot assembled once per dispatch (§5.2). Components read only
 * the slices they declare; the dispatcher itself treats it as opaque.
 */
export interface PanelState {
	// ---- time slice ----
	phase: Phase
	running: boolean
	/** absolute end instant while running, else null */
	endsAtMs: number | null
	/** resolved remaining ms (resolveRemaining output) — drives the ring */
	remainingMs: number
	/** override-aware planned total for this phase */
	totalMs: number
	/** what the clock digits show: remainingMs, or the in-progress edit value while clockEditing */
	remainingDisplayMs: number

	// ---- structure slice ----
	interruptions: number
	cycleIndex: number
	cycleFallen: number
	title: string
	anchor: Anchor | null
	settings: Settings
	/** null = presence off (or watch off) → the peers section is not rendered */
	presence: PresencePanelState | null
	/** sync-focus slim row (design 2026-12-18); null = zero UI trace */
	syncInvite: InviteRowModel | null
	durationEditable: boolean
	today: { count: number; minutes: number }
	/** a just-completed focus awaits an optional wrap-up note (design 2026-12-17) */
	wrapUpPending: boolean
}

/**
 * Every clock/timer/visibility touchpoint the dispatcher needs, injected so
 * the dispatcher itself has zero obsidian imports and zero global Date.now /
 * requestAnimationFrame reads. The caller binds raf/cancelRaf to the view's
 * OWN window (contentEl.ownerDocument.defaultView, §8 R3) — popouts keep
 * animating while the main window is minimized. setTimeout/clearTimeout serve
 * the aligned second chain as it moves behind the seams (Task 3).
 */
export interface DispatcherSeams {
	now(): number
	raf(cb: (t: number) => void): number
	cancelRaf(id: number): void
	setTimeout(cb: () => void, ms: number): number
	clearTimeout(id: number): void
	isVisible(): boolean
}
