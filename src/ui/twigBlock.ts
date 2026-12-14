import { appleGroup, mk } from './orchardShared'
import type { TwigLayout, TwigRowState } from './viewHelpers'
import { twigAnimDiff } from './viewHelpers'

/** namespaced per spec §7.3 so themes/plugins cannot collide with a generic name */
export const AT_TWIG_POP_CLASS = 'at-twig-pop'

export interface TwigPrev {
	filled: number
	fallen: number
}

/**
 * Centerline of the drawn twig cubic ('M12 23 C 80 17 168 17 236 23') as a
 * shallow parabola — matches the Bézier within <0.1px across the span, so
 * stems and buds attach flush to the branch without solving the cubic.
 */
function branchY(x: number): number {
	return 18.5 + 4.5 * ((x - 124) / 112) ** 2
}

const TWIG_D = 'M12 23 C 80 17 168 17 236 23'

/**
 * Fixed fallen candidate pool, taken front-first (coordinates stay stable as
 * fruit accrues — appending never shifts existing fallen, same principle as
 * the year tree). Center-out order keeps small counts balanced on the ground;
 * the right end stays clear for the "+N" overflow label.
 */
const FALLEN_XS = [124, 96, 152, 68, 180, 40]
const FALLEN_ROTS = [-14, 11, -8, 18, -12, 7]
const FALLEN_K = 0.7
const FALLEN_Y = 62

/**
 * Build the storybook twig SVG from the pure row state (design 2026-12-14
 * §5.4). Layer order: grass → fallen (with group tooltip) → twig outline+fill
 * → leaves → hanging apples / buds → "+N". Only genuinely-new fruit animates
 * (increment-only diff); first frame and cycle resets stay calm. Classes +
 * CSS variables only — no inline styles. Nothing is clickable.
 */
export function renderTwigDom(
	el: HTMLElement,
	state: TwigRowState,
	layout: TwigLayout,
	prev: TwigPrev | null
): TwigPrev {
	el.empty()
	const root = el.createDiv({ cls: 'at-twig' })
	const svg = root.createSvg('svg')
	svg.setAttribute('viewBox', `0 0 ${layout.viewBoxW} ${layout.viewBoxH}`)
	svg.addClass('at-twig-svg')

	const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
	const anim = twigAnimDiff(prev, { filled: state.filled, fallen: state.fallenDisplayed })

	// grass ground under the twig
	mk('ellipse', { cx: 124, cy: 68, rx: 116, ry: 8, fill: 'var(--at-orchard-grass)' }, svg)

	// fallen apples: rotated fruit + soft shadow, one shared tooltip with the
	// true total (displayed + extra) so the count is always recoverable
	const fallenTotal = state.fallenDisplayed + state.fallenExtra
	if (state.fallenDisplayed > 0) {
		const ground = mk('g', {}, svg)
		mk('title', {}, ground).textContent = `${fallenTotal} fallen this cycle`
		for (let i = 0; i < state.fallenDisplayed; i++) {
			const x = FALLEN_XS[i]
			mk('ellipse', { cx: x, cy: FALLEN_Y + 4.5, rx: 6, ry: 1.8, fill: '#000', opacity: 0.1 }, ground)
			const g = appleGroup(ground, x, FALLEN_Y, FALLEN_K, FALLEN_ROTS[i], 0, `${fallenTotal} fallen this cycle`, null, null)
			if (anim.dropFallen && !reduce && i === state.fallenDisplayed - 1) {
				// children[0] is <title>; children[1] is the inner g that carries the drop
				const body = g.children[1] as SVGGElement | undefined
				if (body && typeof body.animate === 'function') {
					body.animate(
						[
							{ transform: 'translate(0px,-46px) rotate(-30deg)', opacity: 0 },
							{ transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
						],
						{ duration: 500, easing: 'cubic-bezier(.35,.6,.4,1)' }
					)
				}
			}
		}
	}

	// twig: outline pass then fill pass (same two-pass strokes as the year limbs)
	mk('path', { d: TWIG_D, stroke: 'var(--at-orchard-trunk-line)', 'stroke-width': 7, fill: 'none', 'stroke-linecap': 'round' }, svg)
	mk('path', { d: TWIG_D, stroke: 'var(--at-orchard-trunk)', 'stroke-width': 4.5, fill: 'none', 'stroke-linecap': 'round' }, svg)

	// two small leaves on the branch, one each side (right one mirrored)
	const leafD = 'M0 0 C 3 -3.5 7.5 -4 9.5 -1 C 6.5 1.5 2.5 1.5 0 0 Z'
	mk('path', { d: leafD, transform: `translate(58 ${branchY(58) - 1})`, fill: 'var(--at-orchard-leaf)', stroke: 'var(--at-orchard-line)', 'stroke-width': 1 }, svg)
	mk('path', { d: leafD, transform: `translate(190 ${branchY(190) - 1}) scale(-1 1)`, fill: 'var(--at-orchard-leaf)', stroke: 'var(--at-orchard-line)', 'stroke-width': 1 }, svg)

	// slots: filled → hanging apple (stem tip flush with the branch), empty → bud
	for (let i = 0; i < layout.slotXs.length; i++) {
		const x = layout.slotXs[i]
		const by = branchY(x)
		if (i < state.filled) {
			const y = by + 11.5 * layout.appleK - 1
			const pop = anim.popSlot === i && !reduce ? AT_TWIG_POP_CLASS : null
			const g = appleGroup(svg, x, y, layout.appleK, 0, i % 3, '', pop, null)
			if (state.pulsingIndex === i) {
				// pulse the inner g — the outer carries the placement transform
				;(g.children[1] as SVGGElement).classList.add('at-twig-pulsing')
			}
		} else {
			const outer = mk('g', { transform: `translate(${x} ${by})` }, svg)
			const inner = mk('g', {}, outer)
			if (state.pulsingIndex === i) inner.setAttribute('class', 'at-twig-pulsing')
			mk('path', { d: 'M0 1 C 0.4 3 0.6 4.5 0.6 6', stroke: 'var(--at-orchard-trunk-line)', 'stroke-width': 1.4, fill: 'none', 'stroke-linecap': 'round' }, inner)
			mk('path', { d: 'M0.6 5.5 C -2.6 7.5 -2.6 11.5 0.6 13.5 C 3.8 11.5 3.8 7.5 0.6 5.5 Z', fill: 'var(--at-orchard-leaf)', stroke: 'var(--at-orchard-line)', 'stroke-width': 1 }, inner)
		}
	}

	// overflow label: displayed + extra = true total (anti-goal 5)
	if (state.fallenExtra > 0) {
		mk('text', { x: 240, y: 66, 'text-anchor': 'end', class: 'at-twig-extra' }, svg).textContent = `+${state.fallenExtra}`
	}

	return { filled: state.filled, fallen: state.fallenDisplayed }
}