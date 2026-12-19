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
	test('same person two devices: newer-created invite wins regardless of seenAt phase', () => {
		const g = new InviteGuest()
		g.onRoom([
			slot({ slotId: 'p1.d1', seenAt: T - 1000, invite: invite({ id: 'p1-100' }) }),
			slot({ slotId: 'p1.d2', device: 'ios', seenAt: T - 2000, invite: invite({ id: 'p1-200' }) }),
		], 'me', T, OPTS)
		expect(g.state.invite?.id).toBe('p1-200')
	})
	test('cancelled invite is not offered', () => {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: invite({ cancelled: true }) })], 'me', T, OPTS)
		expect(g.state.phase).toBe('none')
	})
	test('invite at/past its start instant is not offered even from a FRESH slot (issue 1)', () => {
		const g = new InviteGuest()
		const inv = invite()
		const at = inv.startAtMs
		g.onRoom([slot({ invite: inv, seenAt: at, relayNow: at, localArrivalMs: at })], 'me', at, OPTS)
		expect(g.state.phase).toBe('none')
		const at2 = at + 1
		g.onRoom([slot({ invite: inv, seenAt: at2, relayNow: at2, localArrivalMs: at2 })], 'me', at2, OPTS)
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
	test('an offered invite expires back to none at its start instant', () => {
		const g = new InviteGuest()
		const inv = invite()
		g.onRoom([slot({ invite: inv })], 'me', T, OPTS)
		const at = inv.startAtMs + 1
		g.onRoom([slot({ invite: inv, seenAt: at, relayNow: at, localArrivalMs: at })], 'me', at, OPTS)
		expect(g.state.phase).toBe('none')
	})
	test('after the synced focus ends, the same invite past start is NOT re-offered (issue 2)', () => {
		const g = new InviteGuest()
		const inv = invite()
		g.onRoom([slot({ invite: inv })], 'me', T, OPTS)
		g.join(T, 0)
		g.markSynced()
		g.endSynced()
		const at = inv.startAtMs + 5000
		g.onRoom([slot({ invite: inv, seenAt: at, relayNow: at, localArrivalMs: at })], 'me', at, OPTS)
		expect(g.state.phase).toBe('none')
		expect(g.state.invite).toBeNull()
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
	test('leave suppresses re-offer of the same invite (no 1s nag)', () => {
		const g = joinedGuest()
		g.leave()
		g.onRoom([slot({ invite: invite() })], 'me', T + 1000, OPTS)
		expect(g.state.phase).toBe('none')
	})
	test('a newer invite id offers again after leave', () => {
		const g = joinedGuest()
		g.leave()
		g.onRoom([slot({ invite: invite({ id: 'p1-9' }) })], 'me', T + 1000, OPTS)
		expect(g.state.phase).toBe('offered')
		expect(g.state.invite?.id).toBe('p1-9')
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
	test('inviter slot present but invite field gone (restart) → revoked', () => {
		const g = joinedGuest()
		g.onRoom([slot()], 'me', T + 1000, OPTS)
		expect(g.state.phase).toBe('none')
		expect(g.state.releaseReason).toBe('revoked')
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
	test('stale inviter slots → unreachable (host unreachable, not left)', () => {
		const g = joinedGuest()
		g.onRoom([slot({ invite: invite(), seenAt: T - 20_000 })], 'me', T + 1000, OPTS)
		expect(g.state.releaseReason).toBe('unreachable')
	})
	test('no inviter slot at all → inviter-left', () => {
		const g = joinedGuest()
		g.onRoom([], 'me', T + 1000, OPTS)
		expect(g.state.releaseReason).toBe('inviter-left')
	})
	test('hosting device dead but another device fresh → revoked, not unreachable', () => {
		const g = joinedGuest()
		g.onRoom([
			slot({ slotId: 'p1.d1', invite: invite(), seenAt: T - 20_000 }),
			slot({ slotId: 'p1.d2', device: 'ios' }),
		], 'me', T + 1000, OPTS)
		expect(g.state.releaseReason).toBe('revoked')
	})
	test('unreachable release still lets the offer return when host recovers', () => {
		const g = joinedGuest()
		g.onRoom([slot({ invite: invite(), seenAt: T - 20_000 })], 'me', T + 1000, OPTS)
		expect(g.state.releaseReason).toBe('unreachable')
		g.onRoom([slot({ invite: invite() })], 'me', T + 2000, OPTS)
		expect(g.state.phase).toBe('offered')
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

describe('final-review fixes: nextFocusMs / hostAllowed / syncStartTooLate', () => {
	test('nextFocusMs: idle default comes from settings, not the current phase', async () => {
		const { nextFocusMs } = await import('../src/presence/invite')
		const idle = { phase: 'idle' as const, running: false, endsAtMs: null, remainingMs: null, startedAtMs: null, cycleIndex: 0, cycleFallen: 0, title: '', anchor: null, interruptions: 0 }
		expect(nextFocusMs(idle, 25)).toBe(1_500_000)
		expect(nextFocusMs({ ...idle, pendingFocusMs: 1_800_000 }, 25)).toBe(1_800_000)
		expect(nextFocusMs(idle, 0.4)).toBe(24_000)
	})
	test('nextFocusMs: busy initiator still advertises the NEXT focus length (I1)', async () => {
		const { nextFocusMs } = await import('../src/presence/invite')
		const base = { phase: 'focus' as const, running: true, endsAtMs: T + 600_000, remainingMs: null, startedAtMs: T, cycleIndex: 1, cycleFallen: 0, title: '', anchor: null, interruptions: 0, sessionTotalMs: 600_000 }
		expect(nextFocusMs(base, 25)).toBe(1_500_000)
		expect(nextFocusMs({ ...base, phase: 'shortBreak' as const, running: false, endsAtMs: null, remainingMs: 300_000, sessionTotalMs: 300_000 }, 25)).toBe(1_500_000)
		expect(nextFocusMs({ ...base, pendingFocusMs: 1_200_000 }, 25)).toBe(1_200_000)
	})
	test('hostAllowed: uncommitted guest AND no active synced session (symmetric refusal)', async () => {
		const { hostAllowed } = await import('../src/presence/invite')
		expect(hostAllowed('none', false)).toBe(true)
		expect(hostAllowed('offered', false)).toBe(true)
		expect(hostAllowed('joined', false)).toBe(false)
		expect(hostAllowed('synced', false)).toBe(false)
		// the host's own synced session blocks too — guest phase alone is not enough
		expect(hostAllowed('none', true)).toBe(false)
		expect(hostAllowed('offered', true)).toBe(false)
	})
	test('syncStartTooLate: fires only within start + grace on the relay clock (M4 regrade)', async () => {
		const { syncStartTooLate, INVITE_GRACE_MS } = await import('../src/presence/invite')
		const inv = { id: 'x', startAtMs: T, focusMs: 1_500_000 }
		expect(syncStartTooLate(inv, T - 1000, 0)).toBe(false)
		expect(syncStartTooLate(inv, T + INVITE_GRACE_MS, 0)).toBe(false)
		expect(syncStartTooLate(inv, T + INVITE_GRACE_MS + 1, 0)).toBe(true)
		// local = relay + offset: relay T+60000 is exactly the grace boundary
		expect(syncStartTooLate(inv, T + INVITE_GRACE_MS + 5000, 5000)).toBe(false)
		expect(syncStartTooLate(inv, T + INVITE_GRACE_MS + 5001, 5000)).toBe(true)
		expect(syncStartTooLate(inv, T + 3_600_000, null)).toBe(true)
	})
})

describe('InviteGuest release at/after the gathering instant (user testing issue 2)', () => {
	function joinedAt(inv: InviteWire): InviteGuest {
		const g = new InviteGuest()
		g.onRoom([slot({ invite: inv })], 'me', T, OPTS)
		g.join(T, 0)
		return g
	}
	const freshAt = (at: number, over: Partial<SlotEntry> = {}) =>
		slot({ seenAt: at, relayNow: at, localArrivalMs: at, ...over })

	test('synced past T: invite normally expired, inviter alive → NO release', () => {
		const inv = invite()
		const g = joinedAt(inv)
		g.markSynced()
		const at = inv.startAtMs + 2000
		g.onRoom([freshAt(at)], 'me', at, OPTS) // inviter slot alive, invite gone (expired at T)
		expect(g.state.phase).toBe('synced')
		expect(g.state.releaseReason).toBeNull()
		expect(g.outbound()).toEqual({ synced: inv.id })
	})
	test('joined at T (timer pending ms): invite expired → commitment kept for the timer', () => {
		const inv = invite()
		const g = joinedAt(inv)
		const at = inv.startAtMs
		g.onRoom([freshAt(at)], 'me', at, OPTS)
		expect(g.state.phase).toBe('joined')
	})
	test('synced past T: inviter created a NEW invite → running session not disturbed', () => {
		const inv = invite()
		const g = joinedAt(inv)
		g.markSynced()
		const at = inv.startAtMs + 2000
		g.onRoom([freshAt(at, { invite: invite({ id: 'p1-next', startAtMs: at + 300_000 }) })], 'me', at, OPTS)
		expect(g.state.phase).toBe('synced')
	})
	test('pre-T invite disappearance still releases (restart evidence intact, revoked)', () => {
		const inv = invite()
		const g = joinedAt(inv)
		g.onRoom([slot()], 'me', T + 1000, OPTS)
		expect(g.state.releaseReason).toBe('revoked')
	})
	test('inviter slot gone past T still releases (they truly left)', () => {
		const inv = invite()
		const g = joinedAt(inv)
		g.markSynced()
		g.onRoom([], 'me', inv.startAtMs + 2000, OPTS)
		expect(g.state.phase).toBe('none')
		expect(g.state.releaseReason).toBe('inviter-left')
	})
})

describe('parseCustomLead (UX 1: custom lead minutes)', () => {
	test('valid minutes → ms, decimals allowed', async () => {
		const { parseCustomLead } = await import('../src/presence/invite')
		expect(parseCustomLead('2.5')).toBe(150_000)
		expect(parseCustomLead('0.5')).toBe(30_000)
		expect(parseCustomLead('120')).toBe(7_200_000)
		expect(parseCustomLead(' 3 ')).toBe(180_000)
	})
	test('out of range / malformed → null', async () => {
		const { parseCustomLead } = await import('../src/presence/invite')
		expect(parseCustomLead('0.4')).toBeNull()
		expect(parseCustomLead('121')).toBeNull()
		expect(parseCustomLead('abc')).toBeNull()
		expect(parseCustomLead('')).toBeNull()
		expect(parseCustomLead('-5')).toBeNull()
	})
})
