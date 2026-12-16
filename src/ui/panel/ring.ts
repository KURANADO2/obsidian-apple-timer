import { RING_CIRCUMFERENCE, RING_RADIUS, resolveRemaining, ringDashOffset } from '../viewHelpers'
import type { PanelComponent, PanelCtx, PanelState } from './types'

/**
 * Continuous progress-ring component (design §5.4/§5.5) — the first member of
 * the panel's continuous cadence. Owns ONLY the ring SVG (track + progress
 * circles); the surrounding .at-ring-wrap layout and the centered clock/phase
 * stay view-owned (the clock migrates in Task 3).
 *
 * Cadences:
 * - onFrame: while the dispatcher's shared rAF loop runs (running AND visible),
 *   write the true current offset every frame — smooth continuous motion. The
 *   old CSS stroke-dashoffset transition is gone (it moved 0.4s after each 1s
 *   step, then froze 0.6s — the "stepped" look).
 * - onStructure: one-shot immediate sync on EVERY structure dispatch, running
 *   included (ruling R-c): paused shows the frozen remaining, idle/waiting a
 *   full ring, running jumps straight to the current offset so a structure
 *   event never leaves the ring a beat behind the state.
 *
 * All ring math stays in viewHelpers (ringDashOffset / resolveRemaining — pure,
 * unit-tested); this module is thin DOM glue. mount is re-entrant after dispose
 * (§8 R3③): the view tears down the old component before building a new skeleton.
 */
export function createRingComponent(): PanelComponent {
	let ctx: PanelCtx | null = null
	let svgEl: SVGSVGElement | null = null
	let progressEl: SVGCircleElement | null = null

	const setOffset = (remainingMs: number, totalMs: number): void => {
		progressEl?.setAttribute('stroke-dashoffset', String(ringDashOffset(remainingMs, totalMs)))
	}

	return {
		mount(host: HTMLElement, c: PanelCtx): void {
			// self-guard: a double mount without dispose must not leak the old SVG
			svgEl?.remove()
			ctx = c
			// same structure and constants as the former buildSkeleton ring section
			const svg = host.createSvg('svg')
			svg.setAttribute('viewBox', '0 0 120 120')
			svg.addClass('at-ring')
			const track = svg.createSvg('circle')
			track.setAttribute('cx', '60')
			track.setAttribute('cy', '60')
			track.setAttribute('r', String(RING_RADIUS))
			track.addClass('at-ring-track')
			progressEl = svg.createSvg('circle')
			progressEl.setAttribute('cx', '60')
			progressEl.setAttribute('cy', '60')
			progressEl.setAttribute('r', String(RING_RADIUS))
			progressEl.setAttribute('transform', 'rotate(-90 60 60)')
			progressEl.setAttribute('stroke-dasharray', String(RING_CIRCUMFERENCE))
			progressEl.addClass('at-ring-progress')
			svgEl = svg
		},

		dispose(): void {
			svgEl?.remove()
			svgEl = null
			progressEl = null
			ctx = null
		},

		onFrame(): void {
			if (ctx === null || progressEl === null) return
			const snap = ctx.engine.getSnapshot()
			const total = ctx.engine.plannedTotalMs()
			// the dispatcher hands onFrame the rAF timestamp, which is
			// timeOrigin-relative, NOT epoch ms — the engine's endsAtMs is
			// Date.now-based, so read the wall clock here in the glue layer
			// (the dispatcher itself stays seam-pure)
			setOffset(resolveRemaining(snap, total, Date.now()), total)
		},

		onStructure(s: PanelState): void {
			// the snapshot already carries the resolveRemaining output and the
			// override-aware planned total (waiting edits keep the ring full)
			setOffset(s.remainingMs, s.totalMs)
		},
	}
}
