import { App, MarkdownView } from 'obsidian'
import type { MarkdownPostProcessorContext } from 'obsidian'
import { parseTaskLine } from '../anchor/taskLine'
import { taskBadgeText, taskBadgeTooltip } from '../records/badges'
import type { BadgeModel, TaskBadge } from '../records/badges'

/**
 * section element → its source scope. `data-line` on a rendered task item is
 * relative to its section, while getSectionInfo().text is the WHOLE file
 * (spike 2026-12-13), so the source line = lineStart + data-line. sourcePath
 * rides along so transcluded sections (rendered inside a host note but
 * belonging to another file) can be skipped instead of borrowing the host's
 * line offsets (design §6.4, ruling 2026-12-13).
 */
const sectionMap = new WeakMap<Element, { lineStart: number; sourcePath: string }>()

/** idempotent upsert/remove of one task's badge span */
function setTaskBadge(li: HTMLElement, badge: TaskBadge | null): void {
	const existing = li.querySelector<HTMLElement>(':scope > .at-badge-task')
	if (badge === null) {
		existing?.remove()
		return
	}
	const span = existing ?? createSpan({ cls: 'at-badge-task' })
	span.textContent = taskBadgeText(badge)
	span.setAttribute('title', taskBadgeTooltip(badge))
	if (existing === null) {
		// before a nested child list, so the badge rides on the task's own line
		const nested = li.querySelector(':scope > ul')
		if (nested !== null) li.insertBefore(span, nested)
		else li.appendChild(span)
	}
}

function annotateItems(
	root: ParentNode,
	lines: string[],
	lineStart: number,
	path: string,
	model: BadgeModel | null,
	enabled: boolean
): void {
	root.querySelectorAll<HTMLElement>('li.task-list-item').forEach((li) => {
		const dl = Number(li.dataset.line)
		if (!Number.isFinite(dl)) return // DOM contract gap: silent skip
		const src = lines[lineStart + dl]
		if (src === undefined) return
		const parsed = parseTaskLine(src)
		if (parsed === null || parsed.blockId === null) {
			setTaskBadge(li, null)
			return
		}
		const badge = enabled ? (model?.get(path)?.tasks.get(parsed.blockId) ?? null) : null
		setTaskBadge(li, badge)
	})
}

function rootMarkdownViews(app: App): MarkdownView[] {
	const out: MarkdownView[] = []
	for (const leaf of app.workspace.getLeavesOfType('markdown')) {
		if (leaf.getRoot() !== app.workspace.rootSplit) continue // popovers excluded
		if (leaf.view instanceof MarkdownView) out.push(leaf.view)
	}
	return out
}

/** first render: post-processor hook (design §6.4.1) */
export function annotateReadingSection(
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
	app: App,
	model: BadgeModel | null,
	enabled: boolean
): void {
	const sec = ctx.getSectionInfo(el)
	if (sec === null) return
	const host = rootMarkdownViews(app).find((v) => v.containerEl.contains(el))
	if (host === undefined || host.file === null) return
	if (ctx.sourcePath !== host.file.path) return // transclusion: not our note's text
	sectionMap.set(el, { lineStart: sec.lineStart, sourcePath: ctx.sourcePath })
	annotateItems(el, sec.text.split('\n'), sec.lineStart, host.file.path, model, enabled)
}

/** live refresh: record changes do not re-run post-processors (design §6.4.2) */
export async function readingPass(app: App, model: BadgeModel | null, enabled: boolean): Promise<void> {
	for (const view of rootMarkdownViews(app)) {
		if (view.getMode() !== 'preview' || view.file === null) continue
		if (!enabled) {
			removeReadingBadges(view.containerEl)
			continue
		}
		const lines = (await app.vault.cachedRead(view.file)).split('\n')
		view.containerEl.querySelectorAll<HTMLElement>('.markdown-preview-section').forEach((section) => {
			const info = sectionMap.get(section)
			if (info === undefined || info.sourcePath !== view.file?.path) return
			annotateItems(section, lines, info.lineStart, info.sourcePath, model, enabled)
		})
	}
}

export function removeReadingBadges(root: ParentNode): void {
	root.querySelectorAll('.at-badge-task').forEach((el) => el.remove())
}