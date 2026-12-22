/**
 * Pure model of the week orchard (apple-stats `view: week`, orchard-two-screens
 * design §6.2–§6.3): a Mon–Sun week of seven day-trees. Apples are my own done
 * focus sessions, fallen fruit my own abandoned ones (shared rule-A predicates);
 * growth stage comes from ALL history so the seven trees are always the same
 * age. Zero obsidian imports — the SVG renderer lives in src/ui/weekOrchardBlock.ts.
 *
 * Coordinates are SLOT-LOCAL: each day-tree occupies a WEEK_SLOT_W-wide slot and
 * the renderer offsets day i by i slots. Canopy geometry mirrors the year tree
 * (same blob arrangement, scaled into the slot) so the visual language is shared.
 */
import { dayKey } from '../format/time'
import { formatHeatmapTotal } from './heatmap'
import type { IndexedRecord } from './index'
import {
	ORCHARD_CX,
	ORCHARD_CY,
	ORCHARD_GROUND_Y,
	ORCHARD_RX,
	ORCHARD_RY,
	ORCHARD_TRUNK_PTS,
	STAGE_SCALE,
	byTime,
	chunk,
	growthStage,
	hash,
	insideCanopy,
	mulberry32,
	orchardCanopy,
} from './orchard'
import type { AppleSpec, Blob, FallenSpec, GrowthStage, OrchardSettings } from './orchard'
import { isOwnAbandonedFocus, isOwnDoneFocus } from './stats'

/** visual clarity caps per day-tree (design §6.2.5) */
export const WEEK_DAY_CAP = 12
export const WEEK_FALLEN_CAP = 4

/** slot-local geometry (design §9 builder discretion), tuned for a ≈420×150 viewBox of 7 slots */
export const WEEK_SLOT_W = 60
export const WEEK_CX = 30
export const WEEK_GROUND_Y = 108
/** mature year-tree coordinates → slot-local at stage 2 (STAGE_SCALE 1.0) */
const COMPACT_FACTOR = 0.25
/**
 * Canopy centre y in slot coords, anchored at the GROUND point (not a fixed y) so
 * the whole week tree — canopy AND trunk — is a faithful uniform scale of the year
 * tree about the ground. Trunk/canopy proportions then match the year tree at every
 * stage (same species); a fixed anchor made saplings read as thin lollipops.
 */
const weekCy = (s: number): number => WEEK_GROUND_Y + (ORCHARD_CY - ORCHARD_GROUND_Y) * s
/** edge clearance 0 in mature year coordinates, scaled with the canopy (matches
 * the year tree): centres may sit on the outline so fruit covers the outer band */
const WEEK_CANOPY_MARGIN = 0
/** fixed month abbreviations — no locale APIs, summary endpoints are MmmD */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** isomorphic to the year-tree specs; x/y are slot-local (design §6.3.4) */
export type WeekAppleSpec = AppleSpec
export type WeekFallenSpec = FallenSpec

export interface WeekDayModel {
	dayKey: string
	dateMs: number
	/** 0 = Monday .. 6 = Sunday */
	weekdayIndex: number
	isToday: boolean
	isFuture: boolean
	doneCount: number
	fallenCount: number
	totalMinutes: number
	/** sessions per displayed apple (1 unless doneCount > WEEK_DAY_CAP) */
	per: number
	fallenPer: number
	apples: WeekAppleSpec[]
	fallen: WeekFallenSpec[]
	/** past/today rest day (or future day): no fruit, but the tree still renders at model.stage */
	empty: boolean
}

export interface WeekOrchardModel {
	weekStartMs: number
	stage: GrowthStage
	growthCount: number
	days: WeekDayModel[]
	summaryText: string
	empty: boolean
	/** always [] here — the registry merges params.warnings (design §6.5) */
	warnings: string[]
}

/**
 * Compact canopy for a growth stage: the year tree's blob arrangement mapped
 * into slot-local coordinates and scaled by the stage, so shape depends only on
 * the stage (stable across weeks). `scale` is the mature→slot factor actually
 * applied (COMPACT_FACTOR × STAGE_SCALE[stage]) — layout and depth need it.
 */
export function weekCanopy(stage: GrowthStage): { scale: number; blobs: Blob[] } {
	const s = COMPACT_FACTOR * STAGE_SCALE[stage]
	const { blobs } = orchardCanopy(stage)
	return {
		scale: s,
		blobs: blobs.map(([cx, cy, rx, ry]): Blob => [
			WEEK_CX + (cx - ORCHARD_CX) * s,
			weekCy(s) + (cy - ORCHARD_CY) * s,
			rx * s,
			ry * s,
		]),
	}
}

/**
 * Slot-local trunk: the year trunk's control points mapped by the same
 * ground-anchored scale as the canopy, so trunk and canopy keep the year tree's
 * proportions at every stage (single source of truth = ORCHARD_TRUNK_PTS).
 */
export function weekTrunkPath(stage: GrowthStage): string {
	const s = COMPACT_FACTOR * STAGE_SCALE[stage]
	const p = ORCHARD_TRUNK_PTS.map(([x, y]) => [
		(WEEK_CX + (x - ORCHARD_CX) * s).toFixed(2),
		(WEEK_GROUND_Y + (y - ORCHARD_GROUND_Y) * s).toFixed(2),
	])
	return `M${p[0][0]} ${p[0][1]} C ${p[1][0]} ${p[1][1]} ${p[2][0]} ${p[2][1]} ${p[3][0]} ${p[3][1]} ` +
		`L ${p[4][0]} ${p[4][1]} C ${p[5][0]} ${p[5][1]} ${p[6][0]} ${p[6][1]} ${p[7][0]} ${p[7][1]} Z`
}

/**
 * Slot-local mirror of placeApples: a fixed candidate pool of WEEK_DAY_CAP
 * points per (canopy, seed), first n taken — appending sessions never moves or
 * resizes existing apples. Rejection sampling with leaf clearance, stepping
 * spacing/size down together until the cap fits (still inside); phyllotaxis is
 * the last resort, also inside. Never outside, at any stage.
 */
export function placeWeekApples(
	blobs: readonly Blob[],
	n: number,
	seed: number,
	scale: number
): { pts: [number, number][]; kFactor: number } {
	const pool = weekCanopyPool(blobs, seed, scale)
	return { pts: pool.pts.slice(0, n), kFactor: pool.kFactor }
}

function weekCanopyPool(blobs: readonly Blob[], seed: number, s: number): { pts: [number, number][]; kFactor: number } {
	// every geometric constant here is in MATURE year-tree units and is scaled by
	// s exactly once (box ±ORCHARD_RX/RY, ladder spacings, margins 14/6, spiral
	// inset 12) — the same ~86% box-to-canopy coverage as the year tree
	// year-tree ladder (squared spacings in mature coordinates), scaled into the slot
	const ladder: [spacing: number, kFactor: number][] = [[169, 1], [100, 0.9], [64, 0.8], [36, 0.7], [16, 0.6], [0, 0.5]]
	for (const [spacing, kFactor] of ladder) {
		const minSq = spacing * s * s
		const rnd = mulberry32(seed)
		const pts: [number, number][] = []
		let tries = 0
		while (pts.length < WEEK_DAY_CAP && tries < 20000) {
			tries++
			const x = WEEK_CX + (rnd() - 0.5) * 2 * ORCHARD_RX * s
			const y = weekCy(s) + (rnd() - 0.5) * 2 * ORCHARD_RY * s
			if (!insideCanopy(blobs, x, y, WEEK_CANOPY_MARGIN * s)) continue
			let ok = true
			for (const [px, py] of pts) {
				const dx = px - x
				const dy = py - y
				if (dx * dx + dy * dy < minSq) { ok = false; break }
			}
			if (ok) pts.push([x, y])
		}
		if (pts.length === WEEK_DAY_CAP) return { pts, kFactor }
	}
	// last resort: even golden-angle spiral, pulled inside the union
	const ga = Math.PI * (3 - Math.sqrt(5))
	const pts: [number, number][] = []
	for (let i = 0; i < WEEK_DAY_CAP; i++) {
		const r = Math.sqrt((i + 0.5) / WEEK_DAY_CAP)
		const a = i * ga
		let x = WEEK_CX + Math.cos(a) * r * (ORCHARD_RX - 0) * s
		let y = weekCy(s) + Math.sin(a) * r * (ORCHARD_RY - 0) * s
		let guard = 0
		while (!insideCanopy(blobs, x, y, 0) && guard < 60) {
			x = WEEK_CX + (x - WEEK_CX) * 0.9
			y = weekCy(s) + (y - weekCy(s)) * 0.9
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

/**
 * Assemble the render-ready week model. Week start is the local Monday 00:00 of
 * nowMs; the seven days are built by Y/M/D construction (never ms addition, so
 * DST shifts cannot drift a day). Growth is measured over ALL history; fruit is
 * assigned to days by the local dayKey of startMs. Future days carry no fruit.
 */
export function buildWeekOrchardModel(
	records: readonly IndexedRecord[],
	settings: OrchardSettings,
	nowMs: number
): WeekOrchardModel {
	const now = new Date(nowMs)
	const dow = (now.getDay() + 6) % 7
	const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow)
	const weekStartMs = monday.getTime()
	const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
	const todayKey = dayKey(nowMs)

	let growthCount = 0
	for (const r of records) if (isOwnDoneFocus(r, settings.author)) growthCount++
	const stage = growthStage(growthCount)
	const { scale, blobs } = weekCanopy(stage)

	const days: WeekDayModel[] = []
	let weekDone = 0
	let weekMinutes = 0
	let weekFallen = 0
	for (let i = 0; i < 7; i++) {
		const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
		const dateMs = date.getTime()
		const dk = dayKey(dateMs)
		const isToday = dk === todayKey
		const isFuture = dateMs > todayMidnight

		const done: IndexedRecord[] = []
		const fallen: IndexedRecord[] = []
		let totalMinutes = 0
		if (!isFuture) {
			for (const r of records) {
				if (dayKey(r.startMs) !== dk) continue
				if (isOwnDoneFocus(r, settings.author)) {
					done.push(r)
					totalMinutes += r.durationMinutes
				} else if (isOwnAbandonedFocus(r, settings.author)) {
					fallen.push(r)
				}
			}
		}
		done.sort(byTime)
		fallen.sort(byTime)
		const per = done.length > 0 ? Math.ceil(done.length / WEEK_DAY_CAP) : 1
		const fallenPer = fallen.length > 0 ? Math.ceil(fallen.length / WEEK_FALLEN_CAP) : 1
		const doneBuckets = chunk(done, per)
		const fallenBuckets = chunk(fallen, fallenPer)

		const seed = hash(`${weekStartMs}|${i}|${stage}`)
		const apples: WeekAppleSpec[] = []
		if (doneBuckets.length > 0) {
			const { pts, kFactor } = placeWeekApples(blobs, doneBuckets.length, seed, scale)
			for (let j = 0; j < doneBuckets.length; j++) {
				const bucket = doneBuckets[j]
				const first = bucket[0]
				const last = bucket[bucket.length - 1]
				const [x, y] = pts[j]
				const depth = (y - (weekCy(scale) - ORCHARD_RY * scale)) / (2 * ORCHARD_RY * scale)
				const h = hash(bucketKey(bucket))
				apples.push({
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
				})
			}
		}
		// single ground row (design §6.3.7 discretion: the day-tree ground is small);
		// k/rot keep the year tree's front-row formulas
		const frnd = mulberry32(seed ^ 0x9e3779b9)
		const fallenSpecs: WeekFallenSpec[] = fallenBuckets.map((bucket): WeekFallenSpec => {
			const first = bucket[0]
			const last = bucket[bucket.length - 1]
			const key = bucketKey(bucket)
			const x = WEEK_CX + (frnd() - 0.5) * 44
			const y = WEEK_GROUND_Y + 2 + frnd() * 5
			const k = 0.92 + frnd() * 0.12
			return {
				key, x, y, k,
				rot: 70 + frnd() * 50,
				row: 'front',
				represents: bucket.length,
				dayKey: dayKey(first.startMs),
				sourcePath: first.sourcePath,
				dayRange: [dayKey(first.startMs), dayKey(last.startMs)],
				title: first.title,
			}
		})

		weekDone += done.length
		weekMinutes += totalMinutes
		weekFallen += fallen.length
		days.push({
			dayKey: dk,
			dateMs,
			weekdayIndex: i,
			isToday,
			isFuture,
			doneCount: done.length,
			fallenCount: fallen.length,
			totalMinutes,
			per,
			fallenPer,
			apples,
			fallen: fallenSpecs,
			empty: done.length === 0 && fallen.length === 0,
		})
	}

	const mon = new Date(weekStartMs)
	const sun = new Date(days[6].dateMs)
	const summaryText = `${MONTHS[mon.getMonth()]}${mon.getDate()}–${MONTHS[sun.getMonth()]}${sun.getDate()} · ${weekDone} 🍎 · ${formatHeatmapTotal(weekMinutes)} · ${weekFallen} fallen`
	return {
		weekStartMs,
		stage,
		growthCount,
		days,
		summaryText,
		empty: weekDone === 0 && weekFallen === 0,
		warnings: [],
	}
}