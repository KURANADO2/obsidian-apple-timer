import type { Anchor } from '../../types'
import type { TimerEngine } from '../../timer/engine'

/**
 * Thin view-level interaction layer (design §8 R4). Shared UI state lives HERE,
 * outside the components, and components reach it through ctx.interaction. The
 * layer also owns the click-time cross-component DOM reads/writes that R4 keeps
 * out of the component model:
 *
 * - Start reads the LIVE title input value (setTitle does not emit, so the
 *   assembled PanelState.title can lag what the user just typed) and consumes
 *   the anchor a Pick stored.
 * - Interrupted +1 arms the quick-note row (clear + open + focus).
 * - clockEditing is the shared editor flag the clock component writes and the
 *   wheel guard / snapshot assembly read.
 *
 * This is deliberately NOT a new state mechanism: everything still routes through
 * the dispatcher / snapshot; the layer is thin glue holding the few flags and
 * click helpers that must read shared DOM (anti-goal 3). Zero obsidian imports —
 * DOM arrives as structural seams so vitest can inject fakes ({ value } /
 * { focus() } / { addClass() }), and the engine is the real pure TimerEngine.
 */

/**
 * Live DOM seams. Getters (not captured elements) so the layer always reads the
 * view's CURRENT nodes across a skeleton rebuild (popout / leaf reuse, §8 R3③) —
 * the same live-read-through lesson the clock editor flag taught in Task 3.
 */
export interface InteractionDomRefs {
	titleInput(): { value: string }
	noteInput(): { value: string; focus(): void }
	noteRow(): { addClass(cls: string): void; removeClass(cls: string): void }
	/** optional structure refresh after arm/disarm — the emit-driven dispatch runs
	 * BEFORE armNote sets noteArmed, so chips need a dispatch on the armed edge
	 * (design 2026-12-17 §6). Optional: test fakes omit it (no-op). */
	requestRender?(): void
}

/**
 * Shared view-level interaction state (§8 R4) — the real definition lives here;
 * panel/types.ts re-exports it so components keep importing it from './types'.
 * The three flags are plain read/write fields; the methods are the click-time
 * helpers that touch shared DOM.
 */
export interface InteractionState {
	/** anchor picked while idle/break — consumed by the next Start */
	pendingAnchor: Anchor | null
	/** quick-note row armed by an Interrupted +1 click; dropped on phase leave */
	noteArmed: boolean
	/** the big clock digits are being edited in place; onSecond must not overwrite */
	clockEditing: boolean
	/** Start click: read the live title, consume pendingAnchor (else the active
	 * file anchor), hand both to the engine. Reads DOM at CLICK time, never the
	 * possibly-stale snapshot (R4). */
	startFocus(engine: TimerEngine, getActiveFileAnchor: () => Anchor | null): void
	/** Interrupted +1 click: arm the quick-note row, clear + focus its input */
	armNote(): void
	/** collapse + clear the quick-note row (the count stays in the engine) */
	disarmNote(): void
}

class InteractionLayer implements InteractionState {
	pendingAnchor: Anchor | null = null
	noteArmed = false
	clockEditing = false

	constructor(private readonly refs: InteractionDomRefs) {}

	startFocus(engine: TimerEngine, getActiveFileAnchor: () => Anchor | null): void {
		engine.startFocus({
			title: this.refs.titleInput().value,
			anchor: this.pendingAnchor ?? getActiveFileAnchor(),
		})
		this.pendingAnchor = null
	}

	armNote(): void {
		this.noteArmed = true
		const input = this.refs.noteInput()
		input.value = ''
		this.refs.noteRow().addClass('at-note-open')
		input.focus()
		this.refs.requestRender?.()
	}

	disarmNote(): void {
		this.noteArmed = false
		this.refs.noteInput().value = ''
		this.refs.noteRow().removeClass('at-note-open')
		this.refs.requestRender?.()
	}
}

export function createInteractionState(refs: InteractionDomRefs): InteractionState {
	return new InteractionLayer(refs)
}
