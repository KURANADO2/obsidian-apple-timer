import { describe, expect, test } from 'vitest'
import { appleRow, appleRenderUnchanged, capWarnings, durationEditWhich, interruptButtonLabel, msToNextSecondBoundary, noteKeyAction, peerStructureChanged, resolveRemaining, RING_CIRCUMFERENCE, ringDashOffset, shouldOfferWrapUp, TWIG_FALLEN_CAP, twigAnimDiff, twigLayout, twigRenderUnchanged, twigRow } from '../src/ui/viewHelpers'
import type { AppleRenderState, TwigRenderState } from '../src/ui/viewHelpers'
import type { PersonView } from '../src/presence/peerStore'
import type { TimerSnapshot } from '../src/types'
import { formatClock } from '../src/format/time'

describe('msToNextSecondBoundary', () => {
	test('fractional remainder → delay is the fractional part plus a 2ms overshoot (tick lands just past the flip)', () => {
		expect(msToNextSecondBoundary(23_400)).toBe(402)
		expect(msToNextSecondBoundary(500)).toBe(502)
		expect(msToNextSecondBoundary(4_500_999)).toBe(1001)
	})

	test('exactly on a boundary → the overshoot only, never 0 and never a full extra second', () => {
		expect(msToNextSecondBoundary(23_000)).toBe(2)
		expect(msToNextSecondBoundary(60_000)).toBe(2)
	})

	test('zero remaining → a full second (completion is the engine event\'s job)', () => {
		expect(msToNextSecondBoundary(0)).toBe(1000)
	})

	test('negative remaining (clock past the end) → clamped, a full second', () => {
		expect(msToNextSecondBoundary(-500)).toBe(1000)
	})
})

describe('countdown chain — no skipped digits (regression: zero-lateness boundary fire)', () => {
	// Mirrors timerView.scheduleClockTick + render: each fire lands after
	// delay + lateness, the digit is formatClock(remaining), and the next delay
	// is recomputed from the remaining at schedule time (a hair after the fire).
	// A fire landing EXACTLY on a whole-second boundary (zero lateness) used to
	// still show the old digit, hit the `|| 1000` branch, and skip the next
	// digit — the intermittent "55 → 53" jump. The chain must decrement by
	// exactly one under every realistic lateness pattern, including zeros.
	function runChain(latenessSeq: number[], endsAt = 60_000): number[] {
		const totalSec = (ms: number): number => {
			const [m, s] = formatClock(Math.max(0, ms)).split(':').map(Number)
			return m * 60 + s
		}
		let now = 0.5 // first render after startFocus is already ~0.5ms in
		let remaining = endsAt - now
		let prev = totalSec(remaining)
		const visible = [prev]
		let delay = msToNextSecondBoundary(remaining)
		for (let i = 0; now < endsAt + 50 && i < 200; i++) {
			now += delay + latenessSeq[i % latenessSeq.length]
			remaining = endsAt - now
			if (remaining < -50) break
			const d = totalSec(remaining)
			if (d !== prev) { visible.push(d); prev = d }
			delay = msToNextSecondBoundary(endsAt - (now + 0.4))
		}
		return visible
	}

	const sequences: Array<[string, number[]]> = [
		['steady 1ms', [1]],
		['steady 2ms', [2]],
		['occasional zero', [1, 1, 0, 1, 2, 1, 1, 2]],
		['frequent zero', [1, 0, 2, 1, 1, 0, 1, 2, 1, 1]],
		['mixed 0-3ms', [2, 1, 0, 3, 1, 2, 0, 1, 1, 2, 3, 0]],
		['mixed 0-5ms', [0, 5, 1, 0, 2, 4, 0, 1, 3, 0, 2, 1]],
	]

	for (const [name, seq] of sequences) {
		test(`no digit skipped under ${name} lateness`, () => {
			const visible = runChain(seq)
			for (let i = 1; i < visible.length; i++) {
				expect(visible[i - 1] - visible[i]).toBe(1)
			}
			expect(visible[0]).toBe(59)
			expect(visible[visible.length - 1]).toBe(0)
		})
	}
})

describe('ringDashOffset', () => {
	test('full remaining → offset 0 (complete ring)', () => {
		expect(ringDashOffset(25 * 60_000, 25 * 60_000)).toBe(0)
	})

	test('nothing remaining → full circumference (empty ring)', () => {
		expect(ringDashOffset(0, 25 * 60_000)).toBeCloseTo(RING_CIRCUMFERENCE, 6)
	})

	test('halfway → half circumference', () => {
		expect(ringDashOffset(12.5 * 60_000, 25 * 60_000)).toBeCloseTo(RING_CIRCUMFERENCE / 2, 6)
	})

	test('negative remaining and zero total are clamped to an empty ring', () => {
		expect(ringDashOffset(-1000, 25 * 60_000)).toBeCloseTo(RING_CIRCUMFERENCE, 6)
		expect(ringDashOffset(1000, 0)).toBeCloseTo(RING_CIRCUMFERENCE, 6)
	})
})

describe('appleRow', () => {
	test('idle with 2 completed → 2 filled, no pulse', () => {
		expect(appleRow(4, 2, false)).toEqual({ filled: 2, pulsingIndex: null })
	})

	test('running focus at cycleIndex 1 → slot 1 pulses', () => {
		expect(appleRow(4, 1, true)).toEqual({ filled: 1, pulsingIndex: 1 })
	})

	test('first running focus → slot 0 pulses, none filled', () => {
		expect(appleRow(4, 0, true)).toEqual({ filled: 0, pulsingIndex: 0 })
	})

	test('row length follows the configured interval', () => {
		expect(appleRow(2, 0, false)).toEqual({ filled: 0, pulsingIndex: null })
		expect(appleRow(8, 7, true)).toEqual({ filled: 7, pulsingIndex: 7 })
	})
})

describe('interruptButtonLabel', () => {
	test('zero interruptions → plain label', () => {
		expect(interruptButtonLabel(0)).toBe('Interrupted +1')
	})

	test('shows the running count once interrupted (visible feedback for the click)', () => {
		expect(interruptButtonLabel(1)).toBe('Interrupted +1 (1)')
		expect(interruptButtonLabel(3)).toBe('Interrupted +1 (3)')
	})
})

describe('twigRow', () => {
	test('filled/pulsingIndex match appleRow case for case (4,2,false)', () => {
		const state = twigRow(4, 2, 0, false)
		expect(state.filled).toBe(appleRow(4, 2, false).filled)
		expect(state.pulsingIndex).toBe(appleRow(4, 2, false).pulsingIndex)
		expect(state.filled).toBe(2)
		expect(state.pulsingIndex).toBeNull()
	})

	test('filled/pulsingIndex match appleRow case for case (4,1,true)', () => {
		const state = twigRow(4, 1, 0, true)
		expect(state.filled).toBe(appleRow(4, 1, true).filled)
		expect(state.pulsingIndex).toBe(appleRow(4, 1, true).pulsingIndex)
		expect(state.filled).toBe(1)
		expect(state.pulsingIndex).toBe(1)
	})

	test('filled/pulsingIndex match appleRow case for case (8,7,true)', () => {
		const state = twigRow(8, 7, 0, true)
		expect(state.filled).toBe(appleRow(8, 7, true).filled)
		expect(state.pulsingIndex).toBe(appleRow(8, 7, true).pulsingIndex)
		expect(state.filled).toBe(7)
		expect(state.pulsingIndex).toBe(7)
	})

	test('fallen cap is 6', () => {
		expect(TWIG_FALLEN_CAP).toBe(6)
	})

	test('cycleFallen 0 → nothing displayed, no extra', () => {
		const state = twigRow(4, 2, 0, false)
		expect(state.fallenDisplayed).toBe(0)
		expect(state.fallenExtra).toBe(0)
	})

	test('cycleFallen 6 → exactly at the cap, no extra', () => {
		const state = twigRow(4, 2, 6, false)
		expect(state.fallenDisplayed).toBe(6)
		expect(state.fallenExtra).toBe(0)
	})

	test('cycleFallen 7 → capped display, +1 extra', () => {
		const state = twigRow(4, 2, 7, false)
		expect(state.fallenDisplayed).toBe(6)
		expect(state.fallenExtra).toBe(1)
	})

	test('cycleFallen 20 → capped display, +14 extra (true total always recoverable)', () => {
		const state = twigRow(4, 2, 20, false)
		expect(state.fallenDisplayed).toBe(6)
		expect(state.fallenExtra).toBe(14)
		expect(state.fallenDisplayed + state.fallenExtra).toBe(20)
	})
})

describe('twigLayout', () => {
	test('viewBox is 248×78', () => {
		const layout = twigLayout(4)
		expect(layout.viewBoxW).toBe(248)
		expect(layout.viewBoxH).toBe(78)
	})

	test('slotXs evenly spread in [24,224] for interval 2..8', () => {
		for (let interval = 2; interval <= 8; interval++) {
			const { slotXs } = twigLayout(interval)
			expect(slotXs).toHaveLength(interval)
			expect(slotXs[0]).toBeCloseTo(24, 6)
			expect(slotXs[interval - 1]).toBeCloseTo(224, 6)
			const step = (224 - 24) / (interval - 1)
			for (let i = 1; i < interval; i++) {
				expect(slotXs[i] - slotXs[i - 1]).toBeCloseTo(step, 6)
			}
		}
	})

	test('never-overflow: every apple extent stays inside [0,viewBoxW] for interval 2..8', () => {
		for (let interval = 2; interval <= 8; interval++) {
			const { slotXs, appleK, viewBoxW } = twigLayout(interval)
			for (const slotX of slotXs) {
				expect(slotX - 8 * appleK).toBeGreaterThanOrEqual(0)
				expect(slotX + 11 * appleK).toBeLessThanOrEqual(viewBoxW)
			}
		}
	})

	test('appleK never grows as interval increases (step-down, never up)', () => {
		let prevK = Infinity
		for (let interval = 2; interval <= 8; interval++) {
			const { appleK } = twigLayout(interval)
			expect(appleK).toBeLessThanOrEqual(prevK)
			expect(appleK).toBeGreaterThan(0)
			prevK = appleK
		}
	})
})

describe('twigAnimDiff', () => {
	test('prev null (first frame) → nothing plays', () => {
		expect(twigAnimDiff(null, { filled: 3, fallen: 2 })).toEqual({ popSlot: null, dropFallen: false })
	})

	test('filled 2→3 → the newly filled slot 2 pops, no drop', () => {
		expect(twigAnimDiff({ filled: 2, fallen: 1 }, { filled: 3, fallen: 1 })).toEqual({ popSlot: 2, dropFallen: false })
	})

	test('fallen 1→2 → drop plays, no pop', () => {
		expect(twigAnimDiff({ filled: 2, fallen: 1 }, { filled: 2, fallen: 2 })).toEqual({ popSlot: null, dropFallen: true })
	})

	test('filled 3→0 (cycle reset) → calm rearrange, nothing plays', () => {
		expect(twigAnimDiff({ filled: 3, fallen: 2 }, { filled: 0, fallen: 0 })).toEqual({ popSlot: null, dropFallen: false })
	})

	test('state unchanged (per-second re-render) → nothing replays', () => {
		expect(twigAnimDiff({ filled: 2, fallen: 1 }, { filled: 2, fallen: 1 })).toEqual({ popSlot: null, dropFallen: false })
	})
})

describe('twigRenderUnchanged (skip-rebuild equality, fix D1)', () => {
	const base: TwigRenderState = {
		interval: 4,
		state: { filled: 2, pulsingIndex: 2, fallenDisplayed: 1, fallenExtra: 0 },
	}
	const clone = (): TwigRenderState => ({ interval: base.interval, state: { ...base.state } })

	test('null prev (first twig frame / after dots) → must rebuild', () => {
		expect(twigRenderUnchanged(null, base)).toBe(false)
	})

	test('all fields equal (fresh objects) → skip rebuild, keep mounted SVG + animations', () => {
		expect(twigRenderUnchanged(base, clone())).toBe(true)
	})

	test('filled change → rebuild', () => {
		const next = clone()
		next.state.filled = 3
		expect(twigRenderUnchanged(base, next)).toBe(false)
	})

	test('pulsingIndex change (focus start/stop) → rebuild', () => {
		const stopped = clone()
		stopped.state.pulsingIndex = null
		expect(twigRenderUnchanged(base, stopped)).toBe(false)
		const started: TwigRenderState = { interval: 4, state: { filled: 2, pulsingIndex: 2, fallenDisplayed: 1, fallenExtra: 0 } }
		const idle: TwigRenderState = { interval: 4, state: { ...started.state, pulsingIndex: null } }
		expect(twigRenderUnchanged(idle, started)).toBe(false)
		const moved = clone()
		moved.state.pulsingIndex = 3
		expect(twigRenderUnchanged(base, moved)).toBe(false)
	})

	test('fallenDisplayed change → rebuild', () => {
		const next = clone()
		next.state.fallenDisplayed = 2
		expect(twigRenderUnchanged(base, next)).toBe(false)
	})

	test('fallenExtra change (7th+ fallen, "+N" text) → rebuild', () => {
		const capped: TwigRenderState = { interval: 4, state: { filled: 2, pulsingIndex: null, fallenDisplayed: 6, fallenExtra: 0 } }
		const more: TwigRenderState = { interval: 4, state: { ...capped.state, fallenExtra: 1 } }
		expect(twigRenderUnchanged(capped, more)).toBe(false)
	})

	test('interval change (layout differs) → rebuild even when row state is equal', () => {
		const next = clone()
		next.interval = 6
		expect(twigRenderUnchanged(base, next)).toBe(false)
	})

	test('per-second tick with identical twigRow output → skip', () => {
		const a: TwigRenderState = { interval: 4, state: twigRow(4, 2, 1, true) }
		const b: TwigRenderState = { interval: 4, state: twigRow(4, 2, 1, true) }
		expect(twigRenderUnchanged(a, b)).toBe(true)
	})
})

describe('appleRenderUnchanged (dots skip-rebuild equality — steady pulse)', () => {
	const base: AppleRenderState = { interval: 4, state: { filled: 2, pulsingIndex: 2 } }
	const clone = (): AppleRenderState => ({ interval: base.interval, state: { ...base.state } })

	test('null prev (first dots frame / after twig / skeleton rebuild) → must rebuild', () => {
		expect(appleRenderUnchanged(null, base)).toBe(false)
	})

	test('all fields equal (fresh objects) → skip rebuild, keep the running pulse animation', () => {
		expect(appleRenderUnchanged(base, clone())).toBe(true)
	})

	test('filled change (focus completed) → rebuild', () => {
		const next = clone()
		next.state.filled = 3
		expect(appleRenderUnchanged(base, next)).toBe(false)
	})

	test('pulsingIndex change (focus start/stop/move) → rebuild', () => {
		const stopped = clone()
		stopped.state.pulsingIndex = null
		expect(appleRenderUnchanged(base, stopped)).toBe(false)
		const moved = clone()
		moved.state.pulsingIndex = 3
		expect(appleRenderUnchanged(base, moved)).toBe(false)
	})

	test('interval change (slot count differs) → rebuild even when row state is equal', () => {
		const next = clone()
		next.interval = 6
		expect(appleRenderUnchanged(base, next)).toBe(false)
	})

	test('per-second tick and 3s presence poll with identical appleRow output → skip (pulse keeps its own 1.2s cadence)', () => {
		const a: AppleRenderState = { interval: 4, state: appleRow(4, 2, true) }
		const b: AppleRenderState = { interval: 4, state: appleRow(4, 2, true) }
		expect(appleRenderUnchanged(a, b)).toBe(true)
	})
})

describe('noteKeyAction (quick-note input keys)', () => {
	const ev = (over: Partial<{ key: string; isComposing: boolean; keyCode: number }> = {}) => ({
		key: 'Enter', isComposing: false, keyCode: 13, ...over,
	})
	test('IME composing Enter confirms candidates, never submits half-typed pinyin', () => {
		expect(noteKeyAction(ev({ isComposing: true }), 'xiangqi')).toBe('ignore')
	})
	test('IME keyCode 229 (composition keydown) is ignored even without isComposing', () => {
		expect(noteKeyAction(ev({ keyCode: 229 }), 'xiangqi')).toBe('ignore')
	})
	test('IME composing Esc cancels candidates, never collapses the row', () => {
		expect(noteKeyAction(ev({ key: 'Escape', isComposing: true }), 'xiangqi')).toBe('ignore')
	})
	test('plain Enter with text submits unclassified; empty Enter skips', () => {
		expect(noteKeyAction(ev(), '想起要取快递')).toBe('submit')
		expect(noteKeyAction(ev(), '   ')).toBe('skip')
	})
	test('plain Esc skips; other keys are ignored', () => {
		expect(noteKeyAction(ev({ key: 'Escape' }), 'x')).toBe('skip')
		expect(noteKeyAction(ev({ key: 'a' }), 'x')).toBe('ignore')
	})
})

describe('resolveRemaining (pure port of timerView.remainingMs, injected now)', () => {
	const snap = (over: Partial<TimerSnapshot> = {}): TimerSnapshot => ({
		phase: 'focus',
		running: true,
		endsAtMs: 60_000,
		remainingMs: null,
		startedAtMs: 0,
		cycleIndex: 0,
		cycleFallen: 0,
		title: '',
		anchor: null,
		interruptions: 0,
		...over,
	})

	test('running with endsAt → max(0, endsAt − now)', () => {
		expect(resolveRemaining(snap({ endsAtMs: 90_000 }), 150_000, 30_000)).toBe(60_000)
	})

	test('running past the end → clamped to 0, never negative', () => {
		expect(resolveRemaining(snap({ endsAtMs: 90_000 }), 150_000, 95_000)).toBe(0)
	})

	test('paused (non-idle, not running) → the snapshot remainingMs, now-independent', () => {
		const paused = snap({ running: false, endsAtMs: null, remainingMs: 42_000 })
		expect(resolveRemaining(paused, 150_000, 30_000)).toBe(42_000)
		expect(resolveRemaining(paused, 150_000, 999_000)).toBe(42_000)
	})

	test('waiting break (non-idle, not running, full remaining) → remainingMs', () => {
		const waiting = snap({ phase: 'shortBreak', running: false, endsAtMs: null, remainingMs: 300_000 })
		expect(resolveRemaining(waiting, 300_000, 10_000)).toBe(300_000)
	})

	test('idle → totalMs (full ring)', () => {
		const idle = snap({ phase: 'idle', running: false, endsAtMs: null, remainingMs: null })
		expect(resolveRemaining(idle, 1_500_000, 30_000)).toBe(1_500_000)
	})

	test('running without endsAtMs (defensive) → falls through to totalMs, same as the old view logic', () => {
		expect(resolveRemaining(snap({ endsAtMs: null }), 150_000, 30_000)).toBe(150_000)
	})

	test('paused without remainingMs (defensive) → falls through to totalMs, symmetric to the running case', () => {
		const broken = snap({ running: false, endsAtMs: null, remainingMs: null })
		expect(resolveRemaining(broken, 150_000, 30_000)).toBe(150_000)
	})
})

describe('durationEditWhich (shared by clock editor commit + wheel gesture)', () => {
	test('idle → edits the NEXT focus', () => {
		expect(durationEditWhich('idle')).toBe('focus')
	})

	test('every break phase → edits THIS break', () => {
		expect(durationEditWhich('shortBreak')).toBe('break')
		expect(durationEditWhich('longBreak')).toBe('break')
	})

	test('focus (running/paused, not a waiting window) → break branch, matching the legacy ternary', () => {
		expect(durationEditWhich('focus')).toBe('break')
	})
})

describe('peerStructureChanged (peers DOM rebuild gate — spec §8 R1)', () => {
	const person = (over: Partial<PersonView> = {}): PersonView => ({
		personId: 'p1',
		name: 'Alice',
		phase: 'focus',
		running: true,
		remainingMs: 60_000,
		cycleIndex: 1,
		today: { count: 5, minutes: 125 },
		activeDeviceCount: 1,
		stale: false,
		lastSeenAgeMs: 0,
		...over,
	})
	const bob = person({ personId: 'p2', name: 'Bob', phase: 'shortBreak' })

	test('identical structure (fresh objects) → false, keep the cards', () => {
		expect(peerStructureChanged([person(), bob], [person(), bob])).toBe(false)
	})

	test('empty vs empty → false', () => {
		expect(peerStructureChanged([], [])).toBe(false)
	})

	test('time-derived fields only (remainingMs / stale / lastSeen age) → false (updated per second on existing nodes)', () => {
		const prev = [person()]
		const next = [person({ remainingMs: 59_000, stale: true, lastSeenAgeMs: 180_000 })]
		expect(peerStructureChanged(prev, next)).toBe(false)
	})

	test('running / today / cycleIndex / device count are not card structure → false', () => {
		const prev = [person()]
		const next = [person({ running: false, today: { count: 6, minutes: 150 }, cycleIndex: 2, activeDeviceCount: 2 })]
		expect(peerStructureChanged(prev, next)).toBe(false)
	})

	test('person joins or leaves (id set differs) → true', () => {
		expect(peerStructureChanged([person()], [person(), bob])).toBe(true)
		expect(peerStructureChanged([person(), bob], [person()])).toBe(true)
		expect(peerStructureChanged([], [person()])).toBe(true)
	})

	test('same people, different order → true (ordered id list is structure)', () => {
		expect(peerStructureChanged([person(), bob], [bob, person()])).toBe(true)
	})

	test('id replaced at the same position → true', () => {
		expect(peerStructureChanged([person()], [person({ personId: 'p9' })])).toBe(true)
	})

	test('name change → true', () => {
		expect(peerStructureChanged([person()], [person({ name: 'Alicia' })])).toBe(true)
	})

	test('phase change → true', () => {
		expect(peerStructureChanged([person()], [person({ phase: 'longBreak' })])).toBe(true)
	})

	test('title appears / changes / disappears → true', () => {
		expect(peerStructureChanged([person()], [person({ title: 'Sprint 12' })])).toBe(true)
		expect(peerStructureChanged([person({ title: 'Sprint 12' })], [person({ title: 'Sprint 13' })])).toBe(true)
		expect(peerStructureChanged([person({ title: 'Sprint 12' })], [person()])).toBe(true)
	})

	test('task appears / changes / disappears → true', () => {
		expect(peerStructureChanged([person()], [person({ task: 'Fix the relay' })])).toBe(true)
		expect(peerStructureChanged([person({ task: 'Fix the relay' })], [person({ task: 'Ship 1.9.2' })])).toBe(true)
		expect(peerStructureChanged([person({ task: 'Fix the relay' })], [person()])).toBe(true)
	})

	test('second person changes while the first is untouched → true (whole list is compared)', () => {
		expect(peerStructureChanged([person(), bob], [person(), bob])).toBe(false)
		expect(peerStructureChanged([person(), bob], [person(), { ...bob, name: 'Bobby' }])).toBe(true)
	})
})

describe('shouldOfferWrapUp (design 2026-12-17 §3.2: only done, never abandoned)', () => {
	const on = { askWrapUpNote: true, enableLogging: true }
	test('completed focus with logging and toggle on → offer', () => {
		expect(shouldOfferWrapUp('focus-completed', on)).toBe(true)
	})
	test('abandoned focus never offers (user ruling: no interrogation on failure)', () => {
		expect(shouldOfferWrapUp('focus-abandoned', on)).toBe(false)
	})
	test('break and focus-started events never offer', () => {
		expect(shouldOfferWrapUp('break-completed', on)).toBe(false)
		expect(shouldOfferWrapUp('focus-started', on)).toBe(false)
	})
	test('toggle off → no offer', () => {
		expect(shouldOfferWrapUp('focus-completed', { ...on, askWrapUpNote: false })).toBe(false)
	})
	test('logging off → no offer', () => {
		expect(shouldOfferWrapUp('focus-completed', { ...on, enableLogging: false })).toBe(false)
	})
})

describe('capWarnings (apple-stats⑥)', () => {
	test('three or fewer warnings pass through unchanged', () => {
		expect(capWarnings([])).toEqual([])
		expect(capWarnings(['a'])).toEqual(['a'])
		expect(capWarnings(['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
	})

	test('more than three collapse the tail to "and N more"', () => {
		expect(capWarnings(['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c', 'and 1 more'])
		expect(capWarnings(['a', 'b', 'c', 'd', 'e'])).toEqual(['a', 'b', 'c', 'and 2 more'])
	})

	test('does not mutate the input array', () => {
		const input = ['a', 'b', 'c', 'd', 'e']
		capWarnings(input)
		expect(input).toEqual(['a', 'b', 'c', 'd', 'e'])
	})

	test('a custom cap is honored', () => {
		expect(capWarnings(['a', 'b', 'c'], 2)).toEqual(['a', 'b', 'and 1 more'])
	})
})
