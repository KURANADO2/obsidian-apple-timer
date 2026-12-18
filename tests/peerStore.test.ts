import { describe, expect, test } from 'vitest'
import { mergeByPerson, upsertSlots, visibleDiscovered, type SlotEntry } from '../src/presence/peerStore'
import type { RoomMember, RoomState } from '../src/presence/protocol'

const T = 1_700_000_000_000 // local "now" and relay "now" coincide unless stated

function slot(overrides: Partial<SlotEntry> = {}): SlotEntry {
	return {
		slotId: 'p1.d1',
		personId: 'p1',
		device: 'desktop',
		name: 'Alice',
		phase: 'idle',
		running: false,
		remainingMs: 0,
		cycleIndex: 0,
		today: { count: 0, minutes: 0 },
		seenAt: T,
		relayNow: T,
		localArrivalMs: T,
		...overrides,
	}
}

function member(id: string, personId: string, overrides: Partial<RoomMember> = {}): RoomMember {
	return {
		id,
		personId,
		device: 'desktop',
		seenAt: T,
		presence: {
			name: personId,
			phase: 'idle',
			running: false,
			remainingMs: 0,
			cycleIndex: 0,
			today: { count: 0, minutes: 0 },
		},
		...overrides,
	}
}

function room(members: RoomMember[], relayNow = T): RoomState {
	return { v: 1, relayNow, members }
}

describe('upsertSlots settled records', () => {
	test('carries private.recs onto the slot', () => {
		const recs = [{ startMs: 1, endMs: 2, durMin: 25, status: 'done' as const, kind: 'focus' as const }]
		const slots = upsertSlots([], room([member('p1.d1', 'p1', { private: { recs } })]), T)
		expect(slots[0].recs).toEqual(recs)
	})

	test('slot without recs leaves the field undefined', () => {
		const slots = upsertSlots([], room([member('p1.d1', 'p1')]), T)
		expect(slots[0].recs).toBeUndefined()
	})
})

describe('upsertSlots', () => {
	test('full replace from room members, stamped with arrival + relay clocks', () => {
		const prev = [slot({ slotId: 'gone.d1', personId: 'gone' })]
		const result = upsertSlots(prev, room([
			member('p1.d1', 'p1', {
				device: 'ios',
				seenAt: T - 1000,
				presence: {
					name: 'Alice', phase: 'focus', running: true, remainingMs: 60_000,
					cycleIndex: 2, today: { count: 3, minutes: 75 },
				},
				private: { title: 'My title', task: 'My task' },
			}),
			member('p2.d2', 'p2'),
		], T), T + 500)

		expect(result).toHaveLength(2) // prev's slot is gone: the relay is the authority
		const first = result.find((s) => s.slotId === 'p1.d1')!
		expect(first.personId).toBe('p1')
		expect(first.device).toBe('ios')
		expect(first.name).toBe('Alice')
		expect(first.phase).toBe('focus')
		expect(first.running).toBe(true)
		expect(first.remainingMs).toBe(60_000)
		expect(first.cycleIndex).toBe(2)
		expect(first.today).toEqual({ count: 3, minutes: 75 })
		expect(first.title).toBe('My title')
		expect(first.task).toBe('My task')
		expect(first.seenAt).toBe(T - 1000)
		expect(first.relayNow).toBe(T)
		expect(first.localArrivalMs).toBe(T + 500)
	})
	test('defensive: members not an array → prev returned as-is', () => {
		const prev = [slot()]
		const broken = { v: 1, relayNow: T, members: 'nope' } as unknown as RoomState
		expect(upsertSlots(prev, broken, T)).toBe(prev)
	})
})

describe('mergeByPerson', () => {
	const opts = { myPersonId: 'me', pollIntervalMs: 3000 } // stale threshold = 15000

	test('two devices of one person merge into one card, running device preferred', () => {
		const persons = mergeByPerson([
			slot({ slotId: 'p1.desktop', device: 'desktop', name: 'Alice', phase: 'idle', seenAt: T }),
			slot({
				slotId: 'p1.phone', personId: 'p1', device: 'ios', name: 'Alice',
				phase: 'focus', running: true, remainingMs: 60_000,
				seenAt: T - 2000, localArrivalMs: T - 5000, // arrived 5s ago
			}),
		], T, opts)

		expect(persons).toHaveLength(1)
		const p = persons[0]
		expect(p.phase).toBe('focus')
		expect(p.running).toBe(true)
		expect(p.activeDeviceCount).toBe(2)
		expect(p.remainingMs).toBe(53_000) // 60s − 2s relay-leg age − 5s local elapsed
		expect(p.stale).toBe(false)
	})

	test('same priority → newest seenAt wins', () => {
		const persons = mergeByPerson([
			slot({ slotId: 'p1.dA', name: 'Old', phase: 'focus', running: true, seenAt: T - 2000 }),
			slot({ slotId: 'p1.dB', personId: 'p1', name: 'New', phase: 'focus', running: true, seenAt: T - 1000 }),
		], T, opts)
		expect(persons[0].name).toBe('New')
	})

	test('running break outranks a NEWER paused focus', () => {
		const persons = mergeByPerson([
			slot({ slotId: 'p1.dA', name: 'Paused', phase: 'focus', running: false, remainingMs: 30_000, seenAt: T }),
			slot({
				slotId: 'p1.dB', personId: 'p1', name: 'Breaking', device: 'ios',
				phase: 'shortBreak', running: true, remainingMs: 20_000, seenAt: T - 5000,
			}),
		], T, opts)
		expect(persons[0].name).toBe('Breaking')
		expect(persons[0].phase).toBe('shortBreak')
	})

	test('all slots stale → person stale, data from the most recent slot', () => {
		const persons = mergeByPerson([
			slot({ slotId: 'p1.dA', name: 'Recent', phase: 'focus', running: true, seenAt: T - 20_000 }),
			slot({ slotId: 'p1.dB', personId: 'p1', name: 'Older', seenAt: T - 30_000 }),
		], T, opts)
		expect(persons[0].stale).toBe(true)
		expect(persons[0].lastSeenAgeMs).toBe(20_000)
		expect(persons[0].name).toBe('Recent')
		expect(persons[0].phase).toBe('focus')
	})

	test('one stale + one active → person active, only the active device counted', () => {
		const persons = mergeByPerson([
			slot({ slotId: 'p1.dA', name: 'Ghost', seenAt: T - 20_000 }),
			slot({ slotId: 'p1.dB', personId: 'p1', name: 'Live', phase: 'focus', running: true, seenAt: T - 1000 }),
		], T, opts)
		expect(persons[0].stale).toBe(false)
		expect(persons[0].activeDeviceCount).toBe(1)
		expect(persons[0].name).toBe('Live')
	})

	test('my own personId is excluded', () => {
		const persons = mergeByPerson([
			slot({ slotId: 'me.d1', personId: 'me', name: 'Myself' }),
			slot({ slotId: 'p2.d2', personId: 'p2', name: 'Other' }),
		], T, opts)
		expect(persons).toHaveLength(1)
		expect(persons[0].personId).toBe('p2')
	})

	test('ranking: focus-running > break-running > idle (by name) > stale', () => {
		const persons = mergeByPerson([
			slot({ slotId: 's.d1', personId: 's', name: 'Zed', seenAt: T - 60_000 }), // stale
			slot({ slotId: 'b.d1', personId: 'b', name: 'Bea', phase: 'idle' }),
			slot({ slotId: 'f.d1', personId: 'f', name: 'Fay', phase: 'focus', running: true }),
			slot({ slotId: 'r.d1', personId: 'r', name: 'Rex', phase: 'longBreak', running: true }),
			slot({ slotId: 'a.d1', personId: 'a', name: 'Ann', phase: 'idle' }),
		], T, opts)
		expect(persons.map((p) => p.personId)).toEqual(['f', 'r', 'a', 'b', 's'])
	})

	test('title falls back to another ACTIVE slot; stale slots never contribute', () => {
		const persons = mergeByPerson([
			// selected slot: newest, focus-running, no title
			slot({ slotId: 'p1.dA', phase: 'focus', running: true, seenAt: T }),
			// older active slot carries the title
			slot({ slotId: 'p1.dB', personId: 'p1', phase: 'idle', title: 'From older', seenAt: T - 5000 }),
			// stale slot carries a different title that must NOT leak through
			slot({ slotId: 'p1.dC', personId: 'p1', phase: 'idle', title: 'From stale', seenAt: T - 60_000 }),
		], T, opts)
		expect(persons[0].title).toBe('From older')
	})

	test('stale boundary: age == threshold is active, threshold+1 is stale', () => {
		const persons = mergeByPerson([
			slot({ slotId: 'edge.d1', personId: 'edge', name: 'Edge', seenAt: T - 15_000 }),
			slot({ slotId: 'over.d1', personId: 'over', name: 'Over', seenAt: T - 15_001 }),
		], T, opts)
		expect(persons.find((p) => p.personId === 'edge')!.stale).toBe(false)
		expect(persons.find((p) => p.personId === 'over')!.stale).toBe(true)
	})

	test('paused slot: frozen remainingMs is passed through without interpolation', () => {
		const persons = mergeByPerson([
			slot({
				slotId: 'p1.dA', phase: 'focus', running: false, remainingMs: 42_000,
				seenAt: T - 1000, localArrivalMs: T - 60_000, // arrived a minute ago
			}),
		], T, opts)
		expect(persons[0].remainingMs).toBe(42_000)
	})

	test('local elapsed time adds to the age (relay delta + local delta)', () => {
		// relay said seenAt was 10s old when the response was made; that response
		// arrived 10s ago locally → total age 20s > 15s threshold → stale
		const persons = mergeByPerson([
			slot({ slotId: 'p1.dA', seenAt: T - 10_000, relayNow: T, localArrivalMs: T - 10_000 }),
		], T, opts)
		expect(persons[0].stale).toBe(true)
		expect(persons[0].lastSeenAgeMs).toBe(20_000)
	})
})

describe('countdown accuracy: data age at arrival (user report 2026-12-13)', () => {
	const opts = { myPersonId: 'me', pollIntervalMs: 3000 }

	test('running: subtracts the relay-leg age the data already had at arrival', () => {
		// sender POSTed 2s before the relay generated the response (relayNow −
		// seenAt = 2000); the response arrived 3s ago locally → total age 5s.
		// Subtracting only the local 3s left the display 2s too high.
		const persons = mergeByPerson([
			slot({
				phase: 'focus', running: true, remainingMs: 60_000,
				seenAt: T - 5000, relayNow: T - 3000, localArrivalMs: T - 3000,
			}),
		], T, opts)
		expect(persons[0].remainingMs).toBe(55_000)
	})

	test('regression: a poll carrying an older POST never jumps the countdown UP', () => {
		// the reported symptom: 12:03 → 12:02 → suddenly 12:05. Both sides poll
		// every ~3s; when the receiver's GET drifts past the sender's POST
		// cadence, one response carries the SAME POST as the previous one —
		// 3s older. The display must keep counting down, not jump back up.
		const endsAt = T + 723_000 // sender's true end: 12:03 remaining at T
		const m = member('fam.d1', 'fam', {
			seenAt: T - 200, // sender POSTed at T−200 (one clock for both legs here)
			presence: {
				name: 'Fam', phase: 'focus', running: true,
				remainingMs: endsAt - (T - 200), // value at send time
				cycleIndex: 0, today: { count: 0, minutes: 0 },
			},
		})
		// poll 1: fresh POST, arrives at T
		let slots = upsertSlots([], room([m], T - 100), T)
		const atT = mergeByPerson(slots, T, opts)[0].remainingMs
		// heartbeat 2s later: smooth countdown from poll 1's anchor
		const atT2 = mergeByPerson(slots, T + 2000, opts)[0].remainingMs
		expect(atT2).toBeLessThan(atT)
		// poll 2: sender's next POST was delayed, so the response still carries
		// the T−200 POST — now 3.2s old at arrival
		slots = upsertSlots(slots, room([m], T + 3000), T + 3100)
		const atT31 = mergeByPerson(slots, T + 3100, opts)[0].remainingMs
		expect(atT31).toBeLessThanOrEqual(atT2) // never jumps up
		// and lands within one network latency of the true remaining
		const trueRemaining = endsAt - (T + 3100)
		expect(atT31).toBeGreaterThanOrEqual(trueRemaining)
		expect(atT31 - trueRemaining).toBeLessThanOrEqual(100)
	})
})

// 2026-12-16 ghost-peer report: a data.json reset regenerates presenceId, the
// relay keeps the old identity's slot for up to 24h, and the settings roster
// (fed by the never-pruned presenceDiscovered map) showed undeletable duplicate
// rows. Rule: a discovered peer is visible iff fresh OR holding pairing state.
describe('visibleDiscovered', () => {
	const poll = { pollIntervalMs: 3000, statefulPersonIds: new Set<string>() }
	const discovered = [
		{ personId: 'ghost', name: 'regtime' },
		{ personId: 'live', name: 'regtime' },
	]
	const ghostStale = slot({ slotId: 'ghost.d1', personId: 'ghost', seenAt: T - 20 * 3600_000 })
	const liveFresh = slot({ slotId: 'live.d1', personId: 'live', seenAt: T - 1000 })

	test('hides a discovered peer whose only slot is stale and holds no state', () => {
		expect(visibleDiscovered(discovered, [ghostStale, liveFresh], T, poll)).toEqual([
			{ personId: 'live', name: 'regtime' },
		])
	})

	test('keeps a discovered peer with a fresh slot', () => {
		const ghostFresh = slot({ slotId: 'ghost.d1', personId: 'ghost', seenAt: T - 1000 })
		expect(visibleDiscovered(discovered, [ghostFresh, liveFresh], T, poll)).toEqual(discovered)
	})

	test('keeps a stale discovered peer that holds pairing state (reset button must survive)', () => {
		const opts = { ...poll, statefulPersonIds: new Set(['ghost']) }
		expect(visibleDiscovered(discovered, [ghostStale, liveFresh], T, opts)).toEqual(discovered)
	})

	test('one fresh slot among stale ones keeps the person visible', () => {
		const ghostNew = slot({ slotId: 'ghost.new', personId: 'ghost', seenAt: T - 1000 })
		expect(visibleDiscovered(discovered, [ghostStale, ghostNew, liveFresh], T, poll)).toEqual(discovered)
	})

	test('hides stateless discovered peers with no slots at all (relay evicted them)', () => {
		expect(visibleDiscovered(discovered, [], T, poll)).toEqual([])
	})

	test('age exactly at the stale threshold still counts as fresh', () => {
		// threshold = max(15s, 5 × 3s) = 15s — same boundary as mergeByPerson
		const atBoundary = slot({ slotId: 'ghost.d1', personId: 'ghost', seenAt: T - 15_000 })
		expect(visibleDiscovered(discovered, [atBoundary, liveFresh], T, poll)).toEqual(discovered)
	})
})

describe('sync-focus fields passthrough (design 2026-12-18 §8.5)', () => {
	const invite = { id: 'p1-123', startAtMs: T + 300_000, focusMs: 1_500_000 }
	const presenceWithSync = {
		name: 'Alice',
		phase: 'idle' as const,
		running: false,
		remainingMs: 0,
		cycleIndex: 0,
		today: { count: 0, minutes: 0 },
		invite,
		joined: 'p2-9',
		synced: 'p3-9',
	}

	test('upsertSlots carries invite/joined/synced from presence', () => {
		const slots = upsertSlots([], room([member('p1.d1', 'p1', { presence: presenceWithSync })]), T)
		expect(slots[0].invite).toEqual(invite)
		expect(slots[0].joined).toBe('p2-9')
		expect(slots[0].synced).toBe('p3-9')
	})

	test('old-shape response leaves the three fields undefined (not null)', () => {
		const slots = upsertSlots([], room([member('p1.d1', 'p1')]), T)
		expect(slots[0].invite).toBeUndefined()
		expect(slots[0].joined).toBeUndefined()
		expect(slots[0].synced).toBeUndefined()
	})

	test('mergeByPerson carries the display slot sync fields onto PersonView', () => {
		const slots = upsertSlots([], room([member('p1.d1', 'p1', { presence: presenceWithSync })]), T)
		const persons = mergeByPerson(slots, T, { myPersonId: 'me', pollIntervalMs: 3000 })
		expect(persons).toHaveLength(1)
		expect(persons[0].invite).toEqual(invite)
		expect(persons[0].joined).toBe('p2-9')
		expect(persons[0].synced).toBe('p3-9')
	})

	test('mergeByPerson without sync fields leaves them undefined', () => {
		const slots = upsertSlots([], room([member('p1.d1', 'p1')]), T)
		const persons = mergeByPerson(slots, T, { myPersonId: 'me', pollIntervalMs: 3000 })
		expect(persons[0].invite).toBeUndefined()
		expect(persons[0].joined).toBeUndefined()
		expect(persons[0].synced).toBeUndefined()
	})
})
