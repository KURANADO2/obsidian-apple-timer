import { App, Modal, Notice } from 'obsidian'

/**
 * Custom estimate input (est-vs-actual design §5). Empty input + OK clears
 * the estimate; a non-integer or < 1 shows a Notice and keeps the modal open.
 * Cancel / Esc / close never call back (PromptTextModal pattern, main.ts).
 */
export class EstimateModal extends Modal {
	constructor(
		app: App,
		private current: number | null,
		private onResult: (n: number | null) => void
	) {
		super(app)
	}

	onOpen(): void {
		this.titleEl.setText('Estimate this task')
		const input = this.contentEl.createEl('input', { type: 'text' })
		// text + numeric inputmode, not type=number: no scroll-wheel accidents
		input.inputMode = 'numeric'
		input.placeholder = 'Apples (leave empty to clear)'
		input.addClass('at-estimate-input')
		if (this.current !== null) input.value = String(this.current)
		input.addEventListener('keydown', (e) => {
			// isComposing guard: an IME candidate confirmation is not a submit
			// (quick-note precedent, commit a24a66d)
			if (e.key === 'Enter' && !e.isComposing) {
				e.preventDefault()
				this.commit(input.value)
			}
		})
		const row = this.contentEl.createDiv({ cls: 'at-modal-buttons' })
		const ok = row.createEl('button', { text: 'OK' })
		ok.addClass('mod-cta')
		ok.addEventListener('click', () => this.commit(input.value))
		const cancel = row.createEl('button', { text: 'Cancel' })
		cancel.addEventListener('click', () => this.close())
		input.focus()
	}

	private commit(raw: string): void {
		const trimmed = raw.trim()
		if (trimmed === '') {
			this.close()
			this.onResult(null)
			return
		}
		const n = Number(trimmed)
		if (!Number.isInteger(n) || n < 1) {
			new Notice('Enter a whole number of apples (1 or more)')
			return
		}
		// est①: beyond MAX_SAFE_INTEGER the decimal string turns exponential
		// (String(1e21) === "1e+21"), which the est field parser cannot read back —
		// a dead field. Reject it here so only round-trippable counts are written.
		if (n > Number.MAX_SAFE_INTEGER) {
			new Notice('That estimate is too large — enter a smaller whole number')
			return
		}
		this.close()
		this.onResult(n)
	}

	onClose(): void {
		this.contentEl.empty()
	}
}