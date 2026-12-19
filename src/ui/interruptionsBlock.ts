import type { InterruptionsModel } from '../records/interruptions'
import { capWarnings } from './viewHelpers'

/**
 * Interruption stats view DOM (design 2026-12-17 §5). Static text + CSS-variable
 * bars, no click targets and no animation cache (calibrationBlock precedent).
 * Classes only — every visual lives in styles.css under at-stats-/at-int-;
 * dynamic bar widths/heights go through CSS custom properties (badgeRegistry
 * precedent), never static inline styles (obsidianmd lint rule).
 */
export function renderInterruptionsDom(el: HTMLElement, model: InterruptionsModel, warnings: string[]): void {
	el.empty()
	const root = el.createDiv({ cls: 'at-stats at-int' })
	for (const w of capWarnings(warnings)) root.createDiv({ cls: 'at-stats-warn', text: w })
	root.createDiv({ cls: 'at-stats-head', text: model.summaryText })
	root.createDiv({ cls: 'at-int-headline', text: model.headline })

	if (model.empty) {
		root.createDiv({ cls: 'at-int-empty', text: 'Click Interrupted +1 during a focus and jot what pulled you away' })
		return
	}

	// hour distribution: 24 bottom-aligned bars + sparse labels (every 6h)
	const maxHour = Math.max(1, ...model.hours)
	const hours = root.createDiv({ cls: 'at-int-hours' })
	for (let h = 0; h < 24; h++) {
		const bar = hours.createDiv({ cls: 'at-int-hour' })
		bar.style.setProperty('--at-int-h', `${(model.hours[h] / maxHour) * 100}%`)
		bar.setAttribute('title', `${String(h).padStart(2, '0')}:00 · ${model.hours[h]}`)
	}
	const labels = root.createDiv({ cls: 'at-int-hour-labels' })
	for (let h = 0; h < 24; h++) {
		labels.createSpan({ text: h % 6 === 0 ? String(h).padStart(2, '0') : '' })
	}

	// three-way split: segmented bar + counts
	const total = Math.max(1, model.totalNotes)
	const split = root.createDiv({ cls: 'at-int-split' })
	const splitBar = split.createDiv({ cls: 'at-int-split-bar' })
	const seg = (cls: string, n: number): void => {
		const s = splitBar.createDiv({ cls: `at-int-seg ${cls}` })
		s.style.setProperty('--at-int-w', `${(n / total) * 100}%`)
	}
	seg('at-int-seg-internal', model.split.internal)
	seg('at-int-seg-external', model.split.external)
	seg('at-int-seg-unclassified', model.split.unclassified)
	split.createDiv({
		cls: 'at-int-split-text',
		text: `Internal ${model.split.internal} · External ${model.split.external} · Unclassified ${model.split.unclassified}`,
	})

	// ranking always renders alongside the descriptive hours/split (no sample gate)
	if (model.ranking.length === 0) {
		root.createDiv({ cls: 'at-int-empty', text: 'No typed reasons yet — jot a few to unlock the ranking' })
		return
	}
	const top = Math.max(1, model.ranking[0].count)
	const ranking = root.createDiv({ cls: 'at-int-ranking' })
	const rankRow = (label: string, count: number): void => {
		const row = ranking.createDiv({ cls: 'at-int-rank' })
		row.createSpan({ cls: 'at-int-rank-label', text: label })
		const track = row.createDiv({ cls: 'at-int-rank-track' })
		const fill = track.createDiv({ cls: 'at-int-rank-fill' })
		fill.style.setProperty('--at-int-w', `${(count / top) * 100}%`)
		row.createSpan({ cls: 'at-int-rank-count', text: String(count) })
	}
	for (const r of model.ranking) rankRow(r.label, r.count)
	if (model.other !== null) rankRow('Other', model.other.count)
}