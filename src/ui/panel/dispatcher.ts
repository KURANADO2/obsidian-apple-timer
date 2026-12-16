import type { DispatcherSeams, PanelComponent, PanelState } from './types'

/**
 * Multi-cadence dispatcher (design §5.3) — replaces "one render() called at
 * high frequency by every source" with three pure routing entries:
 *
 * - dispatchStructure(state) → every component's onStructure (engine events,
 *   presence arrivals, UI actions, settings/anchor/day changes). Routing stays
 *   PURE: it does not double as a second/frame tick — components that must
 *   refresh digits or the ring on a structure event do so in their own
 *   onStructure (clock/ring, Tasks 2–3).
 * - tickSecond(state) → every component's onSecond (aligned clock chain).
 * - scheduleSecond(delay, fire) → parks the chain's next timeout behind the
 *   seams (handle tracked here so dispose clears it); the callback is opaque —
 *   the view assembles PanelState and calls tickSecond inside it, then
 *   reschedules. Scheduling is not routing: it never touches component hooks.
 * - setFrameActive(active) → starts/stops the ONE shared rAF loop feeding
 *   every component's onFrame. The loop runs only while active AND visible:
 *   each fire re-checks seams.isVisible() and stops self-scheduling when the
 *   view is hidden (a folded sidebar burns no frames, §8 R3); a later
 *   setFrameActive(true) after visibility returns re-arms it.
 *
 * All timing goes through the injected seams — no obsidian import, no global
 * Date.now / requestAnimationFrame here. One dispatcher per view; dispose
 * leaves no pending timer behind (popout/multi-instance safety, §7.4).
 */
export class PanelDispatcher {
	private readonly components: PanelComponent[] = []
	private readonly seams: DispatcherSeams
	private frameActive = false
	private rafId: number | null = null
	/** second-chain timeout handle (Task 3 schedules it through the seams); tracked so dispose clears it */
	private timeoutId: number | null = null
	private disposed = false

	constructor(seams: DispatcherSeams) {
		this.seams = seams
	}

	register(c: PanelComponent): void {
		this.components.push(c)
	}

	dispatchStructure(s: PanelState): void {
		for (const c of this.components) c.onStructure?.(s)
	}

	tickSecond(s: PanelState): void {
		for (const c of this.components) c.onSecond?.(s)
	}

	setFrameActive(active: boolean): void {
		this.frameActive = active
		if (active) this.armFrame()
		else this.stopFrame()
	}

	/**
	 * Park the aligned second chain's next fire behind the seams (Task 3).
	 * The handle lives HERE so dispose() leaves no pending timeout behind
	 * (§7.4, popout/multi-instance safety). Routing stays pure: the callback
	 * is opaque — the caller (view) assembles PanelState, invokes tickSecond
	 * inside it, then reschedules the next boundary. Replaces any pending
	 * fire; a no-op after dispose. The dispatcher never self-reschedules:
	 * exactly one timeout is pending per scheduleSecond call.
	 */
	scheduleSecond(delayMs: number, fire: () => void): void {
		if (this.disposed) return
		this.cancelSecond()
		this.timeoutId = this.seams.setTimeout(() => {
			// release the handle BEFORE firing so the callback may reschedule
			// (the chain) or dispose without this wrapper resurrecting anything
			this.timeoutId = null
			if (this.disposed) return
			fire()
		}, delayMs)
	}

	dispose(): void {
		this.disposed = true
		this.frameActive = false
		this.stopFrame()
		this.cancelSecond()
	}

	private cancelSecond(): void {
		if (this.timeoutId !== null) {
			this.seams.clearTimeout(this.timeoutId)
			this.timeoutId = null
		}
	}

	/** schedule one frame unless already pending, disposed, or hidden */
	private armFrame(): void {
		if (this.disposed || this.rafId !== null) return
		if (!this.seams.isVisible()) return // hidden: no frames; setFrameActive(true) re-arms once visible again
		this.rafId = this.seams.raf((t) => this.fireFrame(t))
	}

	private fireFrame(t: number): void {
		this.rafId = null
		if (this.disposed || !this.frameActive) return
		if (!this.seams.isVisible()) return // stop the loop: no component work, no self-schedule while hidden
		for (const c of this.components) c.onFrame?.(t)
		// tail guard: onFrame may have re-entered the dispatcher synchronously —
		// setFrameActive(false→true) already re-armed through armFrame (scheduling
		// again would fork a second parallel loop), setFrameActive(false) must not
		// be resurrected, and dispose() must leave no pending frame behind.
		// armFrame re-checks disposed / pending / visible; frameActive is on us.
		if (this.frameActive) this.armFrame()
	}

	private stopFrame(): void {
		if (this.rafId !== null) {
			this.seams.cancelRaf(this.rafId)
			this.rafId = null
		}
	}
}
