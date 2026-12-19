import { formatClock } from '../../format/time'
import type { InviteReleaseReason, InviteRowModel } from '../../presence/invite'
import type { PanelComponent, PanelCtx, PanelState } from './types'

/**
 * The slim sync-focus row directly under the ring (design 2026-12-18 §5.4).
 * One line of small text + inline action buttons — never a second ring.
 * Structure cadence rebuilds on kind/identity/count changes; the second
 * cadence patches ONLY the clock span (same diff discipline as peers).
 * null model = zero UI trace (the row node is removed, not just emptied).
 */

const RELEASE_TEXT: Record<InviteReleaseReason, string> = {
	'inviter-left': 'Inviter left — invite cancelled',
	cancelled: 'Invite cancelled by the inviter',
	replaced: 'Invite replaced by a newer one',
	expired: 'Invite expired',
	revoked: 'Invite is no longer active',
	unreachable: 'Inviter unreachable — invite released',
}

export function createInviteRowComponent(): PanelComponent {
	let host: HTMLElement | null = null
	let ctx: PanelCtx | null = null
	let row: HTMLElement | null = null
	let clockEl: HTMLElement | null = null
	let joinBtn: HTMLButtonElement | null = null
	let lastSig: string | null = null
	let lastClockText = ''

	function addButton(parent: HTMLElement, label: string, action: 'join' | 'leave' | 'ignore' | 'cancel', disabled = false): HTMLButtonElement {
		const btn = parent.createEl('button', { cls: 'at-btn at-invite-btn', text: label })
		btn.disabled = disabled
		btn.addEventListener('click', () => ctx?.syncInviteAction?.(action))
		return btn
	}

	function addClock(m: InviteRowModel): void {
		lastClockText = formatClock(m.remainingMs)
		clockEl = row!.createSpan({ cls: 'at-invite-clock', text: lastClockText })
	}

	return {
		mount(h: HTMLElement, c: PanelCtx): void {
			host = h
			ctx = c
			row = null
			clockEl = null
			joinBtn = null
			lastSig = null
			lastClockText = ''
		},

		dispose(): void {
			row?.remove()
			row = null
			clockEl = null
			joinBtn = null
			host = null
			ctx = null
			lastSig = null
		},

		onStructure(s: PanelState): void {
			const m = s.syncInvite
			if (m === null) {
				row?.remove()
				row = null
				clockEl = null
				joinBtn = null
				lastSig = null
				return
			}
			const sig = [
				m.kind, m.inviteId, m.inviterName, m.canJoin, m.joinedOnOtherDevice,
				m.joinerCount, m.participantCount, m.releaseReason,
				m.costWarningMs === null ? 'nowarn' : Math.ceil(m.costWarningMs / 60_000),
			].join('|')
			if (sig === lastSig && row !== null) return
			lastSig = sig
			row?.remove()
			row = host!.createDiv({ cls: 'at-invite-row' })
			clockEl = null
			joinBtn = null
			const text = row.createSpan({ cls: 'at-invite-text' })

			switch (m.kind) {
				case 'offer': {
					text.setText(`${m.inviterName} invites you to focus together · starts in `)
					addClock(m)
					if (m.costWarningMs !== null) {
						const mins = Math.ceil(m.costWarningMs / 60_000)
						// the warning must match what yielding actually does (I4):
						// a focus is logged as fallen, a break is skipped with no record
						const warn = m.costWarningKind === 'break'
							? ` Your break (${mins}m left) will be skipped when the session starts`
							: ` Your current session (${mins}m left) will be interrupted at start (logged as fallen)`
						row.createSpan({ cls: 'at-invite-warn', text: warn })
					}
					const actions = row.createSpan({ cls: 'at-invite-row-actions' })
					joinBtn = addButton(actions, 'Join', 'join', !m.canJoin)
					addButton(actions, 'Ignore', 'ignore')
					break
				}
				case 'joined': {
					if (m.joinedOnOtherDevice) {
						text.setText(`Joined on another device — focus together with ${m.inviterName}`)
					} else {
						text.setText(`⏳ Starting with ${m.inviterName} in `)
						addClock(m)
						const actions = row.createSpan({ cls: 'at-invite-row-actions' })
						addButton(actions, 'Leave', 'leave')
					}
					break
				}
				case 'host': {
					text.setText('Focus together · starts in ')
					addClock(m)
					row.createSpan({ cls: 'at-invite-count', text: ` · ${m.joinerCount} joined` })
					const actions = row.createSpan({ cls: 'at-invite-row-actions' })
					addButton(actions, 'Cancel', 'cancel')
					break
				}
				case 'synced': {
					// names answer "who am I focusing with" for host and joiner alike
					// (UX 2); cap at two names + remainder to keep the single line
					const names = m.participantNames
					if (names.length === 0) {
						text.setText('Focusing together')
					} else {
						const shown = names.slice(0, 2).join(', ')
						const rest = names.length - 2
						text.setText(`Focusing with ${shown}${rest > 0 ? ` +${rest}` : ''}`)
					}
					// Leave exits the GROUP, not the focus session — the local
					// session runs on; only the synced broadcast stops (user report:
					// the host-refusal Notice said "leave" but no entry existed)
					{
						const actions = row.createSpan({ cls: 'at-invite-row-actions' })
						const btn = actions.createEl('button', { cls: 'at-btn at-invite-btn', text: 'Leave' })
						btn.setAttribute('title', 'Leave the group — your focus session continues')
						btn.addEventListener('click', () => ctx?.syncInviteAction?.('leave'))
					}
					break
				}
				case 'released': {
					text.setText(RELEASE_TEXT[m.releaseReason ?? 'expired'])
					break
				}
			}
		},

		onSecond(s: PanelState): void {
			const m = s.syncInvite
			if (m === null || clockEl === null) return
			const t = formatClock(m.remainingMs)
			if (t !== lastClockText) {
				clockEl.setText(t)
				lastClockText = t
			}
			// relay down + engine idle produces no structure events: the Join
			// gate must still track canJoin each second (§13.2.5)
			if (m.kind === 'offer' && joinBtn !== null) joinBtn.disabled = !m.canJoin
		},
	}
}