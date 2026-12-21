/**
 * Pure geometry for the stats-row drag preview (FLIP shifts, 2026-12-21):
 * while a row is dragged, the rows it passes animate out of the way; the
 * real reorder commits only on drop. Zero obsidian imports — settings.ts
 * wires these into the HTML5 DnD handlers.
 */
import { dragDropIndex } from '../records/statsNote'

export interface DragRect {
	top: number
	height: number
}

/**
 * Original index of the first row whose midpoint lies below the pointer —
 * i.e. the row the dragged item would land BEFORE. Pointer below every
 * midpoint → rects.length (append at end). Uses the rects cached at
 * dragstart, so live transforms never feed back into the hit test.
 */
export function dragInsertBefore(y: number, rects: readonly DragRect[]): number {
	for (let i = 0; i < rects.length; i++) {
		if (y < rects[i].top + rects[i].height / 2) return i
	}
	return rects.length
}

/** insert-before position → post-removal landing index (moveStatsView coords), clamped */
export function dragVirtualTarget(from: number, insertBefore: number, count: number): number {
	return Math.max(0, Math.min(dragDropIndex(from, insertBefore), count - 1))
}

/**
 * translateY for the row at `index` while `from` is dragged to `virtualTo`:
 * rows between the source and the landing spot shift by the dragged row's
 * height (up when dragging down, down when dragging up); everyone else —
 * including the dimmed source row — stays put. 0 = no transform.
 */
export function dragShift(from: number, virtualTo: number, index: number, height: number): number {
	if (index === from || virtualTo === from) return 0
	if (virtualTo > from && index > from && index <= virtualTo) return -height
	if (virtualTo < from && index >= virtualTo && index < from) return height
	return 0
}