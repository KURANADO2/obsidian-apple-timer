import type { CalibrationModel } from '../records/calibration'
import { capWarnings } from './viewHelpers'

/**
 * Calibration view DOM (est-vs-actual design §7): static text, no click
 * targets and no animation cache. Classes only — every visual lives in
 * styles.css under the at-stats-/at-cal- prefixes (obsidianmd lint rule).
 */
export function renderCalibrationDom(el: HTMLElement, model: CalibrationModel, warnings: string[]): void {
	el.empty()
	const root = el.createDiv({ cls: 'at-stats at-cal' })
	for (const warning of capWarnings(warnings)) {
		root.createDiv({ cls: 'at-stats-warn', text: warning })
	}
	root.createDiv({ cls: 'at-stats-head', text: model.headline })
	if (model.detail !== '') {
		root.createDiv({ cls: 'at-cal-detail', text: model.detail })
	}
}