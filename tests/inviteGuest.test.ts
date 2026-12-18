import { describe, expect, test } from 'vitest'
import { INVITE_GRACE_MS, InviteGuest, yieldAction } from '../src/presence/invite'
import type { InviteWire } from '../src/presence/protocol'
import type { SlotEntry } from '../src/presence/peerStore'

const T = 1_700_000_000_000
const OPTS = { pollIntervalMs: 3000, offset: 0, receiveInvites: true }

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

/** guest that has joined p1's invite at time T */
function joinedGuest(): InviteGuest {
	const g = new InviteGuest()
	g.onRoom([slot({ invite: invite() })], 'me', T, OPTS)
	g.join(T, 0)
	return g
}

describe('InviteGuest offer', () => {
	test('fresh invite from another person becomes an offer with the inviter name', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, OPTS)
		expect(g.state.phase).toBe('offered')
		expect(g.state.invite).toEqual(invite())
		expect(g.state.inviterPersonId).toBe('p1')
		expect(g.state.inviterName).toBe('Alice')
	})
	test('my own slots never offer me anything', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ personId: 'me', invite: invite({ id: 'me-1' }) })], 'me', T, OPTS)
		expect(g.state.phase).toBe('none')
	})
	test('latest seenAt wins among multiple inviters', () => {
		const g = new InviteGuest()
		g.onRoom([
			slot({ slotId: 'p1.d1', personId: 'p1', seenAt: T - 2000, invite: invite({ id: 'p1-1' }) }),
			slot({ slotId: 'p2.d1', personId: 'p2', name: 'Bob', seenAt: T - 1000, invite: invite({ id: 'p2-1' }) }),
		], 'me', T, OPTS)
		expect(g.state.invite?.id).toBe('p2-1')
		expect(g.state.inviterName).toBe('Bob')
	})
	test('cancelled invite is not offered', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite({ cancelled: true }) })], 'me', T, OPTS)
		expect(g.state.phase).toBe('none')
	})
	test('expired invite (past start + grace) is not offered', () => {
		const g = new InviteGuest()
		const inv = invite()
		g.onRoom([slot({ invite: inv })], 'me', inv.startAtMs + INVITE_GRACE_MS + 1, OPTS)
		expect(g.state.phase).toBe('none')
	})
	test('stale inviter slot does not offer', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ seenAt: T - 20_000, invite: invite() })], 'me', T, OPTS)
		expect(g.state.phase).toBe('none')
	})
	test('receiveInvites=false suppresses offers', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, { ...OPTS, receiveInvites: false })
		expect(g.state.phase).toBe('none')
	})
	test('an offered invite expires back to none on a later room', () => {
		const g = new InviteGuest()
		const inv = invite()
		g.onRoom([slot({ invite: inv })], 'me', T, OPTS)
		g.onRoom([slot({ invite: inv, seenAt: inv.startAtMs + INVITE_GRACE_MS + 1, relayNow: inv.startAtMs + INVITE_GRACE_MS + 1, localArrivalMs: inv.startAtMs + INVITE_GRACE_MS + 1 })], 'me', inv.startAtMs + INVITE_GRACE_MS + 1, OPTS)
		expect(g.state.phase).toBe('none')
	})
})

describe('InviteGuest join / leave / ignore', () => {
	test('join broadcasts joined and converts start to the local clock (+offset)', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, OPTS)
		expect(g.join(T, 3_000)).toBe(true)
		expect(g.outbound()).toEqual({ joined: 'p1-1' })
		expect(g.localStartMs(3_000)).toBe(T + 300_000 + 3_000)
	})
	test('join after the local start instant fails and drops the offer', () => {
		const g = new InviteGuest()
		const inv = invite()
		g.onRoom([slot({ invite: inv })], 'me', T, OPTS)
		expect(g.join(inv.startAtMs + 1, 0)).toBe(false)
		expect(g.state.phase).toBe('none')
		expect(g.outbound()).toEqual({})
	})
	test('join with no offer fails', () => {
		expect(new InviteGuest().join(T, 0)).toBe(false)
	})
	test('leave clears the commitment', () => {
		const g = joinedGuest()
		g.leave()
		expect(g.state.phase).toBe('none')
		expect(g.outbound()).toEqual({})
		expect(g.localStartMs(0)).toBeNull()
	})
	test('ignore suppresses the same invite id but not a newer one', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T, OPTS)
		g.ignore()
		expect(g.state.phase).toBe('none')
		g.onRoom([slot({ invite: invite() })], 'me', T + 1000, OPTS)
		expect(g.state.phase).toBe('none')
		g.onRoom([slot({ invite: invite({ id: 'p1-2' }), seenAt: T + 2000 })], 'me', T + 2000, OPTS)
		expect(g.state.phase).toBe('offered')
		expect(g.state.invite?.id).toBe('p1-2')
	})
	test('seconds-mode focusMs rides unrounded through offer → join', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite({ focusMs: 30_000 }) })], 'me', T, OPTS)
		g.join(T, 0)
		expect(g.state.invite?.focusMs).toBe(30_000)
	})
})

describe('InviteGuest release evidence (spec §6.9, Review Focus 3)', () => {
	test('inviter slot gone → inviter-left, commitment cleared', () => {
		const g = joinedGuest()
		g.onRoom([], 'me', T + 1000, OPTS)
		expect(g.state.phase).toBe('none')
		expect(g.state.releaseReason).toBe('inviter-left')
		expect(g.outbound()).toEqual({})
	})
	test('inviter slot present but invite field gone (restart) → inviter-left', () => {
		const g = joinedGuest()
		g.onRoom([slot()], 'me', T + 1000, OPTS)
		expect(g.state.phase).toBe('none')
		expect(g.state.releaseReason).toBe('inviter-left')
	})
	test('invite id changed → replaced', () => {
		const g = joinedGuest()
		g.onRoom([slot({ invite: invite({ id: 'p1-9' }) })], 'me', T + 1000, OPTS)
		expect(g.state.releaseReason).toBe('replaced')
	})
	test('cancelled marker → cancelled', () => {
		const g = joinedGuest()
		g.onRoom([slot({ invite: invite({ cancelled: true }) })], 'me', T + 1000, OPTS)
		expect(g.state.releaseReason).toBe('cancelled')
	})
	test('stale inviter slot counts as gone', () => {
		const g = joinedGuest()
		g.onRoom([slot({ invite: invite(), seenAt: T - 20_000 })], 'me', T + 1000, OPTS)
		expect(g.state.releaseReason).toBe('inviter-left')
	})
	test('no fresh room (own network down) → commitment kept: join does not self-expire', () => {
		const g = joinedGuest()
		// no onRoom call at all — the glue only calls it on fresh GETs
		expect(g.state.phase).toBe('joined')
		expect(g.outbound()).toEqual({ joined: 'p1-1' })
	})
	test('inviter multi-device: a second fresh slot WITHOUT invite does not release', () => {
		const g = joinedGuest()
		g.onRoom([
			slot({ slotId: 'p1.d1', invite: invite() }),
			slot({ slotId: 'p1.d2', device: 'ios', seenAt: T + 500 }),
		], 'me', T + 1000, OPTS)
		expect(g.state.phase).toBe('joined')
	})
	test('release during synced clears broadcast but the local focus is the glue\'s business', () => {
		const g = joinedGuest()
		g.markSynced()
		g.onRoom([], 'me', T + 1000, OPTS)
		expect(g.state.phase).toBe('none')
		expect(g.outbound()).toEqual({})
		expect(g.state.releaseReason).toBe('inviter-left')
	})
	test('receiveInvites=false keeps an existing commitment and its release rules', () => {
		const g = joinedGuest()
		g.onRoom([slot({ invite: invite() })], 'me', T + 1000, { ...OPTS, receiveInvites: false })
		expect(g.state.phase).toBe('joined')
		g.onRoom([], 'me', T + 2000, { ...OPTS, receiveInvites: false })
		expect(g.state.releaseReason).toBe('inviter-left')
	})
	test('clearRelease drops the reason (glue hides the row after 10s)', () => {
		const g = joinedGuest()
		g.onRoom([], 'me', T + 1000, OPTS)
		g.clearRelease()
		expect(g.state.releaseReason).toBeNull()
	})
})

describe('InviteGuest commitment priority', () => {
	test('joined ignores a new offer from someone else', () => {
		const g = joinedGuest()
		g.onRoom([
			slot({ invite: invite() }),
			slot({ slotId: 'p2.d1', personId: 'p2', name: 'Bob', invite: invite({ id: 'p2-1' }), seenAt: T + 500 }),
		], 'me', T + 1000, OPTS)
		expect(g.state.phase).toBe('joined')
		expect(g.state.invite?.id).toBe('p1-1')
	})
})

describe('InviteGuest synced lifecycle', () => {
	test('markSynced broadcasts synced; endSynced clears it', () => {
		const g = joinedGuest()
		g.markSynced()
		expect(g.state.phase).toBe('synced')
		expect(g.outbound()).toEqual({ synced: 'p1-1' })
		g.endSynced()
		expect(g.state.phase).toBe('none')
		expect(g.outbound()).toEqual({})
		expect(g.state.invite).toBeNull()
	})
})

describe('yieldAction (Review Focus 5 decision layer)', () => {
	test('focus → abandon (fallen record via the existing event path)', () => {
		expect(yieldAction('focus')).toBe('abandon')
	})
	test('breaks → skip-break (no inherited auto-start)', () => {
		expect(yieldAction('shortBreak')).toBe('skip-break')
		expect(yieldAction('longBreak')).toBe('skip-break')
	})
	test('idle → start directly', () => {
		expect(yieldAction('idle')).toBe('start')
	})
})
describe('syncFeatureEnabled three-switch gate (design §6.13)', () => {
	test('all eight combinations: only all-on enables the feature', async () => {
		const { syncFeatureEnabled } = await import('../src/presence/invite')
		for (const enablePresence of [false, true]) {
			for (const broadcastMyPresence of [false, true]) {
				for (const watchPeers of [false, true]) {
					const expected = enablePresence && broadcastMyPresence && watchPeers
					expect(syncFeatureEnabled({ enablePresence, broadcastMyPresence, watchPeers })).toBe(expected)
				}
			}
		}
	})
})
