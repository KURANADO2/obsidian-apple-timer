/**
 * Shared cartoon-apple SVG builders for the orchard screens (year tree,
 * panel twig, week orchard). Pure DOM builders — no model imports, no inline
 * styles; classes + CSS variables only. The apple geometry here is the single
 * source of truth so every screen renders byte-identical fruit.
 */

const NS = 'http://www.w3.org/2000/svg'

export function mk<K extends keyof SVGElementTagNameMap>(
	tag: K,
	attrs: Record<string, string | number>,
	parent: Element
): SVGElementTagNameMap[K] {
	const e = activeDocument.createElementNS(NS, tag)
	for (const k in attrs) e.setAttribute(k, String(attrs[k]))
	parent.appendChild(e)
	return e
}

/**
 * One cartoon apple: body + stem + leaf (+double-leaf variant) + highlight, outlined.
 * popClass non-null → set as the inner g's class (pop-in animation); null → no pop.
 * onPick non-null → click + keyboard (Enter/Space) listeners on the outer g,
 * with tabindex/role/aria-label; null → not interactive.
 */
export function appleGroup(
	parent: Element,
	x: number, y: number, k: number, rot: number,
	variant: number,
	tooltip: string,
	popClass: string | null,
	onPick: (() => void) | null
): SVGGElement {
	const outer = mk('g', { transform: `translate(${x} ${y}) rotate(${rot}) scale(${k})` }, parent)
	const title = activeDocument.createElementNS(NS, 'title')
	title.textContent = tooltip
	outer.appendChild(title)
	const g = mk('g', {}, outer)
	if (popClass !== null) g.setAttribute('class', popClass)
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
	if (onPick !== null) {
		outer.addEventListener('click', onPick)
		// C④: keyboard parity with the heatmap cells' aria-label — focusable,
		// button semantics, Enter/Space activate (Space must not scroll the note)
		outer.setAttribute('tabindex', '0')
		outer.setAttribute('role', 'button')
		outer.setAttribute('aria-label', tooltip)
		outer.setAttribute('class', 'at-orchard-fruit')
		outer.addEventListener('keydown', (e: KeyboardEvent) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault()
				onPick()
			}
		})
	}
	return outer
}