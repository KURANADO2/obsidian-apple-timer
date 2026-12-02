import { describe, expect, test } from 'vitest'
import type { PersonView } from '../src/presence/peerStore'
import { peerCardModel } from '../src/ui/viewHelpers'

function person(overrides: Partial<PersonView> = {}): PersonView {
	return {
		personId: 'p1',
		name: 'Alice',
		phase: 'idle',
		running: false,
		remainingMs: 0,
		cycleIndex: 0,
		today: { count: 5, minutes: 125 },
		activeDeviceCount: 1,
		stale: false,
		lastSeenAgeMs: 0,
		...overrides,
	}
}

describe('peerCardModel', () => {
	test('focus running: red dot, phase label, MM:SS clock, today text', () => {
		const model = peerCardModel(person({ phase: 'focus', running: true, remainingMs: 754_000 }))
		expect(model.dotClass).toBe('at-dot-focus')
		expect(model.phaseLabel).toBe('Focus')
		expect(model.clockText).toBe('12:34')
		expect(model.todayText).toBe('🍎 5 · 125 min today')
		expect(model.lastSeenText).toBeNull()
		expect(model.deviceHint).toBeNull()
	})

	test('paused focus: idle-colored dot and (paused) suffix, frozen clock shown', () => {
		const model = peerCardModel(person({ phase: 'focus', running: false, remainingMs: 42_000 }))
		expect(model.dotClass).toBe('at-dot-idle')
		expect(model.phaseLabel).toBe('Focus (paused)')
		expect(model.clockText).toBe('00:42')
	})

	test('running short break: green dot', () => {
		const model = peerCardModel(person({ phase: 'shortBreak', running: true, remainingMs: 200_000 }))
		expect(model.dotClass).toBe('at-dot-break')
		expect(model.phaseLabel).toBe('Short break')
		expect(model.clockText).toBe('03:20')
	})

	test('idle: Ready label, no clock', () => {
		const model = peerCardModel(person({ phase: 'idle' }))
		expect(model.dotClass).toBe('at-dot-idle')
		expect(model.phaseLabel).toBe('Ready')
		expect(model.clockText).toBe('')
	})

	test('stale: stale dot and humanized last-seen text', () => {
		const model = peerCardModel(person({ stale: true, phase: 'focus', running: true, lastSeenAgeMs: 180_000 }))
		expect(model.dotClass).toBe('at-dot-stale')
		expect(model.lastSeenText).toBe('last seen 3m ago')
	})

	test('stale under a minute floors to 1m', () => {
		const model = peerCardModel(person({ stale: true, lastSeenAgeMs: 30_000 }))
		expect(model.lastSeenText).toBe('last seen 1m ago')
	})

	test('multi-device hint appears only above one active device', () => {
		expect(peerCardModel(person({ activeDeviceCount: 2 })).deviceHint).toBe('2 devices')
		expect(peerCardModel(person({ activeDeviceCount: 1 })).deviceHint).toBeNull()
	})

	test('title and task pass through; absent → null', () => {
		const withText = peerCardModel(person({ title: 'Write design doc', task: 'Fix parse layer' }))
		expect(withText.title).toBe('Write design doc')
		expect(withText.task).toBe('Fix parse layer')
		const without = peerCardModel(person())
		expect(without.title).toBeNull()
		expect(without.task).toBeNull()
	})
})
