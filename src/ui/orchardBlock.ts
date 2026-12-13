import type { AppleSpec, FallenSpec, OrchardModel } from '../records/orchard'
import { diffNewKeys, orchardCanopy } from '../records/orchard'

export interface OrchardPrev {
	appleKeys: Set<string>
	fallenKeys: Set<string>
	per: number
	fallenPer: number
}

const NS = 'http://www.w3.org/2000/svg'
/** namespaced per spec §3.2 so themes/plugins cannot collide with a generic name */
export const ORCHARD_POP_CLASS = 'at-orchard-pop'
let clipSeq = 0

function mk<K extends keyof SVGElementTagNameMap>(
	tag: K,
	attrs: Record<string, string | number>,
	parent: Element
): SVGElementTagNameMap[K] {
	const e = activeDocument.createElementNS(NS, tag)
	for (const k in attrs) e.setAttribute(k, String(attrs[k]))
	parent.appendChild(e)
	return e
}

function appleTooltip(a: AppleSpec): string {
	if (a.represents === 1) return `${a.dayKey} · 🍎${a.title ? ` · ${a.title}` : ''}`
	return `${a.dayRange[0]}–${a.dayRange[1]} · ×${a.represents}`
}

function fallenTooltip(f: FallenSpec): string {
	if (f.represents === 1) return `${f.dayKey} · abandoned${f.title ? ` · ${f.title}` : ''}`
	return `${f.dayRange[0]}–${f.dayRange[1]} · abandoned · ×${f.represents}`
}

/** one cartoon apple: body + stem + leaf (+double-leaf variant) + highlight, outlined */
function appleGroup(
	parent: Element,
	x: number, y: number, k: number, rot: number,
	variant: number,
	tooltip: string,
	pop: boolean,
	onPick: () => void
): SVGGElement {
	const outer = mk('g', { transform: `translate(${x} ${y}) rotate(${rot}) scale(${k})` }, parent)
	const title = activeDocument.createElementNS(NS, 'title')
	title.textContent = tooltip
	outer.appendChild(title)
	const g = mk('g', {}, outer)
	if (pop) g.setAttribute('class', ORCHARD_POP_CLASS)
	mk('path', {
		d: 'M0 7 C -5.5 7 -8 3 -8 -1 C -8 -5.5 -5 -8 -2.2 -8 C -1 -8 -0.3 -7.3 0 -6.6 C 0.3 -7.3 1 -8 2.2 -8 C 5 -8 8 -5.5 8 -1 C 8 3 5.5 7 0 7 Z',
		fill: `var(--at-orchard-apple-${variant + 1})`,
		stroke: 'var(--at-orchard-line)',
		'stroke-width': 1.5,
	}, g)
	mk('path', { d: 'M0 -6.5 C 0.3 -9 1 -10.5 2.2 -11.5', stroke: 'var(--at-orchard-trunk-line)', 'stroke-width': 1.6, fill: 'none', 'stroke-linecap': 'round' }, g)
	mk('path', { d: 'M2 -9 C 5 -12.5 9.5 -12.5 11 -9.5 C 8.5 -7.5 4 -7.5 2 -9 Z', fill: 'var(--at-orchard-leaf)', stroke: 'var(--at-orchard-line)', 'stroke-width': 1 }, g)
	if (variant === 2) {
		mk('path', { d: 'M-1 -9 C -4 -12 -8 -12 -9.5 -9.5 C -7 -7.5 -3 -7.5 -1 -9 Z', fill: 'var(--at-orchard-leaf)', opacity: 0.9 }, g)
	}
	mk('ellipse', { cx: -3, cy: -2.6, rx: 2.1, ry: 1.5, fill: 'var(--at-orchard-hl)', opacity: 0.85 }, g)
	outer.addEventListener('click', onPick)
	return outer
}

/**
 * Build the storybook orchard SVG from the pure model (orchard design §8).
 * Layer order: grass/decor → BACK fallen → trunk/limbs → canopy union →
 * apples (far first) → FRONT fallen. Only genuinely-new fruit animates.
 * Classes + CSS variables only — no inline styles.
 */
export function renderOrchardDom(
	el: HTMLElement,
	model: OrchardModel,
	prev: OrchardPrev | null,
	onPick: (dayKey: string, sourcePath: string | null) => void
): OrchardPrev {
	el.empty()
	const root = el.createDiv({ cls: 'at-orchard' })
	root.createDiv({ cls: 'at-orchard-head', text: model.summaryText })
	for (const w of model.warnings) root.createDiv({ cls: 'at-orchard-warn', text: w })
	if (model.empty) root.createDiv({ cls: 'at-orchard-empty', text: `No focus sessions in ${model.year}` })

	const { scale, blobs } = orchardCanopy(model.stage)
	const svg = root.createSvg('svg')
	svg.setAttribute('viewBox', '0 0 360 360')
	svg.addClass('at-orchard-svg')
	const tree = mk('g', { transform: `translate(180 334) scale(${scale}) translate(-180 -334)` }, svg)

	const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
	const perChanged = prev !== null && (prev.per !== model.per || prev.fallenPer !== model.fallenPer)
	const newApples = new Set(diffNewKeys(prev ? prev.appleKeys : null, model.apples.map((a) => a.key), perChanged))
	const newFallen = new Set(diffNewKeys(prev ? prev.fallenKeys : null, model.fallen.map((f) => f.key), perChanged))

	// grass scales with the tree; the sun stays in unscaled viewBox coords so a
	// lush (scale>1) tree can never push it past the top edge (review Important 3)
	mk('ellipse', { cx: 180, cy: 338, rx: 118, ry: 13, fill: 'var(--at-orchard-grass)' }, tree)
	mk('circle', { cx: 306, cy: 46, r: 20, fill: 'var(--at-orchard-sun)' }, svg)
	for (let i = 0; i < 8; i++) {
		const a = (i / 8) * Math.PI * 2
		mk('line', { x1: 306 + Math.cos(a) * 25, y1: 46 + Math.sin(a) * 25, x2: 306 + Math.cos(a) * 32, y2: 46 + Math.sin(a) * 32, stroke: 'var(--at-orchard-sun)', 'stroke-width': 3, 'stroke-linecap': 'round' }, svg)
	}

	const fallenBack = model.fallen.filter((f) => f.row === 'back')
	const fallenFront = model.fallen.filter((f) => f.row === 'front')
	const drawFallen = (f: FallenSpec): void => {
		if (f.row === 'front') mk('ellipse', { cx: f.x, cy: f.y + 5, rx: 8, ry: 2.4, fill: '#000', opacity: 0.10 }, tree)
		const g = appleGroup(tree, f.x, f.y, f.k, f.rot, 0, fallenTooltip(f), false, () => onPick(f.dayKey, f.sourcePath))
		if (newFallen.has(f.key) && !reduce) {
			// children[0] is <title>; children[1] is the inner g that carries the drop
			const body = g.children[1] as SVGGElement | undefined
			if (body && typeof body.animate === 'function') {
				body.animate(
					[
						{ transform: 'translate(0px,-160px) rotate(-40deg)', opacity: 0 },
						{ transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
					],
					{ duration: 650, easing: 'cubic-bezier(.35,.6,.4,1)' }
				)
			}
		}
	}
	for (const f of fallenBack) drawFallen(f)

	// trunk + limbs (outline pass then fill pass)
	const trunkD = 'M164 336 C 171 318 172 288 176 212 L 186 212 C 190 290 191 318 198 336 Z'
	const limbs = ['M178 238 C 160 222 146 212 130 198', 'M184 252 C 202 238 216 228 228 216', 'M180 216 C 178 202 176 192 170 182']
	mk('path', { d: trunkD, fill: 'var(--at-orchard-trunk)', stroke: 'var(--at-orchard-trunk-line)', 'stroke-width': 3 }, tree)
	for (const d of limbs) mk('path', { d, stroke: 'var(--at-orchard-trunk-line)', 'stroke-width': 10, fill: 'none', 'stroke-linecap': 'round' }, tree)
	for (const d of limbs) mk('path', { d, stroke: 'var(--at-orchard-trunk)', 'stroke-width': 6.5, fill: 'none', 'stroke-linecap': 'round' }, tree)

	// canopy: outlined blob union, then fill-only copies hide interior strokes
	for (const [cx, cy, rx, ry] of blobs) mk('ellipse', { cx, cy, rx, ry, fill: 'var(--at-orchard-can)', stroke: 'var(--at-orchard-line)', 'stroke-width': 3 }, tree)
	for (const [cx, cy, rx, ry] of blobs) mk('ellipse', { cx, cy, rx, ry, fill: 'var(--at-orchard-can)' }, tree)
	const clipId = `at-orchard-clip-${clipSeq++}`
	const clip = mk('clipPath', { id: clipId }, svg)
	for (const [cx, cy, rx, ry] of blobs) mk('ellipse', { cx, cy, rx, ry }, clip)
	const hg = mk('g', { 'clip-path': `url(#${clipId})` }, tree)
	blobs.forEach(([cx, cy, rx, ry], i) => {
		if (i % 2 === 0) mk('ellipse', { cx: cx - rx * 0.25, cy: cy - ry * 0.3, rx: rx * 0.62, ry: ry * 0.55, fill: 'var(--at-orchard-hi)', opacity: 0.85 }, hg)
	})
	blobs.forEach(([cx, cy, rx, ry], i) => {
		if (i % 3 === 1) mk('ellipse', { cx: cx + rx * 0.3, cy: cy + ry * 0.35, rx: rx * 0.5, ry: ry * 0.4, fill: 'var(--at-orchard-lo)', opacity: 0.5 }, hg)
	})

	// apples far-first so nearer fruit overlaps farther fruit
	const sorted = [...model.apples].sort((a, b) => a.y - b.y)
	for (const a of sorted) {
		const g = appleGroup(tree, a.x, a.y, a.k, a.rot, a.variant, appleTooltip(a), newApples.has(a.key) && !reduce, () => onPick(a.dayKey, a.sourcePath))
		if (a.depth < 0.35) g.setAttribute('opacity', '0.88')
	}
	for (const f of fallenFront) drawFallen(f)

	return {
		appleKeys: new Set(model.apples.map((a) => a.key)),
		fallenKeys: new Set(model.fallen.map((f) => f.key)),
		per: model.per,
		fallenPer: model.fallenPer,
	}
}