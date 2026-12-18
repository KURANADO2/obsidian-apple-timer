import { App, Modal } from 'obsidian'
import { LEAD_PRESETS_MS } from '../presence/invite'

/**
 * Lead-time picker for a room focus-together invite (sync-focus design §6.2).
 * Four presets; 30s is the propagation floor (one poll cycle). Cancel / Esc /
 * close never call back (EstimateModal pattern).
 */
export class InviteModal extends Modal {
	constructor(app: App, private onPick: (leadMs: number) => void) {
		super(app)
	}

	onOpen(): void {
		this.titleEl.setText('Focus together in…')
		const row = this.contentEl.createDiv({ cls: 'at-modal-buttons' })
		const labels = ['30 seconds', '1 minute', '5 minutes', '10 minutes']
		LEAD_PRESETS_MS.forEach((leadMs, i) => {
			const btn = row.createEl('button', { text: labels[i] ?? `${leadMs / 1000}s` })
			if (i === 2) btn.addClass('mod-cta') // 5 minutes — the proposal's default cadence
			btn.addEventListener('click', () => {
				this.close()
				this.onPick(leadMs)
			})
		})
	}

	onClose(): void {
		this.contentEl.empty()
	}
}