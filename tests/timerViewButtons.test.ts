/**
 * Regression: the button row used to be emptied and rebuilt on EVERY render
 * (1s clock tick + presence polls). A mouse press straddling a rebuild lost its
 * click — the mousedown target was gone before mouseup, so the browser never
 * dispatched click to the fresh button ("first click does nothing").
 *
 * Contract: same-state re-dispatches MUST preserve the button DOM nodes; only a
 * real state change (phase / running / waiting-vs-paused / interruption count)
 * or a fresh mount (skeleton rebuild) may rebuild them.
 *
 * Task 5 moved the row into createButtonsComponent (structure cadence). These
 * tests drive the REAL component against the REAL TimerEngine (pure, injectable
 * clock) with identity-tracking stub elements (tests/obsidian-stub.ts) and the
 * real interaction layer (structural DOM fakes), so the click-time live-title
 * read (R4) is exercised end to end.
 */
import { describe, expect, it } from 'vitest'
import { TimerEngine } from '../src/timer/engine'
import { DEFAULT_SETTINGS } from '../src/settings'
import type { TimerConfig, TimerSnapshot } from '../src/types'
import { createButtonsComponent } from '../src/ui/panel/structure'
import { createInteractionState } from '../src/ui/panel/interaction'
import { buttonsSignature, resolveRemaining } from '../src/ui/viewHelpers'
import type { PanelCtx, PanelState } from '../src/ui/panel/types'
import { makeStubEl } from './obsidian-stub'

const CONFIG: TimerConfig = {
	focusMinutes: 25,
	shortBreakMinutes: 5,
	longBreakMinutes: 15,
	longBreakInterval: 4,
	autoStartBreak: false,
	autoStartFocus: false,
	author: 'test',
}

function setup(config: Partial<TimerConfig> = {}) {
	let nowMs = 1_000_000
	const engine = new TimerEngine({ ...CONFIG, ...config }, () => nowMs)
	const titleInput = { value: '' }
	const interaction = createInteractionState({
		titleInput: () => titleInput,
		noteInput: () => ({ value: '', focus: () => {} }),
		noteRow: () => ({ addClass: () => {}, removeClass: () => {} }),
	})
	const ctx: PanelCtx = { engine, getSettings: () => DEFAULT_SETTINGS, interaction }
	const deps = { unlockSound: () => {}, getActiveFileAnchor: () => null }
	const component = createButtonsComponent(deps)
	const host = makeStubEl()
	component.mount(host, ctx)
	// the component owns a .at-buttons container inside the host
	const buttonsHost = host.children[0]
	// assemble the FULL dispatched snapshot from the live engine — the same
	// shape the view's buildPanelState produces. Since the T6 carry fix the
	// component reads ONLY s (no live engine read at dispatch time), so the
	// test must dispatch a complete, faithful PanelState.
	const state = (): PanelState => {
		const snap = engine.getSnapshot()
		const total = engine.plannedTotalMs()
		const remaining = resolveRemaining(snap, total, nowMs)
		return {
			phase: snap.phase,
			running: snap.running,
			endsAtMs: snap.endsAtMs,
			remainingMs: remaining,
			totalMs: total,
			remainingDisplayMs: remaining,
			interruptions: snap.interruptions,
			cycleIndex: snap.cycleIndex,
			cycleFallen: snap.cycleFallen,
			title: snap.title,
			anchor: snap.anchor,
			settings: DEFAULT_SETTINGS,
			presence: null,
			syncInvite: null,
			durationEditable: engine.isDurationEditable(),
			today: { count: 0, minutes: 0 },
			wrapUpPending: false,
		}
	}
	const render = (): void => component.onStructure!(state())
	const buttons = (): any[] => buttonsHost.children
	const labels = (): string[] => buttons().map((b) => b.text)
	const click = (btn: any): void => {
		for (const fn of btn.listeners.click ?? []) fn({})
	}
	return { engine, component, host, buttonsHost, titleInput, ctx, deps, state, render, buttons, labels, click, advance: (ms: number) => { nowMs += ms } }
}

/** a running-focus snapshot; vary the time-bearing fields freely */
function runningSnap(over: Partial<TimerSnapshot> = {}): TimerSnapshot {
	return {
		phase: 'focus',
		running: true,
		endsAtMs: 2_000_000,
		remainingMs: null,
		startedAtMs: 500_000,
		cycleIndex: 0,
		cycleFallen: 0,
		title: 't',
		anchor: null,
		interruptions: 0,
		...over,
	}
}

describe('buttonsSignature (pure decision logic)', () => {
	it('ignores fields that change per tick but never change the button row', () => {
		const base = runningSnap()
		const variants: TimerSnapshot[] = [
			runningSnap({ endsAtMs: 2_000_001 }),
			runningSnap({ startedAtMs: 499_999 }),
			runningSnap({ title: 'another title' }),
			runningSnap({ anchor: { kind: 'note', path: 'n.md', display: 'n' } }),
			runningSnap({ cycleIndex: 2, cycleFallen: 1 }),
			runningSnap({ remainingMs: null }),
		]
		for (const v of variants) {
			expect(buttonsSignature(v, false)).toBe(buttonsSignature(base, false))
		}
		// a paused snapshot's remainingMs VALUE may shrink on edit — the row
		// (Resume/Start break choice) only cares whether it is non-null
		const paused = runningSnap({ running: false, endsAtMs: null, remainingMs: 60_000 })
		expect(buttonsSignature(paused, false)).toBe(
			buttonsSignature({ ...paused, remainingMs: 30_000 }, false)
		)
	})

	it('changes whenever the rendered button row would change', () => {
		const base = runningSnap()
		const sig = buttonsSignature(base, false)
		expect(buttonsSignature({ ...base, phase: 'shortBreak' }, false)).not.toBe(sig)
		expect(buttonsSignature({ ...base, running: false, endsAtMs: null, remainingMs: 1000 }, false)).not.toBe(sig)
		expect(buttonsSignature({ ...base, interruptions: 1 }, false)).not.toBe(sig)
		expect(buttonsSignature(base, true)).not.toBe(sig)
		// waiting break (remainingMs set) vs running break (null)
		const waiting = runningSnap({ phase: 'shortBreak', running: false, endsAtMs: null, remainingMs: 300_000 })
		expect(buttonsSignature(waiting, true)).not.toBe(buttonsSignature(waiting, false))
	})
})

describe('buttons component DOM stability (click-swallow regression)', () => {
	it('idle: Start button node survives same-state re-dispatches', () => {
		const s = setup()
		s.render()
		expect(s.labels()).toEqual(['Start'])
		const btn = s.buttons()[0]
		s.advance(1000)
		s.render()
		s.render()
		expect(s.buttons()[0]).toBe(btn)
	})

	it('preserved Start button still starts focus, reading the LIVE title at click time', () => {
		const s = setup()
		s.render()
		const btn = s.buttons()[0]
		s.titleInput.value = 'typed after render'
		s.render()
		s.click(btn)
		const snap = s.engine.getSnapshot()
		expect(snap.phase).toBe('focus')
		expect(snap.title).toBe('typed after render')
	})

	it('running focus: Pause/Abandon/Interrupted nodes survive tick re-dispatches', () => {
		const s = setup()
		s.engine.startFocus({})
		s.render()
		expect(s.labels()).toEqual(['Pause', 'Abandon', 'Interrupted +1'])
		const pause = s.buttons()[0]
		s.advance(1000)
		s.render()
		s.advance(1000)
		s.render()
		expect(s.buttons()[0]).toBe(pause)
	})

	it('interruption count change rebuilds with the updated label', () => {
		const s = setup()
		s.engine.startFocus({})
		s.render()
		s.engine.registerInterruption()
		s.render()
		expect(s.labels()[2]).toBe('Interrupted +1 (1)')
	})

	it('paused focus: Resume node survives re-dispatches', () => {
		const s = setup()
		s.engine.startFocus({})
		s.advance(60_000)
		s.engine.pause()
		s.render()
		expect(s.labels()[0]).toBe('Resume')
		const resume = s.buttons()[0]
		s.render()
		expect(s.buttons()[0]).toBe(resume)
	})

	it('waiting break: Start break + Skip break nodes survive re-dispatches', () => {
		const s = setup()
		s.engine.startFocus({})
		s.advance(25 * 60_000)
		s.engine.tick()
		expect(s.engine.getSnapshot().phase).toBe('shortBreak')
		s.render()
		expect(s.labels()).toEqual(['Start break', 'Skip break'])
		const startBreak = s.buttons()[0]
		const skip = s.buttons()[1]
		s.advance(1000)
		s.render()
		expect(s.buttons()[0]).toBe(startBreak)
		expect(s.buttons()[1]).toBe(skip)
	})

	it('running break: Pause + Skip break nodes survive re-dispatches', () => {
		const s = setup()
		s.engine.startFocus({})
		s.advance(25 * 60_000)
		s.engine.tick()
		s.engine.start()
		s.render()
		expect(s.labels()).toEqual(['Pause', 'Skip break'])
		const pause = s.buttons()[0]
		s.advance(1000)
		s.render()
		expect(s.buttons()[0]).toBe(pause)
	})

	it('paused break shows Resume (not Start break) and survives re-dispatches', () => {
		const s = setup()
		s.engine.startFocus({})
		s.advance(25 * 60_000)
		s.engine.tick()
		s.engine.start()
		s.advance(60_000)
		s.engine.pause()
		s.render()
		expect(s.labels()).toEqual(['Resume', 'Skip break'])
		const resume = s.buttons()[0]
		s.render()
		expect(s.buttons()[0]).toBe(resume)
	})

	it('skipBreak returns to a fresh idle Start row', () => {
		const s = setup()
		s.engine.startFocus({})
		s.advance(25 * 60_000)
		s.engine.tick()
		s.render()
		s.engine.skipBreak()
		s.render()
		expect(s.labels()).toEqual(['Start'])
	})

	it('a fresh mount (skeleton rebuild) forces a rebuild even with unchanged state', () => {
		const s = setup()
		s.render()
		const old = s.buttons()[0]
		// a new component instance on a new host = a fresh mount (lastSig reset),
		// exactly what buildSkeleton does on popout / leaf reuse
		const component2 = createButtonsComponent(s.deps)
		const host2 = makeStubEl()
		component2.mount(host2, s.ctx)
		component2.onStructure!(s.state())
		const buttonsHost2 = host2.children[0]
		expect(buttonsHost2.children.length).toBe(1)
		expect(buttonsHost2.children[0]).not.toBe(old)
		expect(buttonsHost2.children[0].text).toBe('Start')
	})
})
