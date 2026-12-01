import { App, FuzzySuggestModal, MarkdownView, Notice } from 'obsidian'
import { anchorFromTask } from '../anchor/editor'
import { ensureBlockId, isInsideCodeFence, newBlockId, parseTaskLine, ParsedTaskLine } from '../anchor/taskLine'
import type { Settings } from '../settings'
import type { Anchor } from '../types'

export interface TaskItem {
	lineNo: number
	parsed: ParsedTaskLine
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
		this.setPlaceholder('Pick a task to anchor this pomodoro')
	}

	getItems(): TaskItem[] {
		return this.items
	}

	getItemText(item: TaskItem): string {
		return item.parsed.text
	}

	onChooseItem(item: TaskItem): void {
		this.chosen = true
		this.onResult(item)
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
	const view = app.workspace.getActiveViewOfType(MarkdownView)
	const file = view?.file
	if (!view || !file) {
		new Notice('Open a note first')
		return null
	}
	const editor = view.editor
	const lines = editor.getValue().split('\n')
	const items: TaskItem[] = []
	for (let i = 0; i < lines.length; i++) {
		if (isInsideCodeFence(lines.slice(0, i))) continue
		const parsed = parseTaskLine(lines[i])
		if (parsed) items.push({ lineNo: i, parsed })
	}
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
