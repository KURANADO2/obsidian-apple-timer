/**
 * Review Focus 5 (design §8 R4) — the thin view-level interaction layer.
 *
 * The panel keeps shared UI state (pendingAnchor / noteArmed / clockEditing)
 * OUTSIDE the components, and reads cross-component DOM at CLICK time (the
 * Start button reads the live title input, not the possibly-stale snapshot).
 * This module is pure logic: DOM arrives as structural fakes ({ value } /
 * { focus() } / { addClass() }), the engine is the real pure TimerEngine, so
 * the whole layer runs under vitest with zero obsidian imports.
 */
import { describe, expect, test, vi } from 'vitest'
import { TimerEngine } from '../src/timer/engine'
import type { Anchor, TimerConfig } from '../src/types'
import { createInteractionState } from '../src/ui/panel/interaction'
import type { InteractionDomRefs } from '../src/ui/panel/interaction'

const CONFIG: TimerConfig = {
	focusMinutes: 25,
	shortBreakMinutes: 5,
	longBreakMinutes: 15,
	longBreakInterval: 4,
	autoStartBreak: false,
	autoStartFocus: false,
	author: 'test',
}

/** structural DOM fakes — the layer only ever reaches for value / focus / class */
function makeDom() {
	const titleInput = { value: '' }
	const noteInput = { value: '', focus: vi.fn() }
	const noteRow = { addClass: vi.fn(), removeClass: vi.fn() }
	const refs: InteractionDomRefs = {
		titleInput: () => titleInput,
		noteInput: () => noteInput,
		noteRow: () => noteRow,
	}
	return { refs, titleInput, noteInput, noteRow }
}

const anchor = (over: Partial<Anchor> = {}): Anchor => ({
	kind: 'task',
	path: 'Projects/ProjectX.md',
	blockId: 'apple-a1b2c3',
	display: 'Ship the panel refactor',
	...over,
})

describe('Start click reads the LIVE title input (RF5 — snapshot may be stale)', () => {
	test('startFocus hands the engine the just-typed title, not the stale snapshot title', () => {
		const engine = new TimerEngine(CONFIG, () => 1_000_000)
		// setTitle does NOT emit, so the assembled PanelState.title can lag the
		// input; the click must read the input element directly (R4)
		engine.setTitle('stale snapshot title')
		const { refs, titleInput } = makeDom()
		titleInput.value = 'just typed'
		const layer = createInteractionState(refs)
		layer.startFocus(engine, () => null)
		const snap = engine.getSnapshot()
		expect(snap.phase).toBe('focus')
		expect(snap.title).toBe('just typed')
	})

	test('empty input → empty title (never the stale snapshot value)', () => {
		const engine = new TimerEngine(CONFIG, () => 1_000_000)
		engine.setTitle('old')
		const { refs, titleInput } = makeDom()
		titleInput.value = ''
		const layer = createInteractionState(refs)
		layer.startFocus(engine, () => null)
		expect(engine.getSnapshot().title).toBe('')
	})
})

describe('pendingAnchor — Pick writes, Start consumes (RF5)', () => {
	test('a picked anchor is handed to startFocus and then cleared', () => {
		const engine = new TimerEngine(CONFIG, () => 1_000_000)
		const { refs } = makeDom()
		const layer = createInteractionState(refs)
		const picked = anchor()
		layer.pendingAnchor = picked // the Pick action writes the shared state
		layer.startFocus(engine, () => null)
		expect(engine.getSnapshot().anchor).toEqual(picked)
		expect(layer.pendingAnchor).toBeNull() // consumed by the Start
	})

	test('no picked anchor → falls back to the active file anchor at click time', () => {
		const engine = new TimerEngine(CONFIG, () => 1_000_000)
		const { refs } = makeDom()
		const layer = createInteractionState(refs)
		const active = anchor({ kind: 'note', blockId: undefined, display: 'Active note' })
		layer.startFocus(engine, () => active)
		expect(engine.getSnapshot().anchor).toEqual(active)
	})

	test('a picked anchor wins over the active file anchor', () => {
		const engine = new TimerEngine(CONFIG, () => 1_000_000)
		const { refs } = makeDom()
		const layer = createInteractionState(refs)
		const picked = anchor()
		layer.pendingAnchor = picked
		layer.startFocus(engine, () => anchor({ display: 'some other note' }))
		expect(engine.getSnapshot().anchor).toEqual(picked)
	})
})

describe('Interrupted arms the quick-note row (RF5)', () => {
	test('armNote sets the flag, clears the input, opens the row and focuses it', () => {
		const { refs, noteInput, noteRow } = makeDom()
		noteInput.value = 'leftover text'
		const layer = createInteractionState(refs)
		layer.armNote()
		expect(layer.noteArmed).toBe(true)
		expect(noteInput.value).toBe('')
		expect(noteRow.addClass).toHaveBeenCalledWith('at-note-open')
		expect(noteInput.focus).toHaveBeenCalledTimes(1)
	})

	test('disarmNote collapses the row, clears the input and drops the flag', () => {
		const { refs, noteInput, noteRow } = makeDom()
		const layer = createInteractionState(refs)
		layer.armNote()
		noteInput.value = 'half typed'
		layer.disarmNote()
		expect(layer.noteArmed).toBe(false)
		expect(noteInput.value).toBe('')
		expect(noteRow.removeClass).toHaveBeenCalledWith('at-note-open')
	})
})

describe('clockEditing is shared view-level state (R4 normalization)', () => {
	test('the flag is readable/writable through the layer (clock component + wheel guard share it)', () => {
		const { refs } = makeDom()
		const layer = createInteractionState(refs)
		expect(layer.clockEditing).toBe(false)
		layer.clockEditing = true
		expect(layer.clockEditing).toBe(true)
		layer.clockEditing = false
		expect(layer.clockEditing).toBe(false)
	})

	test('a fresh layer starts with every shared flag cleared', () => {
		const { refs } = makeDom()
		const layer = createInteractionState(refs)
		expect(layer.pendingAnchor).toBeNull()
		expect(layer.noteArmed).toBe(false)
		expect(layer.clockEditing).toBe(false)
	})
})
