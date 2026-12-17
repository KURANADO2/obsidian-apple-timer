import { App, Editor, FuzzyMatch, FuzzySuggestModal, MarkdownView, Notice } from 'obsidian'
import { anchorFromTask, appendBlockIdViaVault } from '../anchor/editor'
import { ensureBlockId, newBlockId, stripTaskEstimate } from '../anchor/taskLine'
import { buildVaultTaskItems, VaultTaskItem } from '../anchor/vaultTasks'
import type { Settings } from '../settings'
import type { Anchor } from '../types'

/**
 * Fuzzy picker over every open (unchecked standard checkbox) task in the
 * vault (start-anywhere spec §5.3). Lines inside code fences are skipped by
 * the shared collector; custom checkbox states are out of scope.
 */
export class TaskSuggestModal extends FuzzySuggestModal<VaultTaskItem> {
	private chosen = false

	constructor(
		app: App,
		private items: VaultTaskItem[],
		private onResult: (item: VaultTaskItem | null) => void
	) {
		super(app)
		this.setPlaceholder('Pick a task to anchor this session')
	}

	getItems(): VaultTaskItem[] {
		return this.items
	}

	getItemText(item: VaultTaskItem): string {
		return stripTaskEstimate(item.parsed.text)
	}

	/** task text on the main line, vault path as a muted second line */
	renderSuggestion(match: FuzzyMatch<VaultTaskItem>, el: HTMLElement): void {
		el.createDiv({ text: this.getItemText(match.item) })
		el.createDiv({ cls: 'at-picker-path', text: match.item.path })
	}

	onChooseItem(item: VaultTaskItem): void {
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
	selectSuggestion(value: FuzzyMatch<VaultTaskItem>, evt: MouseEvent | KeyboardEvent): void {
		this.chosen = true
		const item = (value as { item?: VaultTaskItem }).item ?? (value as unknown as VaultTaskItem)
		this.onResult(item)
		this.close()
	}

	/**
	 * Defensive: some Obsidian builds route selection through
	 * onChooseSuggestion without reaching onChooseItem. Kept for builds where
	 * this is the live hook.
	 */
	onChooseSuggestion(item: FuzzyMatch<VaultTaskItem>, evt: MouseEvent | KeyboardEvent): void {
		this.chosen = true
		this.onResult(item.item)
	}

	onClose(): void {
		if (!this.chosen) this.onResult(null)
	}
}

/** path → live editor for notes open in a SOURCE-mode markdown view (first
 *  leaf wins). Reading-mode views are excluded: their hidden edit buffer goes
 *  stale while external changes land on disk, and editor.setLine writes would
 *  be discarded on the next mode switch — a dangling blockId anchor. */
function openEditors(app: App): Map<string, Editor> {
	const editors = new Map<string, Editor>()
	app.workspace.iterateAllLeaves((leaf) => {
		const view = leaf.view
		if (view instanceof MarkdownView && view.getMode() === 'source' && view.file && !editors.has(view.file.path)) {
			editors.set(view.file.path, view.editor)
		}
	})
	return editors
}

/**
 * Vault-wide task picker: scan notes with unchecked standard checkboxes
 * (metadata cache prefilter, same rule as the shared parser), read open
 * notes from their LIVE editor buffer and the rest via cachedRead, then
 * fuzzy-search. On pick, append a block reference through the editor when
 * the note is open (never vault.modify a dirty buffer) or via the vault
 * otherwise; a failed append degrades to an anchor without blockId.
 * Resolves null when the vault has no open tasks or the user cancels.
 */
export async function pickTaskAnchorVaultWide(app: App, settings: Settings): Promise<Anchor | null> {
	const editors = openEditors(app)
	const candidates = app.vault.getMarkdownFiles().filter((f) =>
		app.metadataCache.getFileCache(f)?.listItems?.some((li) => li.task === ' ')
	)
	const files = await Promise.all(candidates.map(async (f) => ({
		path: f.path,
		content: editors.get(f.path)?.getValue() ?? (await app.vault.cachedRead(f)),
	})))
	const items = buildVaultTaskItems(files)
	if (items.length === 0) {
		new Notice('Apple Timer: no open tasks in the vault')
		return null
	}

	return new Promise<Anchor | null>((resolve) => {
		new TaskSuggestModal(app, items, (item) => {
			if (!item) {
				resolve(null)
				return
			}
			void (async () => {
				let blockId = item.parsed.blockId
				try {
					if (blockId === null && settings.autoBlockId) {
						// rebuild the map at PICK time: notes opened since the scan
						// get the live-editor path (no vault.modify over a fresh dirty
						// buffer), notes closed since the scan fall back to the vault
						const editor = openEditors(app).get(item.path)
						if (editor) {
							// live-buffer path: re-read the line at pick time; a stale
							// lineNo (buffer edited since the scan) yields blockId ''
							// → degrade to no blockId rather than corrupt the line
							const ensured = ensureBlockId(editor.getLine(item.lineNo), () => newBlockId())
							blockId = ensured.blockId || null
							if (ensured.changed) editor.setLine(item.lineNo, ensured.line)
						} else {
							const id = newBlockId()
							const ok = await appendBlockIdViaVault(app.vault, item.path, item.lineNo, id)
							blockId = ok ? id : null
						}
					}
				} catch {
					// IO failure or a detached editor: spec §5.3 promises degradation,
					// never a hung picker — the anchor simply carries no blockId
					blockId = null
				}
				resolve(anchorFromTask(item.path, item.parsed, blockId))
			})()
		}).open()
	})
}