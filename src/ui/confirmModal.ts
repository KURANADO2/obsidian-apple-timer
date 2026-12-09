import { App, Modal } from 'obsidian'

/**
 * yes/no confirmation with caller-chosen button labels — pairing-string import
 * asks before overwriting relay config; the member list asks before forgetting
 * a contact.
 */
export class ConfirmModal extends Modal {
	constructor(
		app: App,
		private text: string,
		private labels: { yes: string; no: string },
		private onYes: () => void,
		private onNo: () => void = () => {}
	) {
		super(app)
	}

	onOpen(): void {
		this.titleEl.setText('Apple Timer')
		this.contentEl.createEl('p', { text: this.text })
		const row = this.contentEl.createDiv({ cls: 'at-modal-buttons' })
		const yes = row.createEl('button', { text: this.labels.yes })
		yes.addClass('mod-cta')
		yes.addEventListener('click', () => {
			this.close()
			this.onYes()
		})
		const no = row.createEl('button', { text: this.labels.no })
		no.addEventListener('click', () => {
			this.close()
			this.onNo()
		})
	}

	onClose(): void {
		this.contentEl.empty()
	}
}
