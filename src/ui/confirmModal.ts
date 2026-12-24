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

/**
 * Promise wrapper around ConfirmModal that resolves on the user's DECISION, not
 * when the modal opens. Resolves true on yes, false on no, and false on dismiss
 * (Esc/close) so callers never hang. Resolution is idempotent — the close that
 * follows a yes/no click cannot flip the result.
 *
 * Needed by host flows (leaveRoom/rebuildRoomFlow) whose settings button does
 * `host.flow().then(() => tab.update())`: if the flow resolved at modal-open time
 * the tab would refresh before the config actually changed (leave-room bug).
 */
export function confirmAsync(app: App, message: string, labels: { yes: string; no: string }): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false
		const done = (v: boolean): void => {
			if (!settled) {
				settled = true
				resolve(v)
			}
		}
		const modal = new ConfirmModal(app, message, labels, () => done(true), () => done(false))
		const originalClose = modal.onClose.bind(modal)
		modal.onClose = () => {
			originalClose()
			// ConfirmModal's button handlers call close() BEFORE onYes/onNo, so onClose
			// fires first on a yes/no click. Defer the dismiss fallback to a microtask so
			// the synchronous onYes/onNo settles the true result first; a genuine Esc/close
			// (no callback) still resolves false.
			queueMicrotask(() => done(false))
		}
		modal.open()
	})
}
