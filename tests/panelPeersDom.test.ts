/**
 * Peers DOM regression suite (final review M1) — the R-f reorder fix had only
 * review reasoning behind it: a pure stale/running-driven order change must
 * MOVE the existing card nodes (reorderCards' insertBefore anchor walk) and
 * PATCH the time-derived fields (applyCard's per-field diff), never rebuild.
 * These tests drive the REAL createPeersComponent against the shared rich DOM
 * stub (identity + class + attribute tracking, insertBefore moves) and
 * hard-assert node identity across dispatches, plus which fields were written.
 *
 * Membership/name/phase/title/task changes still take the rebuild path;
 * presence null hides the section with zero UI trace. peers.ts itself is
 * untouched — this file only adds the missing automated coverage.
 */
import { describe, expect, test } from 'vitest'
import { createPeersComponent } from '../src/ui/panel/peers'
import type { PanelComponent } from '../src/ui/panel/types'
import type { PersonView, PresencePanelState } from '../src/presence/peerStore'
import { DEFAULT_SETTINGS } from '../src/settings'
import { countTextWrites, findAll, findOne, makePanelEl, makePanelState } from './panelDomStub'

function person(over: Partial<PersonView> = {}): PersonView {
	return {
		personId: 'p-a',
		name: 'Alice',
		phase: 'focus',
		running: true,
		remainingMs: 25 * 60_000,
		cycleIndex: 0,
		today: { count: 2, minutes: 50 },
		activeDeviceCount: 1,
		stale: false,
		lastSeenAgeMs: 0,
		...over,
	}
}

function presence(persons: PersonView[], connection: PresencePanelState['connection'] = 'ok'): PresencePanelState {
	return { connection, persons }
}

function mountPeers(): { comp: PanelComponent; section: any } {
	const host = makePanelEl()
	const comp = createPeersComponent()
	// the peers component reads nothing from ctx — mount only needs the host
	comp.mount(host, undefined as any)
	return { comp, section: findOne(host, 'at-peers') }
}

/** wrap insertBefore with a move counter — unchanged order must cost zero moves */
function countMoves(section: any): () => number {
	let moves = 0
	const orig = section.insertBefore.bind(section)
	section.insertBefore = (node: any, ref: any) => { moves++; return orig(node, ref) }
	return () => moves
}

const second = (comp: PanelComponent, p: PresencePanelState | null): void => {
	comp.onSecond!(makePanelState({ presence: p }))
}

describe('stale/running-driven reorder moves nodes and patches fields (R-f)', () => {
	test('stale flip reorders: same card nodes, countdown/stale class/lastSeen/dot patched, unchanged fields untouched', () => {
		const { comp, section } = mountPeers()
		const a = person({ personId: 'p-a', name: 'Alice', remainingMs: 25 * 60_000 })
		const b = person({ personId: 'p-b', name: 'Bob', remainingMs: 10 * 60_000 })
		second(comp, presence([a, b]))
		const head = section.children[0]
		const cardA = section.children[1]
		const cardB = section.children[2]
		expect(cardA.cls).toBe('at-peer-card')
		expect(cardB.cls).toBe('at-peer-card')
		const clockA = findOne(cardA, 'at-peer-clock')
		const clockB = findOne(cardB, 'at-peer-clock')
		const dotA = findOne(cardA, 'at-peer-dot')
		const phaseA = findOne(cardA, 'at-peer-phase')
		const todayB = findOne(cardB, 'at-peer-today')
		expect(clockA.text).toBe('25:00')
		expect(dotA.classes.has('at-dot-focus')).toBe(true)

		// instrument AFTER the build: only the diff's writes are counted
		const moves = countMoves(section)
		const clockAWrites = countTextWrites(clockA)
		const phaseAWrites = countTextWrites(phaseA)
		const todayBWrites = countTextWrites(todayB)

		// A went stale during a relay backoff → drops below B; both countdowns advanced
		const a2 = { ...a, stale: true, lastSeenAgeMs: 3 * 60_000, remainingMs: 24 * 60_000 }
		const b2 = { ...b, remainingMs: 9 * 60_000 }
		second(comp, presence([b2, a2]))

		// MOVE, not rebuild: identical node references in the fresh order
		expect(section.children[0]).toBe(head)
		expect(section.children[1]).toBe(cardB)
		expect(section.children[2]).toBe(cardA)
		expect(cardA.parent).toBe(section)
		expect(cardB.parent).toBe(section)
		expect(moves()).toBe(1) // only cardB needed a move; cardA landed by the walk

		// time-derived fields patched on the surviving nodes
		expect(clockA.text).toBe('24:00')
		expect(clockAWrites()).toBe(1)
		expect(clockB.text).toBe('09:00')
		expect(cardA.classes.has('at-peer-stale')).toBe(true)
		expect(dotA.classes.has('at-dot-stale')).toBe(true)
		expect(dotA.classes.has('at-dot-focus')).toBe(false)
		expect(findOne(cardA, 'at-peer-lastseen').text).toBe('last seen 3m ago')

		// unchanged fields cost zero text writes (phase word, today summary)
		expect(phaseAWrites()).toBe(0)
		expect(todayBWrites()).toBe(0)

		// a same-order, same-model re-dispatch is fully inert: no moves, no writes
		second(comp, presence([b2, a2]))
		expect(moves()).toBe(1)
		expect(clockAWrites()).toBe(1)
		expect(section.children[1]).toBe(cardB)
		expect(section.children[2]).toBe(cardA)
	})

	test('running flip reorders: same nodes, (paused) suffix and dot patched in place', () => {
		const { comp, section } = mountPeers()
		const a = person({ personId: 'p-a', name: 'Alice' })
		const b = person({ personId: 'p-b', name: 'Bob', remainingMs: 10 * 60_000 })
		second(comp, presence([a, b]))
		const cardA = section.children[1]
		const cardB = section.children[2]
		const phaseA = findOne(cardA, 'at-peer-phase')
		const dotA = findOne(cardA, 'at-peer-dot')
		expect(phaseA.text).toBe('Focus')

		// A paused (running is NOT part of the structure projection) → B ranks first
		second(comp, presence([b, { ...a, running: false }]))
		expect(section.children[1]).toBe(cardB)
		expect(section.children[2]).toBe(cardA)
		expect(phaseA.text).toBe('Focus (paused)')
		expect(dotA.classes.has('at-dot-focus')).toBe(false)
		expect(dotA.classes.has('at-dot-idle')).toBe(true)
		// phase stays focus → the clock span survives, still showing the countdown
		expect(findOne(cardA, 'at-peer-clock').text).toBe('25:00')
	})
})

describe('structure changes still rebuild; presence null hides', () => {
	test('a membership change rebuilds every card (fresh nodes, old ones detached)', () => {
		const { comp, section } = mountPeers()
		const a = person({ personId: 'p-a', name: 'Alice' })
		const b = person({ personId: 'p-b', name: 'Bob' })
		second(comp, presence([a, b]))
		const cardA = section.children[1]
		const cardB = section.children[2]

		const c = person({ personId: 'p-c', name: 'Carol' })
		second(comp, presence([a, b, c]))
		expect(section.children.length).toBe(4) // head + 3 cards
		expect(section.children[1]).not.toBe(cardA)
		expect(section.children[2]).not.toBe(cardB)
		expect(cardA.parent).toBeNull()
		expect(cardB.parent).toBeNull()

		// a name change is structural too → rebuild again
		const renamed = section.children[2]
		second(comp, presence([a, { ...b, name: 'Bobby' }, c]))
		expect(section.children[2]).not.toBe(renamed)
		expect(findOne(section.children[2], 'at-peer-name').text).toBe('Bobby')

		// removal shrinks the row through the same rebuild path
		second(comp, presence([a]))
		expect(section.children.length).toBe(2)
	})

	test('presence null empties and hides the section; its return rebuilds fresh', () => {
		const { comp, section } = mountPeers()
		expect(section.classes.has('at-hidden')).toBe(true)
		expect(section.children.length).toBe(0)

		const a = person()
		second(comp, presence([a]))
		expect(section.classes.has('at-hidden')).toBe(false)
		const cardA = section.children[1]

		second(comp, null)
		expect(section.classes.has('at-hidden')).toBe(true)
		expect(section.children.length).toBe(0)
		expect(cardA.parent).toBeNull()

		// the build baseline was dropped → returning presence rebuilds, not patches
		second(comp, presence([a]))
		expect(section.classes.has('at-hidden')).toBe(false)
		expect(section.children.length).toBe(2)
		expect(section.children[1]).not.toBe(cardA)
	})

	test('connection state patches the head dot in place, cards untouched', () => {
		const { comp, section } = mountPeers()
		const a = person()
		second(comp, presence([a], 'ok'))
		const conn = findOne(section, 'at-conn-dot')
		const cardA = section.children[1]
		expect(conn.classes.has('at-conn-ok')).toBe(true)
		expect(conn.attrs['title']).toBe('Relay reachable')

		second(comp, presence([a], 'retrying'))
		expect(findOne(section, 'at-conn-dot')).toBe(conn)
		expect(conn.classes.has('at-conn-ok')).toBe(false)
		expect(conn.classes.has('at-conn-retrying')).toBe(true)
		expect(conn.attrs['title']).toBe('Retrying…')
		expect(section.children[1]).toBe(cardA)
	})
})

describe('focus-together entry button (sync-focus design 2026-12-18 §6.3)', () => {
	function mountWithCtx() {
		const host = makePanelEl()
		const calls: string[] = []
		const comp = createPeersComponent()
		comp.mount(host, { openInviteModal: () => calls.push('modal') } as any)
		return { comp, host, calls }
	}
	const settingsWith = (over: Record<string, boolean>) => ({ ...DEFAULT_SETTINGS, ...over })
	const dispatch = (comp: PanelComponent, settings: any) =>
		comp.onStructure!(makePanelState({ presence: presence([person()]), settings }))

	test('button lives in the peers head when the section is visible', () => {
		const { comp, host } = mountWithCtx()
		dispatch(comp, settingsWith({ enablePresence: true, broadcastMyPresence: true, watchPeers: true }))
		const btns = findAll(host, 'at-peers-invite')
		expect(btns).toHaveLength(1)
		expect(btns[0].text).toContain('Focus together')
	})

	test('all eight switch combinations: only all-on enables the button', () => {
		const { comp, host } = mountWithCtx()
		for (const enablePresence of [false, true]) {
			for (const broadcastMyPresence of [false, true]) {
				for (const watchPeers of [false, true]) {
					dispatch(comp, settingsWith({ enablePresence, broadcastMyPresence, watchPeers }))
					const btn = findAll(host, 'at-peers-invite')[0]
					expect(btn.disabled).toBe(!(enablePresence && broadcastMyPresence && watchPeers))
				}
			}
		}
	})

	test('enabled click opens the invite modal exactly once', () => {
		const { comp, host, calls } = mountWithCtx()
		dispatch(comp, settingsWith({ enablePresence: true, broadcastMyPresence: true, watchPeers: true }))
		findAll(host, 'at-peers-invite')[0].listeners.click[0]()
		expect(calls).toEqual(['modal'])
	})

	test('settings flip gates the button WITHOUT rebuilding the cards', () => {
		const { comp, host } = mountWithCtx()
		const on = settingsWith({ enablePresence: true, broadcastMyPresence: true, watchPeers: true })
		dispatch(comp, on)
		const card = findOne(host, 'at-peer-card')
		dispatch(comp, settingsWith({ enablePresence: true, broadcastMyPresence: true, watchPeers: false }))
		expect(findAll(host, 'at-peers-invite')[0].disabled).toBe(true)
		expect(findOne(host, 'at-peer-card')).toBe(card)
	})

	test('presence null hides the section including the button (zero UI trace)', () => {
		const { comp, host } = mountWithCtx()
		dispatch(comp, settingsWith({ enablePresence: true, broadcastMyPresence: true, watchPeers: true }))
		comp.onStructure!(makePanelState({ presence: null }))
		expect(findAll(host, 'at-peers-invite')).toHaveLength(0)
	})
})

describe('focus-together button host gate (symmetric refusal during synced)', () => {
	function mountBtn() {
		const host = makePanelEl()
		const comp = createPeersComponent()
		comp.mount(host, { openInviteModal: () => {} } as any)
		return { comp, host }
	}
	const settingsOn = { ...DEFAULT_SETTINGS, enablePresence: true, broadcastMyPresence: true, watchPeers: true }
	function rowModel(kind: string, over: Record<string, unknown> = {}): any {
		return { kind, inviteId: 'x', inviterName: 'A', remainingMs: 1000, focusMs: 1000, joinerCount: 0, participantCount: 0, participantNames: [], canJoin: true, costWarningMs: null, costWarningKind: null, releaseReason: null, joinedOnOtherDevice: false, ...over }
	}
	const dispatch = (comp: PanelComponent, syncInvite: any) =>
		comp.onStructure!(makePanelState({ presence: presence([person()]), settings: settingsOn, syncInvite }))
	const btn = (host: any) => findAll(host, 'at-peers-invite')[0]

	test('synced session → button disabled with explanatory tooltip', () => {
		const { comp, host } = mountBtn()
		dispatch(comp, rowModel('synced'))
		expect(btn(host).disabled).toBe(true)
		expect(btn(host).attrs.title).toContain('session')
	})
	test('joined countdown (local) → disabled', () => {
		const { comp, host } = mountBtn()
		dispatch(comp, rowModel('joined'))
		expect(btn(host).disabled).toBe(true)
	})
	test('joined on ANOTHER device → this device may still host', () => {
		const { comp, host } = mountBtn()
		dispatch(comp, rowModel('joined', { joinedOnOtherDevice: true }))
		expect(btn(host).disabled).toBe(false)
	})
	test('offer / host / null → enabled', () => {
		const { comp, host } = mountBtn()
		dispatch(comp, rowModel('offer'))
		expect(btn(host).disabled).toBe(false)
		dispatch(comp, rowModel('host'))
		expect(btn(host).disabled).toBe(false)
		dispatch(comp, null)
		expect(btn(host).disabled).toBe(false)
	})
	test('gate flips without rebuilding cards when the session ends', () => {
		const { comp, host } = mountBtn()
		dispatch(comp, rowModel('synced'))
		const card = findOne(host, 'at-peer-card')
		dispatch(comp, null)
		expect(btn(host).disabled).toBe(false)
		expect(findOne(host, 'at-peer-card')).toBe(card)
	})
})
