import { describe, expect, test } from 'vitest'
import { InviteGuest, InviteHost, buildInviteRowModel } from '../src/presence/invite'
import type { InviteWire } from '../src/presence/protocol'
import type { SlotEntry } from '../src/presence/peerStore'

const T = 1_700_000_000_000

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

function invite(overrides: Partial<InviteWire> = {}): InviteWire {
	return { id: 'p1-1', startAtMs: T + 300_000, focusMs: 1_500_000, ...overrides }
}

function input(overrides: Record<string, unknown> = {}) {
	return {
		host: null as InviteHost | null,
		guest: new InviteGuest(),
		slots: [] as SlotEntry[],
		myPersonId: 'me',
		enginePhase: 'idle' as const,
		engineRemainingMs: 0,
		nowLocalMs: T,
		offset: 0,
		pollIntervalMs: 3000,
		featureEnabled: true,
		mySlotId: 'me.d1',
		syncedInviteId: null,
		...overrides,
	}
}

describe('buildInviteRowModel gating', () => {
	test('feature disabled → null even with a live invite', () => {
		const host = new InviteHost('me')
		host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		expect(buildInviteRowModel(input({ host, featureEnabled: false }))).toBeNull()
	})
	test('nothing happening → null', () => {
		expect(buildInviteRowModel(input())).toBeNull()
	})
})

describe('buildInviteRowModel host kind', () => {
	test('live host invite → host row with countdown and joiner count', () => {
		const host = new InviteHost('me')
		host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		const slots = [slot({ slotId: 'p2.d1', personId: 'p2', joined: `me-${T}` })]
		const m = buildInviteRowModel(input({ host, slots }))
		expect(m?.kind).toBe('host')
		expect(m?.remainingMs).toBe(300_000)
		expect(m?.joinerCount).toBe(1)
		expect(m?.focusMs).toBe(1_500_000)
		expect(m?.canJoin).toBe(false)
	})
	test('expired host invite → null', () => {
		const host = new InviteHost('me')
		const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		expect(buildInviteRowModel(input({ host, nowLocalMs: inv.startAtMs + 60_001 }))).toBeNull()
	})
	test('past start without a synced session → no host row (issue 1)', () => {
		const host = new InviteHost('me')
		const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		expect(buildInviteRowModel(input({ host, nowLocalMs: inv.startAtMs + 1000 }))).toBeNull()
	})
	test('host during the synced focus sees synced kind, not a 00:00 host row (issue 2)', () => {
		const host = new InviteHost('me')
		const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		const at = inv.startAtMs + 5000
		const slots = [
			slot({ slotId: 'p1.d1', personId: 'p1', synced: inv.id, seenAt: at, relayNow: at, localArrivalMs: at }),
			slot({ slotId: 'p2.d1', personId: 'p2', synced: inv.id, seenAt: at, relayNow: at, localArrivalMs: at }),
		]
		const m = buildInviteRowModel(input({ host, slots, nowLocalMs: at, syncedInviteId: inv.id }))
		expect(m?.kind).toBe('synced')
		expect(m?.participantCount).toBe(3)
		expect(m?.remainingMs).toBe(0)
	})
	test('released banner does not mask my own fresh host row', () => {
		const opts = { pollIntervalMs: 3000, offset: 0, receiveInvites: true }
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, opts)
		g.join(T, 0)
		g.onRoom([slot({ invite: invite({ cancelled: true }) })], 'me', T + 1000, opts)
		expect(g.state.releaseReason).toBe('cancelled')
		const host = new InviteHost('me')
		host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T + 2000, offset: 0 })
		const m = buildInviteRowModel(input({ host, guest: g, nowLocalMs: T + 2000 }))
		expect(m?.kind).toBe('host')
	})
})

describe('buildInviteRowModel offer kind', () => {
	function offeredGuest(): InviteGuest {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		return g
	}

	test('idle receiver → offer, canJoin, no cost warning', () => {
		const m = buildInviteRowModel(input({ guest: offeredGuest(), slots: [slot({ invite: invite() })] }))
		expect(m?.kind).toBe('offer')
		expect(m?.inviterName).toBe('Alice')
		expect(m?.canJoin).toBe(true)
		expect(m?.costWarningMs).toBeNull()
		expect(m?.remainingMs).toBe(300_000)
	})
	test('busy receiver → cost warning carries the current session remaining (Review Focus 5)', () => {
		const m = buildInviteRowModel(input({
			guest: offeredGuest(),
			enginePhase: 'focus',
			engineRemainingMs: 420_000,
		}))
		expect(m?.kind).toBe('offer')
		expect(m?.costWarningMs).toBe(420_000)
	})
	test('start instant already past → canJoin false', () => {
		const g = new InviteGuest()
		const inv = invite()
		g.onRoom([slot({ invite: inv })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		const m = buildInviteRowModel(input({ guest: g, nowLocalMs: inv.startAtMs + 1 }))
		expect(m?.kind).toBe('offer')
		expect(m?.canJoin).toBe(false)
	})
})

describe('buildInviteRowModel joined / synced kinds', () => {
	function joinedGuest(): InviteGuest {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		g.join(T, 0)
		return g
	}

	test('joined → joined row with inviter name and countdown', () => {
		const m = buildInviteRowModel(input({ guest: joinedGuest() }))
		expect(m?.kind).toBe('joined')
		expect(m?.inviterName).toBe('Alice')
		expect(m?.remainingMs).toBe(300_000)
		expect(m?.joinedOnOtherDevice).toBe(false)
	})
	test('synced → participant count deduped by person, including myself', () => {
		const g = joinedGuest()
		g.markSynced()
		const slots = [
			slot({ slotId: 'p1.d1', personId: 'p1', synced: 'p1-1' }),
			slot({ slotId: 'p2.d1', personId: 'p2', synced: 'p1-1' }),
			slot({ slotId: 'p2.d2', personId: 'p2', device: 'ios', synced: 'p1-1' }),
			slot({ slotId: 'p3.d1', personId: 'p3', synced: 'other' }),
		]
		const m = buildInviteRowModel(input({ guest: g, slots }))
		expect(m?.kind).toBe('synced')
		expect(m?.participantCount).toBe(3) // p1 + p2 + me
		expect(m?.remainingMs).toBe(0)
	})
	test('synced focusMs comes from the synced invite, not a bystander offer', () => {
		const opts = { pollIntervalMs: 3000, offset: 0, receiveInvites: true }
		const g = new InviteGuest()
		g.onRoom([slot({ slotId: 'p2.d1', personId: 'p2', name: 'Bob', invite: invite({ id: 'p2-1', focusMs: 999 }) })], 'me', T, opts)
		expect(g.state.phase).toBe('offered')
		const host = new InviteHost('p1')
		host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: 1, offset: 0 })
		const m = buildInviteRowModel(input({ host, guest: g, syncedInviteId: 'p1-1', nowLocalMs: T }))
		expect(m?.kind).toBe('synced')
		expect(m?.focusMs).toBe(1_500_000)
	})
	test('another device of mine joined → joined row, no local join/start (Review Focus 4)', () => {
		const slots = [
			slot({ invite: invite() }),
			slot({ slotId: 'me.d2', personId: 'me', device: 'ios', joined: 'p1-1' }),
		]
		const m = buildInviteRowModel(input({ slots }))
		expect(m?.kind).toBe('joined')
		expect(m?.joinedOnOtherDevice).toBe(true)
		expect(m?.canJoin).toBe(false)
		expect(m?.inviteId).toBe('p1-1')
	})
})

describe('buildInviteRowModel released kind', () => {
	test('release reason outranks a fresh offer; carries the reason', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		g.join(T, 0)
		g.onRoom([], 'me', T + 1000, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		// a new offer arrives while the released reason is still shown
		g.onRoom([slot({ slotId: 'p2.d1', personId: 'p2', name: 'Bob', invite: invite({ id: 'p2-1' }) })], 'me', T + 2000, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		const m = buildInviteRowModel(input({ guest: g, nowLocalMs: T + 2000 }))
		expect(m?.kind).toBe('released')
		expect(m?.releaseReason).toBe('inviter-left')
	})
})
describe('buildInviteRowModel other-device join while locally offered (GUI S7 fix)', () => {
	test('my other device joined → informational row outranks the local offer', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		expect(g.state.phase).toBe('offered')
		const slots = [
			slot({ invite: invite() }),
			slot({ slotId: 'me.d2', personId: 'me', device: 'ios', joined: 'p1-1' }),
		]
		const m = buildInviteRowModel(input({ guest: g, slots }))
		expect(m?.kind).toBe('joined')
		expect(m?.joinedOnOtherDevice).toBe(true)
		expect(m?.canJoin).toBe(false)
	})
})

describe('buildInviteRowModel other-device join to a DEAD invite (GUI S8 fix)', () => {
	test('other device joined an invite no longer in the room → local offer wins', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite({ id: 'p1-2' }) })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		const slots = [
			slot({ invite: invite({ id: 'p1-2' }) }),
			// residual slot of my other device, joined to an invite nobody carries anymore
			slot({ slotId: 'me.d2', personId: 'me', device: 'ios', joined: 'p1-1' }),
		]
		const m = buildInviteRowModel(input({ guest: g, slots }))
		expect(m?.kind).toBe('offer')
		expect(m?.inviteId).toBe('p1-2')
		expect(m?.canJoin).toBe(true)
	})
})

describe('final-review fixes: own-slot exclusion + break warning kind', () => {
	test('my OWN residual slot with joined never shows other-device row (I2)', () => {
		const slots = [
			slot({ invite: invite() }),
			slot({ slotId: 'me.d1', personId: 'me', joined: 'p1-1' }), // this device, pre-Leave broadcast residue
		]
		const m = buildInviteRowModel(input({ slots, mySlotId: 'me.d1' }))
		expect(m?.kind ?? null).toBeNull()
	})
	test('other-device row still works when the slot is a DIFFERENT device', () => {
		const slots = [
			slot({ invite: invite() }),
			slot({ slotId: 'me.d2', personId: 'me', device: 'ios', joined: 'p1-1' }),
		]
		const m = buildInviteRowModel(input({ slots, mySlotId: 'me.d1' }))
		expect(m?.kind).toBe('joined')
		expect(m?.joinedOnOtherDevice).toBe(true)
	})
	test('break receiver warning is kind break, not focus (I4)', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		const m = buildInviteRowModel(input({ guest: g, enginePhase: 'shortBreak', engineRemainingMs: 180_000 }))
		expect(m?.costWarningMs).toBe(180_000)
		expect(m?.costWarningKind).toBe('break')
	})
	test('focus receiver warning is kind focus', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		const m = buildInviteRowModel(input({ guest: g, enginePhase: 'focus', engineRemainingMs: 420_000 }))
		expect(m?.costWarningKind).toBe('focus')
	})
})

describe('participantNames in the synced row (UX 2: who am I focusing with)', () => {
	test('names of other synced participants, deduped by person, self excluded, sorted', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		g.join(T, 0)
		g.markSynced()
		const slots = [
			slot({ slotId: 'p2.d1', personId: 'p2', name: 'Bob', synced: 'p1-1' }),
			slot({ slotId: 'p1.d1', personId: 'p1', name: 'Alice', synced: 'p1-1' }),
			slot({ slotId: 'p2.d2', personId: 'p2', name: 'Bob', device: 'ios', synced: 'p1-1' }),
			slot({ slotId: 'me.d1', personId: 'me', name: 'Me', synced: 'p1-1' }),
			slot({ slotId: 'p3.d1', personId: 'p3', name: 'Carol', synced: 'other-id' }),
		]
		const m = buildInviteRowModel(input({ guest: g, slots }))
		expect(m?.kind).toBe('synced')
		expect(m?.participantNames).toEqual(['Alice', 'Bob'])
	})
	test('stale synced slots contribute no names', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, { pollIntervalMs: 3000, offset: 0, receiveInvites: true })
		g.join(T, 0)
		g.markSynced()
		const stale = slot({ slotId: 'p2.d1', personId: 'p2', name: 'Bob', synced: 'p1-1', seenAt: T - 20_000 })
		const m = buildInviteRowModel(input({ guest: g, slots: [stale] }))
		expect(m?.participantNames).toEqual([])
	})
})
