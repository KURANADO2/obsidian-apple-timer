import { describe, expect, test } from 'vitest'
import { PanelDispatcher } from '../src/ui/panel/dispatcher'
import type { DispatcherSeams, PanelComponent, PanelState } from '../src/ui/panel/types'

/**
 * Fake seams: rAF callbacks queue up and fire only when the test flushes a
 * frame generation, so scheduling (and the absence of it) is observable.
 * The dispatcher must never touch real timers or Date.now — everything it
 * uses arrives through this object.
 */
function makeSeams(initialVisible = true) {
	let visible = initialVisible
	let nextId = 1
	const frames = new Map<number, (t: number) => void>()
	const timeouts = new Map<number, () => void>()
	const cancelledFrames: number[] = []
	const clearedTimeouts: number[] = []
	const seams: DispatcherSeams = {
		now: () => 0,
		raf: (cb) => { const id = nextId++; frames.set(id, cb); return id },
		cancelRaf: (id) => { cancelledFrames.push(id); frames.delete(id) },
		setTimeout: (cb) => { const id = nextId++; timeouts.set(id, cb); return id },
		clearTimeout: (id) => { clearedTimeouts.push(id); timeouts.delete(id) },
		isVisible: () => visible,
	}
	return {
		seams,
		setVisible: (v: boolean) => { visible = v },
		pendingFrames: () => frames.size,
		pendingTimeouts: () => timeouts.size,
		cancelledFrames,
		clearedTimeouts,
		/** fire every currently pending rAF callback once (one frame generation) */
		flushFrame: (t = 16) => {
			const cbs = [...frames.values()]
			frames.clear()
			for (const cb of cbs) cb(t)
		},
	}
}

/** spy component: records every hook call */
function spyComponent() {
	const calls = {
		structure: [] as PanelState[],
		second: [] as PanelState[],
		frame: [] as number[],
		mounted: 0,
		disposed: 0,
	}
	const component: PanelComponent = {
		mount: () => { calls.mounted++ },
		dispose: () => { calls.disposed++ },
		onStructure: (s) => { calls.structure.push(s) },
		onSecond: (s) => { calls.second.push(s) },
		onFrame: (t) => { calls.frame.push(t) },
	}
	return { component, calls }
}

// the dispatcher routes state opaquely — it never reads a field, so empty
// stand-ins are enough; identity assertions use toBe (two distinct {} objects
// are deep-equal, so toEqual could not tell state and otherState apart)
const state = {} as PanelState
const otherState = {} as PanelState

describe('PanelDispatcher routing (pure: one cadence, one hook)', () => {
	test('dispatchStructure calls only onStructure, on every component, with the same state, in registration order', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const a = spyComponent()
		const b = spyComponent()
		d.register(a.component)
		d.register(b.component)
		d.dispatchStructure(state)
		expect(a.calls.structure).toHaveLength(1)
		expect(a.calls.structure[0]).toBe(state)
		expect(b.calls.structure).toHaveLength(1)
		expect(b.calls.structure[0]).toBe(state)
		expect(a.calls.second).toEqual([])
		expect(b.calls.second).toEqual([])
		expect(a.calls.frame).toEqual([])
		expect(b.calls.frame).toEqual([])
		expect(h.pendingFrames()).toBe(0) // structure routing never starts the frame loop
	})

	test('tickSecond calls only onSecond, on every component, with the same state', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const a = spyComponent()
		const b = spyComponent()
		d.register(a.component)
		d.register(b.component)
		d.tickSecond(state)
		d.tickSecond(otherState)
		expect(a.calls.second).toHaveLength(2)
		expect(a.calls.second[0]).toBe(state)
		expect(a.calls.second[1]).toBe(otherState)
		expect(b.calls.second).toHaveLength(2)
		expect(b.calls.second[0]).toBe(state)
		expect(b.calls.second[1]).toBe(otherState)
		expect(a.calls.structure).toEqual([])
		expect(b.calls.structure).toEqual([])
		expect(a.calls.frame).toEqual([])
		expect(h.pendingFrames()).toBe(0)
	})

	test('components without the optional hooks are skipped, never crash', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const bare: PanelComponent = { mount: () => {}, dispose: () => {} }
		const a = spyComponent()
		d.register(bare)
		d.register(a.component)
		d.dispatchStructure(state)
		d.tickSecond(state)
		d.setFrameActive(true)
		h.flushFrame(16)
		expect(a.calls.structure).toHaveLength(1)
		expect(a.calls.structure[0]).toBe(state)
		expect(a.calls.second).toHaveLength(1)
		expect(a.calls.second[0]).toBe(state)
		expect(a.calls.frame).toEqual([16])
	})
})

describe('PanelDispatcher frame loop (rAF cadence, visibility-gated)', () => {
	test('setFrameActive(true) + visible → one raf pending; each fire calls onFrame with the rAF timestamp and self-schedules exactly one next frame', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const a = spyComponent()
		d.register(a.component)
		d.setFrameActive(true)
		expect(h.pendingFrames()).toBe(1)
		h.flushFrame(100)
		expect(a.calls.frame).toEqual([100]) // the rAF timestamp, not seams.now() (which stays 0)
		expect(h.pendingFrames()).toBe(1) // self-scheduled
		h.flushFrame(116)
		expect(a.calls.frame).toEqual([100, 116])
		expect(h.pendingFrames()).toBe(1)
	})

	test('setFrameActive(true) while a frame is already pending does not double-schedule', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		d.setFrameActive(true)
		d.setFrameActive(true)
		expect(h.pendingFrames()).toBe(1)
	})

	test('setFrameActive(false) → cancelRaf on the pending id, no further onFrame', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const a = spyComponent()
		d.register(a.component)
		d.setFrameActive(true)
		h.flushFrame(16)
		d.setFrameActive(false)
		expect(h.cancelledFrames.length).toBe(1)
		expect(h.pendingFrames()).toBe(0)
		h.flushFrame(32)
		expect(a.calls.frame).toEqual([16]) // nothing after stop
	})

	test('active but invisible from the start → no frame scheduled at all', () => {
		const h = makeSeams(false)
		const d = new PanelDispatcher(h.seams)
		const a = spyComponent()
		d.register(a.component)
		d.setFrameActive(true)
		expect(h.pendingFrames()).toBe(0)
		h.flushFrame(16)
		expect(a.calls.frame).toEqual([])
	})

	test('loop running, view becomes invisible → the next fire does no work and stops self-scheduling', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const a = spyComponent()
		d.register(a.component)
		d.setFrameActive(true)
		h.flushFrame(16)
		expect(a.calls.frame).toEqual([16])
		h.setVisible(false)
		h.flushFrame(32)
		expect(a.calls.frame).toEqual([16]) // hidden frame burns no component work
		expect(h.pendingFrames()).toBe(0) // loop stopped
	})

	test('visibility restored + setFrameActive(true) re-arms the stopped loop', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const a = spyComponent()
		d.register(a.component)
		d.setFrameActive(true)
		h.setVisible(false)
		h.flushFrame(16) // loop stops here
		expect(h.pendingFrames()).toBe(0)
		h.setVisible(true)
		d.setFrameActive(true) // still active — must re-arm, not be swallowed as a no-op
		expect(h.pendingFrames()).toBe(1)
		h.flushFrame(48)
		expect(a.calls.frame).toEqual([48])
		expect(h.pendingFrames()).toBe(1)
	})

	test('structure/second routing during an active loop leaves the pending frame untouched', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const a = spyComponent()
		d.register(a.component)
		d.setFrameActive(true)
		d.dispatchStructure(state)
		d.tickSecond(state)
		expect(h.pendingFrames()).toBe(1)
		expect(a.calls.frame).toEqual([])
	})
})

describe('PanelDispatcher frame-loop re-entrancy (onFrame may act on the dispatcher itself)', () => {
	test('onFrame re-entering setFrameActive(false→true) does not fork a second parallel loop', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const reentrant: PanelComponent = {
			mount: () => {},
			dispose: () => {},
			onFrame: () => { d.setFrameActive(false); d.setFrameActive(true) },
		}
		d.register(reentrant)
		d.setFrameActive(true)
		h.flushFrame(16)
		// the re-entrant arm already scheduled the next frame; the fire tail
		// must not schedule a second one (two loops = double onFrame per frame)
		expect(h.pendingFrames()).toBe(1)
		h.flushFrame(32)
		expect(h.pendingFrames()).toBe(1) // still exactly one loop, one fire per generation
	})

	test('onFrame calling dispose() leaves no pending frame behind', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		let fires = 0
		const suicidal: PanelComponent = {
			mount: () => {},
			dispose: () => {},
			onFrame: () => { fires++; d.dispose() },
		}
		d.register(suicidal)
		d.setFrameActive(true)
		h.flushFrame(16)
		expect(fires).toBe(1)
		expect(h.pendingFrames()).toBe(0) // no frame may survive dispose
		h.flushFrame(32)
		expect(fires).toBe(1)
	})

	test('onFrame calling setFrameActive(false) is not resurrected by the fire tail', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const stopper: PanelComponent = {
			mount: () => {},
			dispose: () => {},
			onFrame: () => d.setFrameActive(false),
		}
		d.register(stopper)
		d.setFrameActive(true)
		h.flushFrame(16)
		expect(h.pendingFrames()).toBe(0)
	})
})

describe('PanelDispatcher dispose (no timer survives the view)', () => {
	test('dispose cancels the pending frame; nothing fires afterwards and the loop cannot re-arm', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		const a = spyComponent()
		d.register(a.component)
		d.setFrameActive(true)
		h.flushFrame(16)
		d.dispose()
		expect(h.cancelledFrames.length).toBe(1)
		expect(h.pendingFrames()).toBe(0)
		expect(h.pendingTimeouts()).toBe(0)
		h.flushFrame(32)
		expect(a.calls.frame).toEqual([16])
		d.setFrameActive(true) // a disposed dispatcher never schedules again
		expect(h.pendingFrames()).toBe(0)
	})

	test('dispose without an active loop is calm and idempotent', () => {
		const h = makeSeams()
		const d = new PanelDispatcher(h.seams)
		d.dispose()
		d.dispose()
		expect(h.cancelledFrames).toEqual([])
		expect(h.pendingFrames()).toBe(0)
		expect(h.pendingTimeouts()).toBe(0)
	})
})
