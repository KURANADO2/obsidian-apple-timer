import { buildBadgeModel } from './badges'
import type { SessionRecord } from '../types'
import type { TaskFact } from './taskFacts'

/** tracked sessions on checked, estimated tasks before a verdict is shown */
export const CALIBRATION_THRESHOLD = 20

export interface CalibrationModel {
	/** no checked, estimated task exists at all */
	empty: boolean
	/** totalActual reached the threshold */
	ready: boolean
	taskCount: number
	totalEst: number
	totalActual: number
	/** sessions still needed; 0 once ready */
	remaining: number
	headline: string
	/** `8 tasks · estimated 20 🍎 · actual 32 🍎`; '' when empty */
	detail: string
}

/**
 * Calibration verdict (est-vs-actual design §7). Sample = checked facts
 * (TaskFactIndex already guarantees est ≥ 1 and a block id). Actual counts
 * come from buildBadgeModel — the SAME aggregation the task badges render,
 * so the verdict and the badges can never drift apart. Ratio = totalActual /
 * totalEst; the conservative branch displays the RECIPROCAL, rounded AFTER
 * inversion (spec ruling: 0.749 → 1.3×, not 1.4×).
 */
export function buildCalibrationModel(
	records: SessionRecord[],
	facts: TaskFact[],
	ownAuthor: string
): CalibrationModel {
	const sample = facts.filter((f) => f.checked)
	if (sample.length === 0) {
		return {
			empty: true,
			ready: false,
			taskCount: 0,
			totalEst: 0,
			totalActual: 0,
			remaining: CALIBRATION_THRESHOLD,
			headline: 'No estimated tasks yet — right-click a task and pick an estimate',
			detail: '',
		}
	}
	const badges = buildBadgeModel(records, ownAuthor)
	let totalEst = 0
	let totalActual = 0
	for (const f of sample) {
		totalEst += f.est
		totalActual += badges.get(f.path)?.tasks.get(f.blockId)?.count ?? 0
	}
	const ready = totalActual >= CALIBRATION_THRESHOLD
	const remaining = ready ? 0 : CALIBRATION_THRESHOLD - totalActual
	const detail = `${sample.length} ${sample.length === 1 ? 'task' : 'tasks'} · estimated ${totalEst} 🍎 · actual ${totalActual} 🍎`

	let headline: string
	if (!ready) {
		headline = `Calibration needs ${CALIBRATION_THRESHOLD} tracked sessions on checked, estimated tasks — ${remaining} to go`
	} else {
		const ratio = totalActual / totalEst
		const shown = Number(ratio.toFixed(1))
		if (shown > 1) {
			const x = ratio.toFixed(1)
			headline = `Your estimates run ${x}× optimistic — tasks take about ${x}× the apples you plan`
		} else if (shown < 1) {
			// reciprocal first, then round (spec §7.5)
			const y = (totalEst / totalActual).toFixed(1)
			headline = `Your estimates run ${y}× conservative — you plan about ${y}× the apples tasks take`
		} else {
			headline = 'Your estimates are well calibrated — planned and actual apples match'
		}
	}
	return { empty: false, ready, taskCount: sample.length, totalEst, totalActual, remaining, headline, detail }
}