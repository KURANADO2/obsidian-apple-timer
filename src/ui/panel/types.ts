import type { PresencePanelState } from '../../presence/peerStore'
import type { Settings } from '../../settings'
import type { TimerEngine } from '../../timer/engine'
import type { Anchor, Phase } from '../../types'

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
 * Shared view-level interaction state (§8 R4) — components read it through
 * ctx.interaction instead of owning copies. Task 1 placeholder: Task 5 lands
 * the full interaction layer (pendingAnchor / noteArmed / DOM-reading helpers)
 * by EXTENDING this interface here, not by redefining it in another module.
 */
export interface InteractionState {
	/** the clock digits are being edited; onSecond must not overwrite them */
	clockEditing: boolean
}

/** everything a component may reach outside its own DOM */
export interface PanelCtx {
	engine: TimerEngine
	getSettings(): Settings
	interaction: InteractionState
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
	durationEditable: boolean
	today: { count: number; minutes: number }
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
