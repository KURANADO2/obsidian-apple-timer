import { collectTaskLines } from '../anchor/taskLine'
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

/** `🍎 3h 20m` / `🍎 45m` / `🍎 0m` (design §5.5) */
export function noteBadgeText(b: NoteBadge): string {
	return `🍎 ${formatHeatmapTotal(b.minutes)}`
}

export function noteBadgeTooltip(b: NoteBadge): string {
	return `${b.count} focus sessions · ${formatHeatmapTotal(b.minutes)}`
}

/** how the task apple count is drawn (polish design 2026-12-13) */
export type TaskAppleStyle = 'multiplier' | 'repeat'

/** `🍎×3` (multiplier, default) or `🍎🍎` (repeat, one apple per session) */
export function taskBadgeText(t: TaskBadge, style: TaskAppleStyle = 'multiplier'): string {
	return style === 'repeat' ? '🍎'.repeat(t.count) : `🍎×${t.count}`
}

export function taskBadgeTooltip(t: TaskBadge): string {
	return `${t.count} sessions · ${t.minutes}m`
}

export interface BadgeTaskLine {
	lineNo: number
	blockId: string
	badge: TaskBadge
}

/**
 * Task lines of one note that carry a block id with a counted badge.
 * collectTaskLines skips code fences in a single O(n) pass, so fake task
 * lines inside ``` never get a decoration (design §6.2).
 */
export function collectBadgeTasks(lines: string[], model: BadgeModel, path: string): BadgeTaskLine[] {
	const tasks = model.get(path)?.tasks
	if (tasks === undefined) return []
	const out: BadgeTaskLine[] = []
	for (const { lineNo, parsed } of collectTaskLines(lines)) {
		if (parsed.blockId === null) continue
		const badge = tasks.get(parsed.blockId)
		if (badge === undefined) continue
		out.push({ lineNo, blockId: parsed.blockId, badge })
	}
	return out
}