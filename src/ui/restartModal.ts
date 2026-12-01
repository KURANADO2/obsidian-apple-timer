import { App, Modal } from 'obsidian'
import { formatDateTime } from '../format/time'
import type { SessionRecord } from '../types'

/**
 * Shown at startup when a focus session fully elapsed while Obsidian was
 * closed (spec §8.1.7). The user rules done/abandoned; closing the dialog
 * without choosing counts as abandoned.
 */
export class ExpiredSessionModal extends Modal {
	private resolved = false

	constructor(
		app: App,
		private record: SessionRecord,
		private onResolve: (status: 'done' | 'abandoned') => void
	) {
		super(app)
	}

	onOpen(): void {
		this.titleEl.setText('Unfinished focus session found')

		const start = formatDateTime(this.record.startMs)
		const end = formatDateTime(this.record.endMs)
		const title = this.record.title.trim() === '' ? 'untitled' : this.record.title
		this.contentEl.createEl('p', {
			text: `A focus session (${title}) ran from ${start} to ${end} while Obsidian was closed. Did you complete it?`,
		})

		const row = this.contentEl.createDiv({ cls: 'at-modal-buttons' })
		const completed = row.createEl('button', { text: 'Completed' })
		completed.addClass('mod-cta')
		completed.addEventListener('click', () => {
			this.resolved = true
			this.onResolve('done')
			this.close()
		})
		const abandoned = row.createEl('button', { text: 'Abandoned' })
		abandoned.addEventListener('click', () => {
			this.resolved = true
			this.onResolve('abandoned')
			this.close()
		})
	}

	onClose(): void {
		this.contentEl.empty()
		// dismissed without ruling → abandoned (spec §8.1.7)
		if (!this.resolved) {
			this.onResolve('abandoned')
		}
	}
}
