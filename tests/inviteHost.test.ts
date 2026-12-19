import { describe, expect, test } from 'vitest'
import { CANCEL_CARRY_MS, INVITE_GRACE_MS, InviteHost } from '../src/presence/invite'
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

describe('InviteHost.create', () => {
	test('startAtMs is on the RELAY clock: local now minus offset plus lead', () => {
		const host = new InviteHost('me1')
		// offset=3000 (local ahead): relay now = 100000 − 3000 = 97000; + 300000 lead
		const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: 100_000, offset: 3_000 })
		expect(inv).toEqual({ id: 'me1-100000', startAtMs: 397_000, focusMs: 1_500_000 })
	})
	test('null offset falls back to the local clock', () => {
		const host = new InviteHost('me1')
		const inv = host.create({ leadMs: 60_000, focusMs: 1_500_000, nowLocalMs: 100_000, offset: null })
		expect(inv.startAtMs).toBe(160_000)
	})
	test('fractional-minute focusMs passes through unrounded (seconds mode)', () => {
		const host = new InviteHost('me1')
		const inv = host.create({ leadMs: 30_000, focusMs: 30_000, nowLocalMs: T, offset: 0 })
		expect(inv.focusMs).toBe(30_000)
	})
	test('a new create supersedes the old invite', () => {
		const host = new InviteHost('me1')
		host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		const second = host.create({ leadMs: 60_000, focusMs: 1_500_000, nowLocalMs: T + 1000, offset: 0 })
		expect(host.outbound(T + 1000, 0)).toEqual(second)
		expect(host.outbound(T + 1000, 0)?.id).toBe(`me1-${T + 1000}`)
	})
})

describe('InviteHost expiry', () => {
	test('outbound stops AT the start instant — no dead invite rides past T (issue 1)', () => {
		const host = new InviteHost('me1')
		const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		expect(host.outbound(inv.startAtMs - 1, 0)).toEqual(inv)
		expect(host.outbound(inv.startAtMs, 0)).toBeUndefined()
	})
	test('expiry is evaluated on the relay clock (offset shifts the local deadline)', () => {
		const host = new InviteHost('me1')
		const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 5_000 })
		// local deadline = relay start + offset
		expect(host.outbound(inv.startAtMs + 5_000 - 1, 5_000)).toEqual(inv)
		expect(host.outbound(inv.startAtMs + 5_000, 5_000)).toBeUndefined()
	})
	test('no invite → outbound undefined', () => {
		expect(new InviteHost('me1').outbound(T, 0)).toBeUndefined()
	})
})

describe('InviteHost.cancel (Review Focus 3)', () => {
	test('cancel rides a cancelled marker for the carry window, then stops', () => {
		const host = new InviteHost('me1')
		const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		host.cancel(T + 1000, 0)
		const marker = { ...inv, cancelled: true }
		expect(host.outbound(T + 1000, 0)).toEqual(marker)
		expect(host.outbound(T + 1000 + CANCEL_CARRY_MS, 0)).toEqual(marker)
		expect(host.outbound(T + 1000 + CANCEL_CARRY_MS + 1, 0)).toBeUndefined()
	})
	test('cancel clears activeInvite (host row disappears immediately)', () => {
		const host = new InviteHost('me1')
		host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		expect(host.activeInvite()).not.toBeNull()
		host.cancel(T, 0)
		expect(host.activeInvite()).toBeNull()
	})
	test('create right after cancel supersedes the marker — new invite rides clean', () => {
		const host = new InviteHost('me1')
		host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		host.cancel(T + 1000, 0)
		const fresh = host.create({ leadMs: 60_000, focusMs: 1_500_000, nowLocalMs: T + 2000, offset: 0 })
		expect(host.outbound(T + 2000, 0)).toEqual(fresh)
		expect(host.outbound(T + 2000, 0)?.cancelled).toBeUndefined()
	})
	test('cancel with no active invite is a no-op', () => {
		const host = new InviteHost('me1')
		host.cancel(T, 0)
		expect(host.outbound(T, 0)).toBeUndefined()
	})
})

describe('InviteHost.liveInvite', () => {
	test('live before T, null at/after T, null when cancelled', () => {
		const host = new InviteHost('me')
		const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		expect(host.liveInvite(T + 1000, 0)?.id).toBe(inv.id)
		expect(host.liveInvite(inv.startAtMs, 0)).toBeNull()
		host.cancel(T + 2000, 0)
		expect(host.liveInvite(T + 3000, 0)).toBeNull()
	})
	test('no invite yet → null', () => {
		expect(new InviteHost('me').liveInvite(T, 0)).toBeNull()
	})
})

describe('InviteHost.joinedCount', () => {
	function hostWithInvite(): { host: InviteHost; id: string } {
		const host = new InviteHost('me1')
		const inv = host.create({ leadMs: 300_000, focusMs: 1_500_000, nowLocalMs: T, offset: 0 })
		return { host, id: inv.id }
	}

	test('two devices of one person count once; self excluded', () => {
		const { host, id } = hostWithInvite()
		const slots = [
			slot({ slotId: 'p1.d1', personId: 'p1', joined: id }),
			slot({ slotId: 'p1.d2', personId: 'p1', device: 'ios', joined: id }),
			slot({ slotId: 'p2.d1', personId: 'p2', joined: id }),
			slot({ slotId: 'me1.d1', personId: 'me1', joined: id }),
		]
		expect(host.joinedCount(slots, T, 3000)).toBe(2)
	})
	test('joined pointing at an old invite id does not count', () => {
		const { host } = hostWithInvite()
		expect(host.joinedCount([slot({ joined: 'me1-older' })], T, 3000)).toBe(0)
	})
	test('stale slots do not count (age beyond max(15s, 5×poll))', () => {
		const { host, id } = hostWithInvite()
		const stale = slot({ joined: id, seenAt: T - 20_000 })
		expect(host.joinedCount([stale], T, 3000)).toBe(0)
	})
	test('no active invite → zero', () => {
		const host = new InviteHost('me1')
		expect(host.joinedCount([slot({ joined: 'me1-x' })], T, 3000)).toBe(0)
	})
})