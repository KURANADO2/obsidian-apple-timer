import { App, FuzzyMatch, FuzzySuggestModal, MarkdownView, Notice } from 'obsidian'
import { anchorFromTask } from '../anchor/editor'
import { collectTaskLines, ensureBlockId, newBlockId, ParsedTaskLine, stripTaskEstimate } from '../anchor/taskLine'
import type { Settings } from '../settings'
import type { Anchor } from '../types'

export interface TaskItem {
	lineNo: number
	parsed: ParsedTaskLine
}

/**
 * The markdown view to pick tasks from: the active one when the editor has
 * focus, otherwise the most recent leaf that shows markdown (clicking panel
 * buttons moves focus away from the editor — the note the user was working
 * in is still the right picker source).
 */
export function resolveMarkdownView(app: App): MarkdownView | null {
	const direct = app.workspace.getActiveViewOfType(MarkdownView)
	if (direct) return direct
	const recent = app.workspace.getMostRecentLeaf()
	return recent?.view instanceof MarkdownView ? recent.view : null
}

/**
 * Fuzzy picker over the checkbox lines of the active markdown file.
 * Lines inside code fences are skipped (Review Focus 2).
 */
export class TaskSuggestModal extends FuzzySuggestModal<TaskItem> {
	private chosen = false

	constructor(
		app: App,
		private items: TaskItem[],
		private onResult: (item: TaskItem | null) => void
	) {
		super(app)
		this.setPlaceholder('Pick a task to anchor this session')
	}

	getItems(): TaskItem[] {
		return this.items
	}

	getItemText(item: TaskItem): string {
		return stripTaskEstimate(item.parsed.text)
	}

	onChooseItem(item: TaskItem): void {
		this.chosen = true
		this.onResult(item)
	}

	/**
	 * Defensive interception of every selection entry point: live testing on
	 * Obsidian 1.15.1 showed the chooser invoking the ISuggestOwner entry
	 * without reaching onChooseItem/onChooseSuggestion, which made picks
	 * resolve null silently. Covering selectSuggestion (and closing here, as
	 * the base implementation would) keeps the picker working across builds;
	 * the Promise resolves once and `chosen` blocks onClose's null fallback.
	 */
	selectSuggestion(value: FuzzyMatch<TaskItem>, evt: MouseEvent | KeyboardEvent): void {
		this.chosen = true
		const item = (value as { item?: TaskItem }).item ?? (value as unknown as TaskItem)
		this.onResult(item)
		this.close()
	}

	/**
	 * Defensive: some Obsidian builds route selection through
	 * onChooseSuggestion without reaching onChooseItem. Kept for builds where
	 * this is the live hook.
	 */
	onChooseSuggestion(item: FuzzyMatch<TaskItem>, evt: MouseEvent | KeyboardEvent): void {
		this.chosen = true
		this.onResult(item.item)
	}

	onClose(): void {
		if (!this.chosen) this.onResult(null)
	}
}

/**
 * Open the task picker against the active markdown view and resolve the chosen
 * task as an Anchor (appending a block reference when configured). Resolves
 * null when there is no markdown view, no task lines, or the user cancels.
 */
export async function pickTaskAnchorViaModal(app: App, settings: Settings): Promise<Anchor | null> {
	// the panel itself steals focus when its buttons are clicked, so the
	// *active* view is usually the timer panel — fall back to the most recent
	// leaf holding a markdown view (the note the user was actually working in)
	const view = resolveMarkdownView(app)
	const file = view?.file
	if (!view || !file) {
		new Notice('Open a note first')
		return null
	}
	const editor = view.editor
	const lines = editor.getValue().split('\n')
	// single-pass collection, skips fenced code (Review Focus 2, review I4)
	const items: TaskItem[] = collectTaskLines(lines)
	if (items.length === 0) {
		new Notice('Apple Timer: no checkbox tasks in this note')
		return null
	}

	return new Promise<Anchor | null>((resolve) => {
		new TaskSuggestModal(app, items, (item) => {
			if (!item) {
				resolve(null)
				return
			}
			let blockId = item.parsed.blockId
			if (blockId === null && settings.autoBlockId) {
				const ensured = ensureBlockId(editor.getLine(item.lineNo), () => newBlockId())
				blockId = ensured.blockId
				if (ensured.changed) editor.setLine(item.lineNo, ensured.line)
			}
			resolve(anchorFromTask(file.path, item.parsed, blockId))
		}).open()
	})
}
