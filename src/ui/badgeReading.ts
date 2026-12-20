import { App, MarkdownView } from 'obsidian'
import { EST_FIELD_RE, parseTaskEstimate, parseTaskLine } from '../anchor/taskLine'
import { isAppleChildLine } from '../records/format'
import { taskBadgeText, taskBadgeTooltip } from '../records/badges'
import type { BadgeModel, TaskAppleStyle, TaskBadge } from '../records/badges'

/**
 * Reading-view task badges (design §6.4, revised by GUI verification
 * 2026-12-13): block wrappers (el-ul, el-p, …) are the preview sizer's direct
 * children, one per top-level markdown block, in source order. The metadata
 * cache's `sections` give each top-level block's start line, so zipping the
 * two yields the source scope per wrapper — no post-processor seeding, no
 * dependence on Obsidian's preview render cache (which survives plugin
 * reloads and would starve a post-processor-based map).
 *
 * `data-line` on a rendered task item is relative to its block, so the source
 * line = section start + data-line. A count mismatch between wrappers and
 * sections (exotic blocks) skips the view gracefully rather than risk
 * mis-attributed counts.
 */

/** idempotent upsert/remove of one task's badge span */
function setTaskBadge(li: HTMLElement, badge: TaskBadge | null, style: TaskAppleStyle, est: number | null): void {
	const existing = li.querySelector<HTMLElement>(':scope > .at-badge-task')
	if (badge === null) {
		existing?.remove()
		return
	}
	const span = existing ?? createSpan({ cls: 'at-badge-task' })
	span.className = style === 'repeat' ? 'at-badge-task at-badge-repeat' : 'at-badge-task'
	span.textContent = taskBadgeText(badge, style, est)
	span.setAttribute('title', taskBadgeTooltip(badge, est))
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
	enabled: boolean,
	style: TaskAppleStyle
): void {
	root.querySelectorAll<HTMLElement>('li.task-list-item').forEach((li) => {
		const dl = Number(li.dataset.line)
		if (!Number.isFinite(dl)) return // DOM contract gap: silent skip
		const src = lines[lineStart + dl]
		if (src === undefined) return
		const parsed = parseTaskLine(src)
		if (parsed === null) {
			setTaskBadge(li, null, style, null)
			return
		}
		// est-only tasks (no records, possibly no block id) still get a badge,
		// mirroring collectBadgeTasks in the editor (est-vs-actual design §6)
		const est = enabled ? parseTaskEstimate(parsed.text) : null
		const badge = enabled && parsed.blockId !== null
			? (model?.get(path)?.tasks.get(parsed.blockId) ?? null)
			: null
		if (badge === null && est === null) {
			setTaskBadge(li, null, style, null)
			return
		}
		setTaskBadge(li, badge ?? { count: 0, minutes: 0 }, style, est)
	})
}

/** markdown leaves that get badges: every window and split (popouts and
    sidebars included — CM extensions are global, so excluding them here
    would leave half-wired windows); only transient hover popovers are out
    (review Important 1, 2026-12-13) */
export function badgeLeafViews(app: App): MarkdownView[] {
	const out: MarkdownView[] = []
	for (const leaf of app.workspace.getLeavesOfType('markdown')) {
		if (!(leaf.view instanceof MarkdownView)) continue
		if (leaf.view.containerEl.closest('.hover-popover') !== null) continue
		out.push(leaf.view)
	}
	return out
}

/** sections that render as a top-level block wrapper in reading view */
const HIDDEN_SECTION_TYPES = new Set(['yaml', 'comment'])

/**
 * Strip the raw estimate field from a reading-view task item's text nodes.
 * With dataview installed the field is already a chip (hidden by CSS), so
 * this is a no-op; without it the literal `(est:: 3)` would show next to the
 * 🎯 badge. code/pre subtrees and our own badge span are left untouched.
 * Reuses taskLine's EST_FIELD_RE (one source; est③ compact-variant tolerant).
 */
function stripEstimateText(li: HTMLElement): void {
	const walker = li.ownerDocument.createTreeWalker(li, NodeFilter.SHOW_TEXT, {
		acceptNode(node: Node): number {
			const parent = node.parentElement
			if (parent !== null && parent.closest('code, pre, .at-badge-task') !== null) return NodeFilter.FILTER_REJECT
			return NodeFilter.FILTER_ACCEPT
		},
	})
	const nodes: Text[] = []
	while (walker.nextNode()) nodes.push(walker.currentNode as Text)
	for (const node of nodes) {
		const value = node.nodeValue ?? ''
		const next = value.replace(EST_FIELD_RE, '')
		if (next !== value) node.nodeValue = next
	}
}

export async function readingPass(app: App, model: BadgeModel | null, enabled: boolean, style: TaskAppleStyle): Promise<void> {
	for (const view of badgeLeafViews(app)) {
		if (view.getMode() !== 'preview' || view.file === null) continue
		if (!enabled) removeReadingBadges(view.containerEl)
		const file = view.file
		const sections = (app.metadataCache.getFileCache(file)?.sections ?? [])
			.filter((s) => !HIDDEN_SECTION_TYPES.has(s.type))
		const lines = (await app.vault.cachedRead(file)).split('\n')
		view.containerEl.querySelectorAll<HTMLElement>('.markdown-preview-sizer').forEach((sizer) => {
			// transcluded inner previews belong to another file: not our note's text
			if (sizer.closest('.markdown-embed') !== null) return
			const wrappers = Array.from(sizer.children).filter((c) => c.className.startsWith('el-'))
			if (wrappers.length === 0 || wrappers.length !== sections.length) return
			wrappers.forEach((wrapper, i) => {
				if (wrapper.querySelector('.markdown-embed') !== null) return // embed block: skip
				const lineStart = sections[i].position.start.line
				if (enabled) annotateItems(wrapper, lines, lineStart, file.path, model, enabled, style)
				// child-line spacing is orthogonal to the badge switches: tag
				// even when badges are off (polish review Important 3)
				wrapper.querySelectorAll<HTMLElement>('li').forEach((li) => {
					const dl = Number(li.dataset.line)
					if (!Number.isFinite(dl)) return
					const src = lines[lineStart + dl]
					if (src === undefined) return
					li.classList.toggle('at-child-line', isAppleChildLine(src))
					// estimate text stripping is orthogonal to the badge switches too.
					// A3: the literal '(est::' prefix is invariant in EST_FIELD_RE
					// (compact variant included) — skip the walker for the ~99% of
					// items without it; code/pre rejection inside stays authoritative
					if (li.textContent.includes('(est::')) stripEstimateText(li)
				})
			})
		})
	}
}

export function removeReadingBadges(root: ParentNode): void {
	root.querySelectorAll('.at-badge-task').forEach((el) => el.remove())
}

/** plugin unload only: drop the spacing tags together with the badges */
export function removeChildLineTags(root: ParentNode): void {
	root.querySelectorAll('.at-child-line').forEach((el) => el.classList.remove('at-child-line'))
}