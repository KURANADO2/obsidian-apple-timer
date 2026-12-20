/**
 * C④ (P4 polish): clickable fruit must be keyboard reachable — tabindex/role/
 * aria-label on the outer g, Enter/Space trigger onPick (Space preventDefault
 * so the note does not scroll). Non-interactive fruit (panel twig, future
 * week days: onPick=null) gets none of it. Shared appleGroup builder → the
 * week orchard's clickable fruit gains the same access (approved in spec).
 */
import { describe, expect, test, vi } from 'vitest'
import { appleGroup } from '../src/ui/orchardShared'
import { renderOrchardDom } from '../src/ui/orchardBlock'
import { buildOrchardModel } from '../src/records/orchard'
import type { IndexedRecord } from '../src/records/index'
import type { SessionRecord } from '../src/types'
import { makePanelEl } from './panelDomStub'

function rec(over: Partial<SessionRecord> = {}): IndexedRecord {
	return {
		kind: 'focus', title: '', startMs: new Date(2026, 11, 1, 10, 0).getTime(),
		endMs: new Date(2026, 11, 1, 10, 25).getTime(), durationMinutes: 25,
		status: 'done', interruptions: 0, taskPath: null, taskBlockId: null, author: '',
		sourcePath: 'Apple/2026-12.md', ...over,
	}
}

/** fruit outer g = a g whose first child is the <title> tooltip */
function fruitGroups(root: any): any[] {
	const out: any[] = []
	const walk = (el: any): void => {
		if (el.tag === 'g' && el.children[0]?.tag === 'title') out.push(el)
		for (const ch of el.children ?? []) walk(ch)
	}
	walk(root)
	return out
}

function renderOne(): { root: any; onPick: ReturnType<typeof vi.fn> } {
	const records = [
		rec(),
		rec({ status: 'abandoned', startMs: new Date(2026, 11, 1, 11, 0).getTime(), endMs: new Date(2026, 11, 1, 11, 25).getTime() }),
	]
	const model = buildOrchardModel({ view: 'orchard', rangeDays: 90, year: 2026, warnings: [] }, records, { author: '' })
	const root = makePanelEl('div')
	const onPick = vi.fn()
	renderOrchardDom(root, model, null, onPick)
	return { root, onPick }
}

describe('orchard fruit keyboard access (C④)', () => {
	test('clickable fruit is keyboard reachable', () => {
		const { root } = renderOne()
		const fruits = fruitGroups(root)
		expect(fruits).toHaveLength(2) // 1 apple + 1 fallen
		for (const g of fruits) {
			expect(g.attrs.tabindex).toBe('0')
			expect(g.attrs.role).toBe('button')
			expect(g.attrs['aria-label']).toBe(g.children[0].textContent)
			expect(g.attrs.class ?? '').toContain('at-orchard-fruit')
		}
	})

	test('Enter and Space trigger onPick and preventDefault; other keys do not', () => {
		const { root, onPick } = renderOne()
		const g = fruitGroups(root)[0]
		const handler = g.listeners.keydown?.[0]
		expect(handler).toBeDefined()
		const pd = vi.fn()
		handler({ key: 'Enter', preventDefault: pd })
		handler({ key: ' ', preventDefault: pd })
		expect(onPick).toHaveBeenCalledTimes(2)
		expect(pd).toHaveBeenCalledTimes(2)
		handler({ key: 'a', preventDefault: pd })
		expect(onPick).toHaveBeenCalledTimes(2)
	})

	test('non-interactive fruit gets no keyboard attrs', () => {
		const parent = makePanelEl('svg')
		const g = appleGroup(parent, 10, 20, 1, 0, 0, 'tooltip', null, null) as any
		expect(g.attrs.tabindex).toBeUndefined()
		expect(g.attrs.role).toBeUndefined()
		expect(g.attrs['aria-label']).toBeUndefined()
		expect(g.listeners.keydown).toBeUndefined()
		expect(g.listeners.click).toBeUndefined()
	})
})