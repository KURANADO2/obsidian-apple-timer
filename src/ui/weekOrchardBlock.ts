import { formatHeatmapTotal } from '../records/heatmap'
import { diffNewKeys } from '../records/orchard'
import type { AppleSpec, FallenSpec } from '../records/orchard'
import { WEEK_CX, WEEK_SLOT_W, weekCanopy, weekTrunkPath } from '../records/weekOrchard'
import type { WeekDayModel, WeekOrchardModel } from '../records/weekOrchard'
import { appleGroup, mk } from './orchardShared'
import { capWarnings } from './viewHelpers'

/** namespaced per spec §7.3 so themes/plugins cannot collide with a generic name */
export const AT_WEEK_POP_CLASS = 'at-week-pop'

/** per-day animation memory, indexed by weekdayIndex (0 = Monday .. 6 = Sunday) */
export interface WeekPrev {
	days: Array<{
		appleKeys: Set<string>
		fallenKeys: Set<string>
		per: number
		fallenPer: number
	}>
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
/** fixed English month abbreviations — no locale APIs (same convention as the model) */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
/**
 * Readability floor for sapling-stage glyphs, PROPORTIONAL to the canopy scale
 * (fix: apple-vs-canopy ratio). The faithful k×s at stage 0 is a ~2px red dot, so
 * a floor is needed, but an absolute floor (old 0.28) dwarfed the now ground-
 * anchored sapling canopy. 1.12×s equals the old 0.28 at stage 2 (s=0.25) and
 * shrinks with the canopy, keeping apples a constant fraction of it at every
 * stage. Applied to stages 0/1 ONLY — stage 2/3 keep the exact k×s. Pure glyph
 * scale: centers/coordinates untouched.
 */
const WEEK_GLYPH_MIN_K_PER_SCALE = 1.12
let clipSeq = 0

function appleTooltip(a: AppleSpec): string {
	if (a.represents === 1) return `${a.dayKey} · 🍎${a.title ? ` · ${a.title}` : ''}`
	return `${a.dayRange[0]}–${a.dayRange[1]} · ×${a.represents}`
}

function fallenTooltip(f: FallenSpec): string {
	if (f.represents === 1) return `${f.dayKey} · abandoned${f.title ? ` · ${f.title}` : ''}`
	return `${f.dayRange[0]}–${f.dayRange[1]} · abandoned · ×${f.represents}`
}

/** `{Www} {MmmD} · {done} 🍎 · {minutes} · {fallen} fallen` (+×k when aggregated) */
function dayTooltip(day: WeekDayModel): string {
	const d = new Date(day.dateMs)
	let tip = `${DAY_NAMES[day.weekdayIndex]} ${MONTHS[d.getMonth()]}${d.getDate()} · ${day.doneCount} 🍎 · ${formatHeatmapTotal(day.totalMinutes)} · ${day.fallenCount} fallen`
	if (day.per > 1) tip += ` · each 🍎 = ×${day.per}`
	if (day.fallenPer > 1) tip += ` · each fallen = ×${day.fallenPer}`
	return tip
}

/**
 * Build the week-orchard SVG from the pure model (design 2026-12-14 §6.4).
 * Layer order: ground/sun → per-day trees (trunk/compact canopy → apples far
 * first → fallen) → date labels. Model coordinates are SLOT-LOCAL: day i's
 * group is translated by i × WEEK_SLOT_W. Apple/fallen `k` values keep the
 * year-tree magnitude, so glyphs are scaled by the canopy's mature→slot
 * factor `s` here (design §9 discretion), with a readability floor for the
 * sapling stages (WEEK_GLYPH_MIN_K) — large stages keep the faithful k×s.
 * Classes + CSS variables only — no inline styles.
 */
export function renderWeekOrchardDom(
	el: HTMLElement,
	model: WeekOrchardModel,
	prev: WeekPrev | null,
	onPick: (dayKey: string, sourcePath: string | null) => void
): WeekPrev {
	el.empty()
	const root = el.createDiv({ cls: 'at-week' })
	root.createDiv({ cls: 'at-week-head', text: model.summaryText })
	for (const w of capWarnings(model.warnings)) root.createDiv({ cls: 'at-week-warn', text: w })
	if (model.empty) root.createDiv({ cls: 'at-week-empty', text: 'No focus sessions this week' })

	const { scale: s, blobs } = weekCanopy(model.stage)
	// glyph scale: faithful k×s, floored at the sapling stages only (see constant)
	const glyphK = (k: number): number => {
		const scaled = k * s
		return model.stage <= 1 ? Math.max(scaled, WEEK_GLYPH_MIN_K_PER_SCALE * s) : scaled
	}
	const svg = root.createSvg('svg')
	svg.setAttribute('viewBox', '0 0 420 150')
	svg.addClass('at-week-svg')

	const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

	// ground band under all seven slots; today's patch is brightened via CSS
	mk('ellipse', { cx: 210, cy: 111, rx: 208, ry: 7, fill: 'var(--at-orchard-grass)' }, svg)
	const today = model.days.find((d) => d.isToday)
	if (today) {
		mk('ellipse', { cx: today.weekdayIndex * WEEK_SLOT_W + WEEK_CX, cy: 111, rx: 27, ry: 6.5, fill: 'var(--at-orchard-grass)', class: 'at-week-grass-today' }, svg)
	}
	// sun stays in viewBox coords, behind the trees (a lush Sunday canopy may overlap it)
	mk('circle', { cx: 396, cy: 18, r: 9, fill: 'var(--at-orchard-sun)' }, svg)
	for (let i = 0; i < 8; i++) {
		const a = (i / 8) * Math.PI * 2
		mk('line', { x1: 396 + Math.cos(a) * 11.5, y1: 18 + Math.sin(a) * 11.5, x2: 396 + Math.cos(a) * 15, y2: 18 + Math.sin(a) * 15, stroke: 'var(--at-orchard-sun)', 'stroke-width': 1.6, 'stroke-linecap': 'round' }, svg)
	}

	for (const day of model.days) {
		const g = mk('g', { transform: `translate(${day.weekdayIndex * WEEK_SLOT_W} 0)` }, svg)
		const pd = prev?.days[day.weekdayIndex] ?? null
		const perChanged = pd !== null && (pd.per !== day.per || pd.fallenPer !== day.fallenPer)
		// allowFirstFruit=true: an empty day's first fruit is a genuine increment
		// (spec §7.5); first frame (prev null) and re-bucketing stay calm
		const newApples = new Set(diffNewKeys(pd?.appleKeys ?? null, day.apples.map((a) => a.key), perChanged, true))
		const newFallen = new Set(diffNewKeys(pd?.fallenKeys ?? null, day.fallen.map((f) => f.key), perChanged, true))

		if (day.isFuture) {
			g.classList.add('at-week-future')
		} else {
			g.classList.add('at-week-clickable')
			mk('title', {}, g).textContent = dayTooltip(day)
			// whole-tree click opens the day's log; fruit clicks carry their own
			// provenance and bubble — skip the group handler for those
			const sourcePath = day.apples[0]?.sourcePath ?? day.fallen[0]?.sourcePath ?? null
			g.addEventListener('click', (e) => {
				const t = e.target as Element | null
				if (t && typeof t.closest === 'function' && t.closest('.at-week-fruit')) return
				onPick(day.dayKey, sourcePath)
			})
		}

		// trunk: the year trunk mapped by the same ground-anchored scale as the
		// canopy (weekTrunkPath), top buried in the canopy at every stage; outline
		// weight matches the canopy outline so trunk and canopy read as one tree
		mk('path', {
			d: weekTrunkPath(model.stage),
			fill: 'var(--at-orchard-trunk)',
			stroke: 'var(--at-orchard-trunk-line)',
			'stroke-width': 1.1,
		}, g)

		// compact canopy: outlined blob union, then fill-only copies hide interior
		// strokes; clipped highlights/lowlights use the year-tree formulas on the
		// already slot-scaled blobs
		for (const [cx, cy, rx, ry] of blobs) mk('ellipse', { cx, cy, rx, ry, fill: 'var(--at-orchard-can)', stroke: 'var(--at-orchard-line)', 'stroke-width': 1.1 }, g)
		for (const [cx, cy, rx, ry] of blobs) mk('ellipse', { cx, cy, rx, ry, fill: 'var(--at-orchard-can)' }, g)
		const clipId = `at-week-clip-${clipSeq++}`
		const clip = mk('clipPath', { id: clipId }, svg)
		for (const [cx, cy, rx, ry] of blobs) mk('ellipse', { cx, cy, rx, ry }, clip)
		const hg = mk('g', { 'clip-path': `url(#${clipId})` }, g)
		blobs.forEach(([cx, cy, rx, ry], i) => {
			if (i % 2 === 0) mk('ellipse', { cx: cx - rx * 0.25, cy: cy - ry * 0.3, rx: rx * 0.62, ry: ry * 0.55, fill: 'var(--at-orchard-hi)', opacity: 0.85 }, hg)
		})
		blobs.forEach(([cx, cy, rx, ry], i) => {
			if (i % 3 === 1) mk('ellipse', { cx: cx + rx * 0.3, cy: cy + ry * 0.35, rx: rx * 0.5, ry: ry * 0.4, fill: 'var(--at-orchard-lo)', opacity: 0.5 }, hg)
		})

		// apples far-first so nearer fruit overlaps farther fruit; glyph k is
		// scaled into the slot (model k keeps the year-tree magnitude)
		const sorted = [...day.apples].sort((a, b) => a.y - b.y)
		for (const a of sorted) {
			const pop = newApples.has(a.key) && !reduce ? AT_WEEK_POP_CLASS : null
			const fruit = appleGroup(g, a.x, a.y, glyphK(a.k), a.rot, a.variant, appleTooltip(a), pop, day.isFuture ? null : () => onPick(a.dayKey, a.sourcePath))
			fruit.classList.add('at-week-fruit')
			if (a.depth < 0.35) fruit.setAttribute('opacity', '0.88')
		}
		// fallen: single ground row (model §6.3.7), soft shadow + drop-in for new
		// fruit; shadow tracks the effective glyph scale so it matches the fruit
		for (const f of day.fallen) {
			const fk = glyphK(f.k)
			mk('ellipse', { cx: f.x, cy: f.y + 5 * fk, rx: 8 * fk, ry: 2.4 * fk, fill: '#000', opacity: 0.10 }, g)
			const fruit = appleGroup(g, f.x, f.y, fk, f.rot, 0, fallenTooltip(f), null, day.isFuture ? null : () => onPick(f.dayKey, f.sourcePath))
			fruit.classList.add('at-week-fruit')
			if (newFallen.has(f.key) && !reduce) {
				// children[0] is <title>; children[1] is the inner g that carries the
				// drop — year-tree WAAPI precedent, local units scale with the glyph
				const body = fruit.children[1] as SVGGElement | undefined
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
	}

	// date labels last so no canopy can cover them: Www + MmmD under each slot
	for (const day of model.days) {
		const d = new Date(day.dateMs)
		const x = day.weekdayIndex * WEEK_SLOT_W + WEEK_CX
		const state = day.isToday ? ' at-week-label-today' : day.isFuture ? ' at-week-label-future' : ''
		mk('text', { x, y: 127, 'text-anchor': 'middle', class: `at-week-label${state}` }, svg).textContent = DAY_NAMES[day.weekdayIndex]
		mk('text', { x, y: 139, 'text-anchor': 'middle', class: `at-week-label at-week-label-date${state}` }, svg).textContent = `${MONTHS[d.getMonth()]}${d.getDate()}`
	}

	return {
		days: model.days.map((day) => ({
			appleKeys: new Set(day.apples.map((a) => a.key)),
			fallenKeys: new Set(day.fallen.map((f) => f.key)),
			per: day.per,
			fallenPer: day.fallenPer,
		})),
	}
}