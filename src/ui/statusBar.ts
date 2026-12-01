import type { TimerEngine } from '../timer/engine'
import { formatClock } from '../format/time'

/**
 * Compact status bar countdown: 🍎 MM:SS while focusing, 🍏 MM:SS on breaks,
 * a bare 🍎 when idle. Paused sessions are dimmed. Click opens the panel.
 */
export class StatusBarDisplay {
	constructor(
		private el: HTMLElement,
		private engine: TimerEngine,
		private onClick?: () => void
	) {
		this.el.addClass('at-statusbar')
		if (this.onClick) {
			this.el.addEventListener('click', () => this.onClick?.())
		}
		this.update()
	}

	update(): void {
		const snap = this.engine.getSnapshot()
		if (snap.phase === 'idle') {
			this.el.setText('🍎')
			this.el.removeClass('at-dimmed')
			this.el.setAttribute('aria-label', 'Apple Timer: ready')
			return
		}
		const remaining =
			snap.running && snap.endsAtMs !== null
				? Math.max(0, snap.endsAtMs - Date.now())
				: snap.remainingMs ?? 0
		const icon = snap.phase === 'focus' ? '🍎' : '🍏'
		this.el.setText(`${icon} ${formatClock(remaining)}`)
		this.el.toggleClass('at-dimmed', !snap.running)
		this.el.setAttribute('aria-label', `Apple Timer: ${icon} ${formatClock(remaining)} remaining`)
	}

	setVisible(visible: boolean): void {
		this.el.style.display = visible ? '' : 'none'
	}
}
