import type { Anchor, Phase, TimerSnapshot } from '../../types'
import type { TwigPrev } from '../twigBlock'
import { renderTwigDom } from '../twigBlock'
import type { AppleRenderState, TwigRenderState } from '../viewHelpers'
import { appleRow, appleRenderUnchanged, buttonsSignature, interruptButtonLabel, noteKeyAction, twigLayout, twigRenderUnchanged, twigRow } from '../viewHelpers'
import type { PanelComponent, PanelCtx, PanelState } from './types'

/**
 * Structural panel components (design §5.4) — buttons / apples / anchor / title /
 * stats / phase / note. Each owns ONLY its own DOM and writes it on the structure
 * cadence (onStructure), driven by the dispatcher. They never rebuild or write
 * another component's DOM (§5.3 invariant); shared interaction state and the
 * click-time cross-component DOM reads go through ctx.interaction (§8 R4).
 *
 * Change detection lives INSIDE each component now (it used to be the view's
 * per-second signature-skip patches): the apples component keeps its mounted
 * dots/SVG when the render state is unchanged so the pulse / increment animations
 * survive, and the buttons component keeps its nodes on an equal signature so a
 * click straddling a dispatch is never swallowed (37785b3). The pure equality /
 * signature helpers stay in viewHelpers (unit-tested); this module is thin DOM
 * glue. mount is re-entrant after dispose (§8 R3③) — a fresh mount resets the
 * caches, so a skeleton rebuild (popout / leaf reuse) always rebuilds.
 */

const PHASE_LABEL: Record<Phase, string> = {
	idle: 'Ready',
	focus: 'Focus',
	shortBreak: 'Short break',
	longBreak: 'Long break',
}

// ---- phase label ----

export function createPhaseComponent(): PanelComponent {
	let phaseEl: HTMLElement | null = null
	/** last WRITTEN label — an equal label skips the text write (same gating
	 * style as buttons/apples): the structure cadence can fire several times a
	 * second and replacing an identical text node still costs DOM work. A fresh
	 * mount resets it so a skeleton rebuild always writes the new node. */
	let lastLabel: string | null = null
	return {
		mount(host: HTMLElement): void {
			phaseEl?.remove()
			phaseEl = host.createDiv({ cls: 'at-phase' })
			lastLabel = null
		},
		dispose(): void {
			phaseEl?.remove()
			phaseEl = null
			lastLabel = null
		},
		onStructure(s: PanelState): void {
			if (phaseEl === null) return
			const label = PHASE_LABEL[s.phase]
			if (label === lastLabel) return
			lastLabel = label
			phaseEl.setText(label)
		},
	}
}

// ---- today summary ----

export function createStatsComponent(): PanelComponent {
	let todayEl: HTMLElement | null = null
	/** last WRITTEN summary — equal text skips the write (same gating style as
	 * buttons/apples); a fresh mount resets it so a rebuild always writes */
	let lastText: string | null = null
	return {
		mount(host: HTMLElement): void {
			todayEl?.remove()
			todayEl = host.createDiv({ cls: 'at-today' })
			lastText = null
		},
		dispose(): void {
			todayEl?.remove()
			todayEl = null
			lastText = null
		},
		onStructure(s: PanelState): void {
			if (todayEl === null) return
			const text = `${s.today.count} done · ${s.today.minutes} min today`
			if (text === lastText) return
			lastText = text
			todayEl.setText(text)
		},
	}
}

// ---- title input ----

export interface TitleComponent extends PanelComponent {
	/** the live input element (the interaction layer reads its value at Start
	 * click time, and the view's focusTitle command focuses it); null before mount */
	readonly inputEl: HTMLInputElement | null
}

export function createTitleComponent(): TitleComponent {
	let ctx: PanelCtx | null = null
	let inputEl: HTMLInputElement | null = null
	return {
		get inputEl(): HTMLInputElement | null {
			return inputEl
		},
		mount(host: HTMLElement, c: PanelCtx): void {
			inputEl?.remove()
			ctx = c
			const input = host.createEl('input', { cls: 'at-title' })
			input.type = 'text'
			input.placeholder = 'What are you working on? (optional)'
			input.addEventListener('input', () => {
				if (ctx === null || inputEl === null) return
				const phase = ctx.engine.getSnapshot().phase
				if (phase === 'idle' || phase === 'focus') ctx.engine.setTitle(inputEl.value)
			})
			inputEl = input
		},
		dispose(): void {
			inputEl?.remove()
			inputEl = null
			ctx = null
		},
		onStructure(s: PanelState): void {
			if (inputEl === null) return
			// editable in idle and focus only
			inputEl.disabled = s.phase !== 'idle' && s.phase !== 'focus'
			// activeDocument, not document: this view can live in a popout window,
			// where the global document is the main window's and activeElement would
			// never match the title input. Never overwrite the caret while typing.
			if (activeDocument.activeElement !== inputEl && inputEl.value !== s.title) {
				inputEl.value = s.title
			}
		},
	}
}

// ---- anchor row ----

export interface AnchorDeps {
	/** jump to the displayed anchor (obsidian workspace glue stays in the view) */
	onJump(): void
	/** open the task picker (obsidian modal glue stays in the view) */
	onPick(): void
}

export function createAnchorComponent(deps: AnchorDeps): PanelComponent {
	let textEl: HTMLElement | null = null
	let pickEl: HTMLButtonElement | null = null
	let rowEl: HTMLElement | null = null
	return {
		mount(host: HTMLElement): void {
			rowEl?.remove()
			rowEl = host.createDiv({ cls: 'at-anchor-row' })
			textEl = rowEl.createSpan({ cls: 'at-anchor-text' })
			textEl.addEventListener('click', () => deps.onJump())
			pickEl = rowEl.createEl('button', { cls: 'at-anchor-pick', text: 'Pick task' })
			pickEl.addEventListener('click', () => deps.onPick())
		},
		dispose(): void {
			rowEl?.remove()
			rowEl = null
			textEl = null
			pickEl = null
		},
		onStructure(s: PanelState): void {
			if (textEl === null || pickEl === null) return
			// the snapshot already carries the resolved display anchor (pendingAnchor
			// ?? engine anchor ?? active file) — display and jump target stay identical
			textEl.setText(s.anchor?.display ?? 'No anchor')
			textEl.toggleClass('at-clickable', s.anchor !== null)
			// a focus session in progress is never re-anchored (spec §8.5.4)
			pickEl.disabled = s.phase === 'focus'
		},
	}
}

// ---- buttons ----

export interface ButtonsDeps {
	/** unlock the audio context on a user gesture (Start / Resume / Start break) */
	unlockSound(): void
	/** the active file anchor, read at Start click time when nothing was picked */
	getActiveFileAnchor(): Anchor | null
}

export function createButtonsComponent(deps: ButtonsDeps): PanelComponent {
	let ctx: PanelCtx | null = null
	let buttonsEl: HTMLElement | null = null
	/** last BUILT row signature; equal signature keeps the nodes so a click
	 * straddling a dispatch keeps its mousedown target alive (37785b3). A fresh
	 * mount resets it, so a skeleton rebuild always rebuilds. */
	let lastSig: string | null = null

	const add = (label: string, cls: string, onClick: () => void): void => {
		const btn = buttonsEl!.createEl('button', { cls: `at-btn ${cls}`, text: label })
		btn.addEventListener('click', onClick)
	}

	return {
		mount(host: HTMLElement, c: PanelCtx): void {
			buttonsEl?.remove()
			ctx = c
			lastSig = null
			buttonsEl = host.createDiv({ cls: 'at-buttons' })
		},
		dispose(): void {
			buttonsEl?.remove()
			buttonsEl = null
			ctx = null
			lastSig = null
		},
		onStructure(s: PanelState): void {
			if (ctx === null || buttonsEl === null) return
			// capture the mounted ctx for the click handlers: no non-null assertions
			// inside them, and a handler can never act on a disposed component's
			// null ctx (dispose removes the DOM — detached nodes never fire click)
			const c = ctx
			// T6 carry: read ONLY the dispatched state, never the live engine.
			// With the discrete structure entries the engine's instant can differ
			// from the state this dispatch assembled; mixing a live snapshot with
			// s.durationEditable could cache a signature that does not describe
			// the row actually built, suppressing a later needed rebuild.
			// PanelState carries the RESOLVED remaining (a number), so project it
			// back to snapshot shape for the tested signature helper — the engine
			// invariant (engine.ts header) makes the null-vs-set bit derivable:
			// remainingMs !== null exactly when !running && phase !== 'idle'.
			const dispatched: TimerSnapshot = {
				phase: s.phase,
				running: s.running,
				endsAtMs: s.endsAtMs,
				remainingMs: !s.running && s.phase !== 'idle' ? s.remainingMs : null,
				startedAtMs: null, // not part of the signature
				cycleIndex: s.cycleIndex,
				cycleFallen: s.cycleFallen,
				title: s.title,
				anchor: s.anchor,
				interruptions: s.interruptions,
			}
			// same row → keep the nodes; every handler reads live state (title input,
			// pendingAnchor, engine) at CLICK time through the interaction layer
			const sig = buttonsSignature(dispatched, s.durationEditable)
			if (sig === lastSig) return
			lastSig = sig
			buttonsEl.empty()
			const interaction = c.interaction

			if (s.phase === 'idle') {
				add('Start', 'at-primary', () => {
					deps.unlockSound()
					interaction.startFocus(c.engine, () => deps.getActiveFileAnchor())
				})
				return
			}

			if (s.phase === 'focus') {
				if (s.running) {
					add('Pause', 'at-primary', () => c.engine.pause())
				} else {
					add('Resume', 'at-primary', () => {
						deps.unlockSound()
						c.engine.start()
					})
				}
				add('Abandon', 'at-danger', () => c.engine.abandon())
				add(interruptButtonLabel(s.interruptions), '', () => {
					c.engine.registerInterruption()
					interaction.armNote()
				})
				return
			}

			// break phases: durationEditable is true exactly in the waiting window
			// (break && !running && never started — engine.isDurationEditable), so
			// it alone splits 'Start break' from a paused phase's 'Resume'
			if (s.running) {
				add('Pause', 'at-primary', () => c.engine.pause())
			} else if (s.durationEditable) {
				add('Start break', 'at-primary', () => {
					deps.unlockSound()
					c.engine.start()
				})
			} else {
				add('Resume', 'at-primary', () => {
					deps.unlockSound()
					c.engine.start()
				})
			}
			add('Skip break', '', () => c.engine.skipBreak())
		},
	}
}

// ---- quick-note row ----

export interface NoteComponent extends PanelComponent {
	/** the live input / row (the interaction layer arms/disarms them at click time
	 * and on phase leave); null before mount */
	readonly inputEl: HTMLInputElement | null
	readonly rowEl: HTMLElement | null
}

export function createNoteComponent(): NoteComponent {
	let ctx: PanelCtx | null = null
	let rowEl: HTMLElement | null = null
	let inputEl: HTMLInputElement | null = null
	let chipsEl: HTMLElement | null = null
	/** armed-edge latch: fetch once per arm, reset on close (design 2026-12-17 §6) */
	let chipsLoaded = false

	/** Enter with text = unclassified submit; empty Enter / Esc = count-only skip.
	 * IME composition keys never act — confirming/cancelling candidates belongs to
	 * the input method, and a wrong submit is permanent in the append-only log */
	const onKeydown = (e: KeyboardEvent): void => {
		if (ctx === null || inputEl === null) return
		const action = noteKeyAction(e, inputEl.value)
		if (action === 'ignore') return
		e.preventDefault()
		if (action === 'submit') ctx.engine.noteInterruption(inputEl.value, null)
		ctx.interaction.disarmNote()
	}

	const clearChips = (): void => {
		chipsEl?.empty()
		chipsEl?.removeClass('at-note-chips-open')
		chipsLoaded = false
	}

	const loadChips = (): void => {
		const c = ctx
		if (c === null || chipsEl === null || c.getRecentReasons === undefined) return
		chipsLoaded = true
		void c.getRecentReasons().then((chips) => {
			// race guard: phase may have left or the row unmounted while the index read
			if (ctx === null || chipsEl === null || rowEl === null) return
			if (!ctx.interaction.noteArmed || !rowEl.isConnected) return
			chipsEl.empty()
			if (chips.length === 0) {
				chipsEl.removeClass('at-note-chips-open')
				return
			}
			for (const chip of chips) {
				const btn = chipsEl.createEl('button', { cls: 'at-note-chip', text: chip.label })
				// chip click fills the input only — classification stays the user's call
				btn.addEventListener('click', () => {
					if (inputEl === null) return
					inputEl.value = chip.label
					inputEl.focus()
				})
			}
			chipsEl.addClass('at-note-chips-open')
		}).catch(() => {
			chipsLoaded = false
		})
	}

	return {
		get inputEl(): HTMLInputElement | null {
			return inputEl
		},
		get rowEl(): HTMLElement | null {
			return rowEl
		},
		mount(host: HTMLElement, c: PanelCtx): void {
			rowEl?.remove()
			ctx = c
			chipsLoaded = false
			// lives in the once-built skeleton so a structure dispatch never eats
			// half-typed text; hidden until armed. The input owns the full row width;
			// a recent-reason chips row sits between input and actions; the actions
			// line carries a persistent skip hint.
			rowEl = host.createDiv({ cls: 'at-note-row' })
			const inputLine = rowEl.createDiv({ cls: 'at-note-line-input' })
			inputEl = inputLine.createEl('input', { cls: 'at-note-input' })
			inputEl.type = 'text'
			inputEl.placeholder = 'What pulled you away? (optional)'
			inputEl.addEventListener('keydown', onKeydown)
			chipsEl = rowEl.createDiv({ cls: 'at-note-chips' })
			const actionsLine = rowEl.createDiv({ cls: 'at-note-line-actions' })
			const noteBtn = (label: string, tip: string, type: 'internal' | 'external'): void => {
				const btn = actionsLine.createEl('button', { cls: 'at-note-btn', text: label })
				btn.setAttribute('title', tip)
				btn.setAttribute('aria-label', tip)
				btn.addEventListener('click', () => {
					if (ctx === null || inputEl === null) return
					ctx.engine.noteInterruption(inputEl.value, type)
					ctx.interaction.disarmNote()
				})
			}
			noteBtn('Internal', 'I remembered something', 'internal')
			noteBtn('External', 'Someone interrupted me', 'external')
			actionsLine.createSpan({ cls: 'at-note-hint', text: 'Esc = count only' })
		},
		dispose(): void {
			rowEl?.remove()
			rowEl = null
			inputEl = null
			chipsEl = null
			ctx = null
			chipsLoaded = false
		},
		onStructure(s: PanelState): void {
			if (ctx === null || rowEl === null) return
			// armed only while focusing; a phase change underneath drops uncommitted
			// text (the count already lives in the engine)
			if (ctx.interaction.noteArmed && s.phase !== 'focus') ctx.interaction.disarmNote()
			const open = ctx.interaction.noteArmed && s.phase === 'focus'
			rowEl.toggleClass('at-note-open', open)
			if (open) {
				if (!chipsLoaded) loadChips()
			} else {
				clearChips()
			}
		},
	}
}

// ---- wrap-up note row (design 2026-12-17) ----

/**
 * The optional "what moved forward?" row shown after a focus completes. Unlike
 * the interruption quick-note, arming is NOT a view-level interaction flag: it
 * follows PanelState.wrapUpPending, owned by main (shared across panels, cleared
 * on the next focus-started). The skeleton is built once so per-second dispatches
 * never eat half-typed text; the input is NEVER auto-focused (spec §3.3 — the user
 * may be typing in the editor when focus completes).
 */
export function createWrapUpComponent(): PanelComponent {
	let ctx: PanelCtx | null = null
	let rowEl: HTMLElement | null = null
	let inputEl: HTMLInputElement | null = null

	const submit = (): void => {
		if (ctx === null || inputEl === null) return
		// empty Save = skip, never a misleading "record missing" notice. The text is
		// NOT cleared here: the write is async — onStructure clears it when the window
		// closes on success, and an IO failure keeps it for retry (design §11.9)
		if (inputEl.value.trim() === '') {
			dismiss()
			return
		}
		ctx.submitWrapUp?.(inputEl.value)
	}
	const dismiss = (): void => {
		if (ctx === null || inputEl === null) return
		ctx.dismissWrapUp?.()
		inputEl.value = ''
	}
	// Enter with text = submit; empty Enter / Esc = skip. IME composition keys
	// never act — a wrong submit is permanent in the append-only log
	const onKeydown = (e: KeyboardEvent): void => {
		if (ctx === null || inputEl === null) return
		const action = noteKeyAction(e, inputEl.value)
		if (action === 'ignore') return
		e.preventDefault()
		if (action === 'submit') submit()
		else dismiss()
	}

	return {
		mount(host: HTMLElement, c: PanelCtx): void {
			rowEl?.remove()
			ctx = c
			rowEl = host.createDiv({ cls: 'at-wrapup-row' })
			const inputLine = rowEl.createDiv({ cls: 'at-wrapup-line-input' })
			inputEl = inputLine.createEl('input', { cls: 'at-wrapup-input' })
			inputEl.type = 'text'
			inputEl.placeholder = 'What moved forward? (optional)'
			inputEl.addEventListener('keydown', onKeydown)
			const actionsLine = rowEl.createDiv({ cls: 'at-wrapup-line-actions' })
			const saveBtn = actionsLine.createEl('button', { cls: 'at-wrapup-btn', text: 'Save' })
			saveBtn.setAttribute('title', 'Save progress note')
			saveBtn.setAttribute('aria-label', 'Save progress note')
			saveBtn.addEventListener('click', submit)
			const skipBtn = actionsLine.createEl('button', { cls: 'at-wrapup-btn', text: 'Skip' })
			skipBtn.setAttribute('title', 'Skip the note')
			skipBtn.setAttribute('aria-label', 'Skip the note')
			skipBtn.addEventListener('click', dismiss)
			actionsLine.createSpan({ cls: 'at-wrapup-hint', text: 'Esc = skip' })
		},
		dispose(): void {
			rowEl?.remove()
			rowEl = null
			inputEl = null
			ctx = null
		},
		onStructure(s: PanelState): void {
			if (ctx === null || rowEl === null) return
			// main clears pending on focus-started; the phase guard is a second belt
			const open = s.wrapUpPending && s.phase !== 'focus'
			rowEl.toggleClass('at-wrapup-open', open)
			// window closed → drop uncommitted text (quick-note cross-phase precedent)
			if (!open && inputEl !== null) inputEl.value = ''
		},
	}
}

// ---- apples / twig cycle display ----

export function createApplesComponent(): PanelComponent {
	let applesEl: HTMLElement | null = null
	/** twig animation diff baseline; null = first twig frame (no animation), reset
	 * when switching back to dots */
	let lastTwigState: TwigPrev | null = null
	/** last BUILT twig render state (full row + interval); equal state skips the DOM
	 * rebuild so in-flight animations survive same-tick re-dispatches (fix D1) */
	let lastTwigRender: TwigRenderState | null = null
	/** last BUILT dots render state; equal state skips the rebuild so the pulse keeps
	 * its own 1.2s cadence instead of restarting on every dispatch */
	let lastAppleRender: AppleRenderState | null = null

	return {
		mount(host: HTMLElement): void {
			applesEl?.remove()
			applesEl = host.createDiv({ cls: 'at-apples' })
			lastTwigState = null
			lastTwigRender = null
			lastAppleRender = null
		},
		dispose(): void {
			applesEl?.remove()
			applesEl = null
			lastTwigState = null
			lastTwigRender = null
			lastAppleRender = null
		},
		onStructure(s: PanelState): void {
			if (applesEl === null) return
			const settings = s.settings
			const focusRunning = s.phase === 'focus' && s.running
			if (settings.panelCycleStyle === 'twig') {
				// switching to twig replaces the dots DOM; reset the dots cache so a
				// later return to dots rebuilds (first frame, pulse starts fresh)
				lastAppleRender = null
				const state = twigRow(settings.longBreakInterval, s.cycleIndex, s.cycleFallen, focusRunning)
				const render: TwigRenderState = { interval: settings.longBreakInterval, state }
				// full state unchanged → keep the mounted SVG and its in-flight
				// pop/drop/pulse animations (D1)
				if (twigRenderUnchanged(lastTwigRender, render)) return
				const layout = twigLayout(settings.longBreakInterval)
				applesEl.empty()
				lastTwigState = renderTwigDom(applesEl, state, layout, lastTwigState)
				lastTwigRender = render
				return
			}
			// dots: pixel-identical legacy look; switching back resets both twig
			// caches so a later return to twig rebuilds calmly (first frame, no pop)
			lastTwigState = null
			lastTwigRender = null
			const state = appleRow(settings.longBreakInterval, s.cycleIndex, focusRunning)
			const render: AppleRenderState = { interval: settings.longBreakInterval, state }
			// full state unchanged → keep the mounted dots and their running pulse
			// animation (rebuilding per dispatch restarted the 1.2s at-pulse from 0%)
			if (appleRenderUnchanged(lastAppleRender, render)) return
			applesEl.empty()
			for (let i = 0; i < settings.longBreakInterval; i++) {
				const apple = applesEl.createDiv({ cls: 'at-apple' })
				if (i < state.filled) apple.addClass('at-filled')
				if (state.pulsingIndex === i) apple.addClass('at-pulsing')
			}
			lastAppleRender = render
		},
	}
}
