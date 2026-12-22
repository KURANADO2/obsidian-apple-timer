/**
 * Pure model of the orchard year view (apple-stats `view: orchard`, orchard
 * design §6–§7): growth stages, year bucketing, aggregate buckets and summary.
 * Zero obsidian imports — the SVG renderer lives in src/ui/orchardBlock.ts.
 * Layout/assembly (buildOrchardModel) is added alongside the renderer task.
 */
import { dayKey } from '../format/time'
import { formatHeatmapTotal } from './heatmap'
import type { StatsBlockParams } from './heatmap'
import type { IndexedRecord } from './index'
import { isOwnAbandonedFocus, isOwnDoneFocus } from './stats'
import type { Settings } from '../settings'

/** visual clarity cap: beyond this, one apple represents ×k sessions (design §4.3) */
export const ORCHARD_CAP = 120
export const FALLEN_CAP = 60
/** all-time own-done thresholds for the four discrete growth stages (design §4.4) */
export const STAGE_THRESHOLDS = [20, 80, 200] as const

export type OrchardSettings = Pick<Settings, 'author'>
export type GrowthStage = 0 | 1 | 2 | 3

/** discrete growth stage from ALL-TIME own done count — never from the shown year */
export function growthStage(allTimeDone: number): GrowthStage {
	if (allTimeDone < STAGE_THRESHOLDS[0]) return 0
	if (allTimeDone < STAGE_THRESHOLDS[1]) return 1
	if (allTimeDone < STAGE_THRESHOLDS[2]) return 2
	return 3
}

export interface OrchardAggregate {
	year: number
	stage: GrowthStage
	growthCount: number
	doneCount: number
	fallenCount: number
	totalMinutes: number
	/** sessions per displayed apple (1 unless doneCount > ORCHARD_CAP) */
	per: number
	fallenPer: number
	/** prefix-stable time-ordered chunks; bucket provenance = first record (design §7.10) */
	doneBuckets: IndexedRecord[][]
	fallenBuckets: IndexedRecord[][]
	summaryText: string
	empty: boolean
	warnings: string[]
}

export function byTime(a: IndexedRecord, b: IndexedRecord): number {
	return a.startMs - b.startMs || a.endMs - b.endMs
}

export function chunk(rows: readonly IndexedRecord[], per: number): IndexedRecord[][] {
	const out: IndexedRecord[][] = []
	for (let i = 0; i < rows.length; i += per) out.push(rows.slice(i, i + per))
	return out
}

/**
 * Aggregate own done/abandoned focus rows for one calendar year (local year of
 * startMs). Growth is measured over ALL history so an old user's January never
 * regresses to a sapling; the apples on the tree are the selected year's.
 */
export function buildOrchardAggregate(
	records: readonly IndexedRecord[],
	settings: OrchardSettings,
	year: number
): OrchardAggregate {
	let growthCount = 0
	let totalMinutes = 0
	const done: IndexedRecord[] = []
	const fallen: IndexedRecord[] = []
	for (const r of records) {
		if (isOwnDoneFocus(r, settings.author)) {
			growthCount++
			if (new Date(r.startMs).getFullYear() === year) {
				done.push(r)
				totalMinutes += r.durationMinutes
			}
		} else if (isOwnAbandonedFocus(r, settings.author) && new Date(r.startMs).getFullYear() === year) {
			fallen.push(r)
		}
	}
	done.sort(byTime)
	fallen.sort(byTime)
	const per = done.length > 0 ? Math.ceil(done.length / ORCHARD_CAP) : 1
	const fallenPer = fallen.length > 0 ? Math.ceil(fallen.length / FALLEN_CAP) : 1
	const empty = done.length === 0 && fallen.length === 0
	let summaryText = `${year} · ${done.length} 🍎 · ${formatHeatmapTotal(totalMinutes)} · ${fallen.length} fallen`
	if (per > 1) summaryText += ` · each 🍎 = ×${per}`
	if (fallenPer > 1) summaryText += ` · each fallen = ×${fallenPer}`
	return {
		year,
		stage: growthStage(growthCount),
		growthCount,
		doneCount: done.length,
		fallenCount: fallen.length,
		totalMinutes,
		per,
		fallenPer,
		doneBuckets: chunk(done, per),
		fallenBuckets: chunk(fallen, fallenPer),
		summaryText,
		empty,
		warnings: [],
	}
}

// ---- deterministic layout + assembly (design §7.4–§7.9) ----

/** mature-coordinate geometry; the renderer scales the whole tree about the ground point */
export const ORCHARD_CX = 180
export const ORCHARD_CY = 148
export const ORCHARD_RX = 96
export const ORCHARD_RY = 82
export const ORCHARD_GROUND_Y = 334
export const STAGE_SCALE = [0.45, 0.7, 1.0, 1.1] as const
export const STAGE_BLOBS = [3, 5, 7, 9] as const
/**
 * Trunk top must stay buried in the always-present center canopy blob
 * (bottom = CY-10 + RY*0.62 ≈ 188.8) at EVERY stage, otherwise the flat trunk
 * top shows below sparse sapling canopies as a "spliced-on" stub. 180 < 188.8.
 */
export const ORCHARD_TRUNK_TOP_Y = 180
export const ORCHARD_TRUNK_BASE_Y = 336
/** closed tapered trunk, single path (no separate limb strokes to notch it) */
export const ORCHARD_TRUNK_PTS: [number, number][] = [
	[164, ORCHARD_TRUNK_BASE_Y], [171, 318], [172, 288], [176, ORCHARD_TRUNK_TOP_Y],
	[186, ORCHARD_TRUNK_TOP_Y], [190, 290], [191, 318], [198, ORCHARD_TRUNK_BASE_Y],
]
export const ORCHARD_TRUNK_D =
	`M164 ${ORCHARD_TRUNK_BASE_Y} C 171 318 172 288 176 ${ORCHARD_TRUNK_TOP_Y} ` +
	`L 186 ${ORCHARD_TRUNK_TOP_Y} C 190 290 191 318 198 ${ORCHARD_TRUNK_BASE_Y} Z`
/** edge clearance 0: centres may sit on the outline so the uniform sample covers
 * the outer band too (fruit on the surface); bodies/leaf tips may bulge slightly */
const CANOPY_MARGIN = 0

export type Blob = [cx: number, cy: number, rx: number, ry: number]

export interface AppleSpec {
	key: string
	x: number
	y: number
	k: number
	rot: number
	variant: number
	depth: number
	dayKey: string
	sourcePath: string
	represents: number
	dayRange: [string, string]
	title: string
}

export interface FallenSpec {
	key: string
	x: number
	y: number
	k: number
	rot: number
	row: 'back' | 'front'
	represents: number
	dayKey: string
	sourcePath: string
	dayRange: [string, string]
	title: string
}

export interface OrchardModel extends OrchardAggregate {
	apples: AppleSpec[]
	fallen: FallenSpec[]
}

export function mulberry32(a: number): () => number {
	return function () {
		a |= 0; a = (a + 0x6D2B79F5) | 0
		let t = Math.imul(a ^ (a >>> 15), 1 | a)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

export function hash(s: string): number {
	let h = 5381
	for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
	return h >>> 0
}

/** canopy blob union for a growth stage; shape depends only on the stage (stable across years) */
export function orchardCanopy(stage: GrowthStage): { scale: number; blobs: Blob[] } {
	const rnd = mulberry32(1000 + stage)
	const n = STAGE_BLOBS[stage]
	const blobs: Blob[] = [[ORCHARD_CX, ORCHARD_CY - 10, ORCHARD_RX * 0.62, ORCHARD_RY * 0.62]]
	for (let i = 0; i < n; i++) {
		const a = (i / n) * Math.PI * 2 + 0.35 + (rnd() - 0.5) * 0.22
		blobs.push([
			ORCHARD_CX + Math.cos(a) * ORCHARD_RX * 0.62,
			ORCHARD_CY + Math.sin(a) * ORCHARD_RY * 0.60,
			ORCHARD_RX * (0.40 + rnd() * 0.14),
			ORCHARD_RY * (0.40 + rnd() * 0.14),
		])
	}
	return { scale: STAGE_SCALE[stage], blobs }
}

export function insideCanopy(blobs: readonly Blob[], x: number, y: number, margin: number): boolean {
	for (const [cx, cy, rx, ry] of blobs) {
		const ex = rx - margin
		const ey = ry - margin
		if (ex <= 0 || ey <= 0) continue
		const dx = (x - cx) / ex
		const dy = (y - cy) / ey
		if (dx * dx + dy * dy <= 1) return true
	}
	return false
}

/**
 * Place n apple centers across the whole canopy (centres may sit on the outline
 * so fruit covers the outer band), with COORDINATE STABILITY:
 * a fixed candidate pool of ORCHARD_CAP points is generated once per
 * (canopy, seed) and the first n are taken, so growing the year never moves or
 * resizes existing apples. The pool itself uses rejection sampling reaching the
 * outline (margin 0), stepping spacing/size down together until CAP fits
 * (centres inside the union) — bodies may bulge slightly. Phyllotaxis is the
 * last resort, also inside the union.
 */
export function placeApples(blobs: readonly Blob[], n: number, seed: number): { pts: [number, number][]; kFactor: number } {
	const pool = canopyPool(blobs, seed)
	return { pts: pool.pts.slice(0, n), kFactor: pool.kFactor }
}

function canopyPool(blobs: readonly Blob[], seed: number): { pts: [number, number][]; kFactor: number } {
	const ladder: [spacing: number, kFactor: number][] = [[169, 1], [100, 0.9], [64, 0.8], [36, 0.7], [16, 0.6], [0, 0.5]]
	for (const [spacing, kFactor] of ladder) {
		const rnd = mulberry32(seed)
		const pts: [number, number][] = []
		let tries = 0
		while (pts.length < ORCHARD_CAP && tries < 20000) {
			tries++
			const x = ORCHARD_CX + (rnd() - 0.5) * 2 * ORCHARD_RX
			const y = ORCHARD_CY + (rnd() - 0.5) * 2 * ORCHARD_RY
			if (!insideCanopy(blobs, x, y, CANOPY_MARGIN)) continue
			let ok = true
			for (const [px, py] of pts) {
				const dx = px - x
				const dy = py - y
				if (dx * dx + dy * dy < spacing) { ok = false; break }
			}
			if (ok) pts.push([x, y])
		}
		if (pts.length === ORCHARD_CAP) return { pts, kFactor }
	}
	// last resort: even golden-angle spiral, pulled inside the union
	const ga = Math.PI * (3 - Math.sqrt(5))
	const pts: [number, number][] = []
	for (let i = 0; i < ORCHARD_CAP; i++) {
		const r = Math.sqrt((i + 0.5) / ORCHARD_CAP)
		const a = i * ga
		let x = ORCHARD_CX + Math.cos(a) * r * ORCHARD_RX
		let y = ORCHARD_CY + Math.sin(a) * r * ORCHARD_RY
		let guard = 0
		// C③: clearance 0 matches CANOPY_MARGIN — the fallback also reaches the
		// outline so even a forced spiral covers the outer band (fruit on surface)
		while (!insideCanopy(blobs, x, y, 0) && guard < 60) {
			x = ORCHARD_CX + (x - ORCHARD_CX) * 0.9
			y = ORCHARD_CY + (y - ORCHARD_CY) * 0.9
			guard++
		}
		pts.push([x, y])
	}
	return { pts, kFactor: 0.5 }
}

function bucketKey(rows: readonly IndexedRecord[]): string {
	const f = rows[0]
	return `${f.startMs}|${f.endMs}`
}

/** assemble the render-ready model: aggregate → provenance-bearing specs → deterministic layout */
export function buildOrchardModel(
	params: StatsBlockParams,
	records: readonly IndexedRecord[],
	settings: OrchardSettings
): OrchardModel {
	const agg = buildOrchardAggregate(records, settings, params.year)
	const { blobs } = orchardCanopy(agg.stage)
	const seed = hash(`${params.year}|${agg.stage}`)
	const { pts, kFactor } = placeApples(blobs, agg.doneBuckets.length, seed)
	const apples: AppleSpec[] = agg.doneBuckets.map((bucket, i) => {
		const first = bucket[0]
		const last = bucket[bucket.length - 1]
		const [x, y] = pts[i]
		const depth = (y - (ORCHARD_CY - ORCHARD_RY)) / (2 * ORCHARD_RY)
		const h = hash(bucketKey(bucket))
		return {
			key: bucketKey(bucket),
			x, y,
			k: (0.72 + 0.45 * depth) * kFactor,
			rot: ((h >> 3) % 19) - 9,
			variant: h % 3,
			depth,
			dayKey: dayKey(first.startMs),
			sourcePath: first.sourcePath,
			represents: bucket.length,
			dayRange: [dayKey(first.startMs), dayKey(last.startMs)],
			title: first.title,
		}
	})
	const frnd = mulberry32(seed ^ 0x9e3779b9)
	const fallen: FallenSpec[] = agg.fallenBuckets.map((bucket) => {
		const first = bucket[0]
		const last = bucket[bucket.length - 1]
		const key = bucketKey(bucket)
		const back = hash(key) % 5 < 2
		const x = ORCHARD_CX + (frnd() - 0.5) * 200
		// C②: front row clamped to y<=GY+8, k<=1.0 — at stage3 scale 1.1 the
		// worst-case rotated leaf tip (~12.5 local units) stays inside viewBox 360
		const y = back ? ORCHARD_GROUND_Y - 8 + frnd() * 6 : ORCHARD_GROUND_Y + 3 + frnd() * 5
		const k = back ? 0.62 + frnd() * 0.10 : 0.92 + frnd() * 0.08
		return {
			key, x, y, k,
			rot: 70 + frnd() * 50,
			row: back ? 'back' : 'front',
			represents: bucket.length,
			dayKey: dayKey(first.startMs),
			sourcePath: first.sourcePath,
			dayRange: [dayKey(first.startMs), dayKey(last.startMs)],
			title: first.title,
		}
	})
	return { ...agg, apples, fallen, warnings: [...params.warnings, ...agg.warnings] }
}

/**
 * Which fruit keys are genuinely new since the last render of this block.
 * First open (prev null) and re-bucketing (perChanged) animate nothing — the
 * tree appears complete / re-lays-out calmly instead of replaying every apple.
 * allowFirstFruit (week view opt-in, default false) lets the first fruit of an
 * empty day animate: an empty prev set is a genuinely new day, not a re-slice,
 * so it bypasses the mass-turnover guard. The year tree keeps the default.
 */
export function diffNewKeys(
	prev: ReadonlySet<string> | null,
	next: readonly string[],
	perChanged: boolean,
	allowFirstFruit = false
): string[] {
	if (prev === null || perChanged) return []
	const fresh = next.filter((k) => !prev.has(k))
	if (allowFirstFruit && prev !== null && prev.size === 0) return fresh
	// mass turnover means the buckets were re-sliced (sync / backfill / delete /
	// author change), not new fruit — replaying every apple would be the
	// christmas-tree effect the design forbids
	if (fresh.length * 2 > next.length) return []
	return fresh
}

/** LRU insert: a hit refreshes recency so active blocks are not evicted first (design §9.4) */
export function lruSet<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
	if (map.has(key)) map.delete(key)
	map.set(key, value)
	while (map.size > max) {
		const oldest = map.keys().next().value
		if (oldest === undefined) break
		map.delete(oldest)
	}
}