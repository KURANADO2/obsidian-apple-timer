/**
 * Pure model of the orchard year view (apple-stats `view: orchard`, orchard
 * design §6–§7): growth stages, year bucketing, aggregate buckets and summary.
 * Zero obsidian imports — the SVG renderer lives in src/ui/orchardBlock.ts.
 * Layout/assembly (buildOrchardModel) is added alongside the renderer task.
 */
import { formatHeatmapTotal } from './heatmap'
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

function byTime(a: IndexedRecord, b: IndexedRecord): number {
	return a.startMs - b.startMs || a.endMs - b.endMs
}

function chunk(rows: readonly IndexedRecord[], per: number): IndexedRecord[][] {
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