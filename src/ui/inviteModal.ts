import { App, Modal, Notice } from 'obsidian'
import { CUSTOM_LEAD_MAX_MIN, CUSTOM_LEAD_MIN_MIN, LEAD_PRESETS_MS, parseCustomLead } from '../presence/invite'

/**
 * Lead-time picker for a room focus-together invite (sync-focus design §6.2,
 * UX 1: custom minutes). Four presets plus a custom input (0.5–120 minutes,
 * decimals allowed). Cancel / Esc / close never call back (EstimateModal pattern).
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
			if (i === 2) btn.addClass('mod-cta')
			btn.addEventListener('click', () => {
				this.close()
				this.onPick(leadMs)
			})
		})

		const custom = this.contentEl.createDiv({ cls: 'at-invite-custom' })
		custom.createSpan({ text: 'Custom: ' })
		const input = custom.createEl('input', { type: 'text' })
		input.inputMode = 'decimal'
		input.placeholder = '2.5'
		input.addClass('at-estimate-input')
		custom.createSpan({ text: ' minutes' })
		const ok = custom.createEl('button', { text: 'OK' })
		ok.addClass('mod-cta')
		const commit = (): void => {
			const ms = parseCustomLead(input.value)
			if (ms === null) {
				new Notice(`Enter minutes between ${CUSTOM_LEAD_MIN_MIN} and ${CUSTOM_LEAD_MAX_MIN}`)
				return
			}
			this.close()
			this.onPick(ms)
		}
		ok.addEventListener('click', commit)
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' && !e.isComposing) {
				e.preventDefault()
				commit()
			}
		})
	}

	onClose(): void {
		this.contentEl.empty()
	}
}
