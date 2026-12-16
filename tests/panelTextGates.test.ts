/**
 * Phase/stats text gates (final review M3) — the structure cadence can fire
 * several times per second (engine events + presence arrivals); the phase
 * label and today summary must skip the setText when the rendered string is
 * unchanged, matching the buttons/apples gating style. A fresh mount resets
 * the cache so a skeleton rebuild always writes the new node.
 */
import { describe, expect, test } from 'vitest'
import { createPhaseComponent, createStatsComponent } from '../src/ui/panel/structure'
import { countTextWrites, findOne, makePanelEl, makePanelState } from './panelDomStub'

describe('phase label text gate', () => {
	test('equal label skips the write; a changed label writes once', () => {
		const host = makePanelEl()
		const comp = createPhaseComponent()
		comp.mount(host, undefined as any)
		const el = findOne(host, 'at-phase')
		comp.onStructure!(makePanelState({ phase: 'idle' }))
		expect(el.text).toBe('Ready')

		const writes = countTextWrites(el)
		comp.onStructure!(makePanelState({ phase: 'idle' }))
		comp.onStructure!(makePanelState({ phase: 'idle' }))
		expect(writes()).toBe(0)

		comp.onStructure!(makePanelState({ phase: 'focus' }))
		expect(writes()).toBe(1)
		expect(el.text).toBe('Focus')
		comp.onStructure!(makePanelState({ phase: 'focus' }))
		expect(writes()).toBe(1)
	})

	test('a fresh mount resets the cache — the new node gets the label', () => {
		const host = makePanelEl()
		const comp = createPhaseComponent()
		comp.mount(host, undefined as any)
		comp.onStructure!(makePanelState({ phase: 'focus' }))
		comp.mount(host, undefined as any) // skeleton rebuild, same phase
		const el = findOne(host, 'at-phase')
		comp.onStructure!(makePanelState({ phase: 'focus' }))
		expect(el.text).toBe('Focus')
	})

	test('dispose makes onStructure inert', () => {
		const host = makePanelEl()
		const comp = createPhaseComponent()
		comp.mount(host, undefined as any)
		comp.onStructure!(makePanelState({ phase: 'focus' }))
		comp.dispose()
		expect(host.children.length).toBe(0)
		expect(() => comp.onStructure!(makePanelState({ phase: 'idle' }))).not.toThrow()
	})
})

describe('today summary text gate', () => {
	test('equal summary skips the write; changed counters write once', () => {
		const host = makePanelEl()
		const comp = createStatsComponent()
		comp.mount(host, undefined as any)
		const el = findOne(host, 'at-today')
		comp.onStructure!(makePanelState({ today: { count: 2, minutes: 50 } }))
		expect(el.text).toBe('2 done · 50 min today')

		const writes = countTextWrites(el)
		comp.onStructure!(makePanelState({ today: { count: 2, minutes: 50 } }))
		expect(writes()).toBe(0)

		comp.onStructure!(makePanelState({ today: { count: 3, minutes: 50 } }))
		expect(writes()).toBe(1)
		expect(el.text).toBe('3 done · 50 min today')
		// minutes-only change is still a change
		comp.onStructure!(makePanelState({ today: { count: 3, minutes: 75 } }))
		expect(writes()).toBe(2)
		expect(el.text).toBe('3 done · 75 min today')
	})

	test('a fresh mount resets the cache — the new node gets the summary', () => {
		const host = makePanelEl()
		const comp = createStatsComponent()
		comp.mount(host, undefined as any)
		comp.onStructure!(makePanelState({ today: { count: 2, minutes: 50 } }))
		comp.mount(host, undefined as any)
		const el = findOne(host, 'at-today')
		comp.onStructure!(makePanelState({ today: { count: 2, minutes: 50 } }))
		expect(el.text).toBe('2 done · 50 min today')
	})
})
