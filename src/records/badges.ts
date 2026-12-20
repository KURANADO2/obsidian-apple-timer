import { collectTaskLines, parseTaskEstimate } from '../anchor/taskLine'
import type { SessionRecord } from '../types'
import { formatHeatmapTotal } from './heatmap'
import { isOwnDoneFocus } from './stats'

/** per-block-id accumulation inside one note (attention badges design §6.1) */
export interface TaskBadge {
	count: number
	minutes: number
}

/** one note's attention total: note-level and task-level anchors both count */
export interface NoteBadge {
	minutes: number
	count: number
	tasks: Map<string, TaskBadge>
}

/** key = vault path including `.md`; notes with zero counted rows are absent */
export type BadgeModel = Map<string, NoteBadge>

/**
 * Aggregate own done focus rows (isOwnDoneFocus — the same predicate as the
 * heatmap and the panel today summary) per anchor path. Rows without an
 * anchor have no home on the map and are ignored (design §5).
 */
export function buildBadgeModel(records: SessionRecord[], ownAuthor: string): BadgeModel {
	const model: BadgeModel = new Map()
	for (const r of records) {
		if (!isOwnDoneFocus(r, ownAuthor) || r.taskPath === null) continue
		let note = model.get(r.taskPath)
		if (note === undefined) {
			note = { minutes: 0, count: 0, tasks: new Map() }
			model.set(r.taskPath, note)
		}
		note.minutes += r.durationMinutes
		note.count += 1
		if (r.taskBlockId !== null) {
			const task = note.tasks.get(r.taskBlockId) ?? { count: 0, minutes: 0 }
			task.count += 1
			task.minutes += r.durationMinutes
			note.tasks.set(r.taskBlockId, task)
		}
	}
	return model
}

/**
 * Deterministic content signature of a badge model (A1, P4 polish): the
 * flush short-circuit key. Insertion order never matters (paths and task ids
 * are sorted); any count/minutes change at note or task level changes it.
 * null (badges off / no model yet) has its own signature.
 */
export function badgeModelSignature(model: BadgeModel | null): string {
	if (model === null) return 'null'
	const parts: string[] = []
	for (const path of [...model.keys()].sort()) {
		const note = model.get(path)
		if (note === undefined) continue
		const tasks = [...note.tasks.keys()].sort()
			.map((id) => {
				const t = note.tasks.get(id)
				return t === undefined ? '' : `${id}=${t.count}/${t.minutes}`
			})
			.join(',')
		parts.push(`${path}|${note.count}|${note.minutes}|${tasks}`)
	}
	// newline cannot occur in vault paths or block ids — unambiguous separator
	return parts.join('\n')
}

/** `🍎 3h 20m` / `🍎 45m` / `🍎 0m` (design §5.5) */
export function noteBadgeText(b: NoteBadge): string {
	return `🍎 ${formatHeatmapTotal(b.minutes)}`
}

export function noteBadgeTooltip(b: NoteBadge): string {
	return `${b.count} focus sessions · ${formatHeatmapTotal(b.minutes)}`
}

/** how the task apple count is drawn (polish design 2026-12-13) */
export type TaskAppleStyle = 'multiplier' | 'repeat'

/**
 * `🍎×3` (multiplier, default) or one apple per session (repeat).
 * With an estimate: `🎯 2 · 🍎×3`, or `🎯 2` alone before the first session
 * (est-vs-actual design §6; badge-icon design 2026-12-15 — 🎯 reads as
 * "planned", the dataview estimate chip is hidden so this is the single
 * estimate display).
 */
export function taskBadgeText(t: TaskBadge, style: TaskAppleStyle = 'multiplier', est: number | null = null): string {
	const base = style === 'repeat' ? '🍎'.repeat(t.count) : `🍎×${t.count}`
	if (est === null) return base
	return t.count > 0 ? `🎯 ${est} · ${base}` : `🎯 ${est}`
}

export function taskBadgeTooltip(t: TaskBadge, est: number | null = null): string {
	const base = `${t.count} sessions · ${t.minutes}m`
	return est === null ? base : `Planned ${est} → ${base}`
}

export interface BadgeTaskLine {
	lineNo: number
	/** null for an estimated task that has no block reference yet */
	blockId: string | null
	badge: TaskBadge
	est: number | null
}

/**
 * Task lines of one note that carry a counted badge or an estimate.
 * collectTaskLines skips code fences in a single O(n) pass, so fake task
 * lines inside ``` never get a decoration (design §6.2). Est-only tasks
 * (no records, possibly no block id) still surface so a freshly written
 * estimate is immediately visible (est-vs-actual design §6).
 */
export function collectBadgeTasks(lines: string[], model: BadgeModel, path: string): BadgeTaskLine[] {
	const tasks = model.get(path)?.tasks
	const out: BadgeTaskLine[] = []
	for (const { lineNo, parsed } of collectTaskLines(lines)) {
		const est = parseTaskEstimate(parsed.text)
		const badge = parsed.blockId !== null ? tasks?.get(parsed.blockId) : undefined
		if (badge === undefined && est === null) continue
		out.push({ lineNo, blockId: parsed.blockId, badge: badge ?? { count: 0, minutes: 0 }, est })
	}
	return out
}