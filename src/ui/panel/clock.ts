import { formatClock } from '../../format/time'
import { clampDurationMs, parseDurationInput } from '../../timer/duration'
import { durationEditWhich, resolveRemaining } from '../viewHelpers'
import type { PanelComponent, PanelCtx, PanelState } from './types'

/**
 * Per-second clock digit component (design §5.4/§5.6) — owns ONLY the big
 * .at-clock digits and their in-place duration editor (click / Enter / Esc /
 * blur, design 2026-12-14). The surrounding .at-ring-center layout, the phase
 * label and the center-wide wheel gesture stay view-owned (the wheel reads the
 * shared clockEditing flag through the view-level interaction layer).
 *
 * Cadences:
 * - onSecond: flip the digits to formatClock(remainingDisplayMs) on the aligned
 *   whole-second chain — UNLESS the editor is open (the edit guard: the digits
 *   then show the user's in-progress text, never overwritten by a tick).
 * - onStructure: immediate refresh on every structure dispatch (ruling R-c),
 *   and the phase-change cancel: a phase shift underneath an open editor
 *   (auto-start, another window) closes it WITHOUT committing (§5.6).
 *
 * The editing flag lives in the view-level interaction layer (§8 R4): the clock
 * component reads/writes ctx.interaction.clockEditing, the shared field owned by
 * interaction.ts (Task 5 normalized it off the view's private field). All
 * formatting/parsing/clamping math stays in the pure helpers (formatClock /
 * parseDurationInput / clampDurationMs / resolveRemaining) — this module is thin
 * DOM glue with zero obsidian imports. mount is re-entrant after dispose (§8 R3③).
 */
export interface ClockComponent extends PanelComponent {
	/** the live in-place edit value in ms (parsed editor text); null when not
	 * editing or the half-typed text does not parse — the view folds this into
	 * PanelState.remainingDisplayMs so the snapshot carries what the digits show */
	editValueMs(): number | null
}

export function createClockComponent(): ClockComponent {
	let ctx: PanelCtx | null = null
	let clockEl: HTMLElement | null = null

	/** teardown only; clears the flag FIRST so a trailing blur is inert (RF5) */
	const endEdit = (): void => {
		if (ctx === null || clockEl === null) return
		ctx.interaction.clockEditing = false
		clockEl.contentEditable = 'false'
		clockEl.removeClass('at-clock-editing')
	}

	/** restore the digits from live engine state after an edit closes without
	 * an engine event (Esc / invalid input / phase-change cancel) — the same
	 * resolveRemaining math render() uses, so the clock never shows stale text */
	const restoreClock = (): void => {
		if (ctx === null || clockEl === null) return
		const total = ctx.engine.plannedTotalMs()
		const remaining = resolveRemaining(ctx.engine.getSnapshot(), total, Date.now())
		clockEl.setText(formatClock(remaining))
		clockEl.toggleClass('at-clock-editable', ctx.engine.isDurationEditable())
	}

	/** click on the clock in a waiting window → edit the big digits IN PLACE via
	 * contenteditable: same metrics and same position, no separate narrow box
	 * (user feedback 2026-12-14: the old appended input sat below and truncated) */
	const openEditor = (): void => {
		if (ctx === null || clockEl === null) return
		if (ctx.interaction.clockEditing || !ctx.engine.isDurationEditable()) return
		ctx.interaction.clockEditing = true
		clockEl.contentEditable = 'plaintext-only'
		clockEl.addClass('at-clock-editing')
		clockEl.focus()
		// select all so the first keystroke replaces the whole MM:SS
		const doc = clockEl.ownerDocument
		const sel = doc.defaultView?.getSelection()
		if (sel) {
			const range = doc.createRange()
			range.selectNodeContents(clockEl)
			sel.removeAllRanges()
			sel.addRange(range)
		}
	}

	/** parse + clamp + hand to the engine; invalid input just restores the clock */
	const commitEditor = (): void => {
		if (ctx === null || clockEl === null) return
		if (!ctx.interaction.clockEditing) return
		const ms = parseDurationInput(clockEl.getText())
		endEdit()
		if (ms === null) {
			restoreClock()
			return
		}
		// which duration the waiting window edits: idle → next focus, break → this break
		const which = durationEditWhich(ctx.engine.getSnapshot().phase)
		ctx.engine.editPendingDuration(clampDurationMs(ms, which, ctx.getSettings().secondsMode))
	}

	/** Esc: restore the clock, engine untouched */
	const cancelEdit = (): void => {
		if (ctx === null || !ctx.interaction.clockEditing) return
		endEdit()
		restoreClock()
	}

	const onKeydown = (e: KeyboardEvent): void => {
		if (ctx === null || !ctx.interaction.clockEditing) return
		if (e.key === 'Enter') {
			e.preventDefault()
			commitEditor()
		} else if (e.key === 'Escape') {
			e.preventDefault()
			cancelEdit()
		}
	}

	/** the shared digit write for both cadences: the edit guard skips setText
	 * while the editor is open; the editable affordance class tracks the state */
	const refresh = (s: PanelState): void => {
		if (ctx === null || clockEl === null) return
		if (!ctx.interaction.clockEditing) clockEl.setText(formatClock(s.remainingDisplayMs))
		clockEl.toggleClass('at-clock-editable', s.durationEditable && !ctx.interaction.clockEditing)
	}

	return {
		mount(host: HTMLElement, c: PanelCtx): void {
			// self-guard: a double mount without dispose must not leak the old digits
			// nor a dangling edit flag — close the editor the previous mount may have
			// left open (Task 5 carry: the shared flag would otherwise wedge the new
			// mount's click/wheel guards, same rationale as dispose)
			if (clockEl !== null) {
				clockEl.remove()
				if (ctx !== null) ctx.interaction.clockEditing = false
			}
			ctx = c
			// same structure as the former buildSkeleton clock section
			const el = host.createDiv({ cls: 'at-clock' })
			el.addEventListener('click', openEditor)
			el.addEventListener('keydown', onKeydown)
			el.addEventListener('blur', commitEditor)
			clockEl = el
		},

		dispose(): void {
			// an open editor must not outlive the component (dangling flag would
			// wedge the next mount's click/wheel guards)
			if (ctx !== null && ctx.interaction.clockEditing) ctx.interaction.clockEditing = false
			if (clockEl !== null) {
				clockEl.removeEventListener('click', openEditor)
				clockEl.removeEventListener('keydown', onKeydown)
				clockEl.removeEventListener('blur', commitEditor)
				clockEl.remove()
			}
			clockEl = null
			ctx = null
		},

		onSecond(s: PanelState): void {
			refresh(s)
		},

		onStructure(s: PanelState): void {
			if (ctx === null || clockEl === null) return
			// the editor only lives in waiting windows; a phase change underneath
			// it closes it without committing (the snapshot was assembled while
			// the flag was still up, so restore from live engine state, not s)
			if (ctx.interaction.clockEditing && !s.durationEditable) {
				endEdit()
				restoreClock()
				return
			}
			refresh(s)
		},

		editValueMs(): number | null {
			if (ctx === null || clockEl === null || !ctx.interaction.clockEditing) return null
			return parseDurationInput(clockEl.getText())
		},
	}
}
