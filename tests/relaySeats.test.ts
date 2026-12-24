import { describe, expect, test, vi } from 'vitest'
import { createHmac, createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

// relay-core.mjs is plain JS outside tsconfig include — load dynamically so tsc
// never resolves the bare specifier (same pattern as tests/relayCore.test.ts).
const {
	TICKET_TTL_MS, sha256Hex, verifyTicket, SeatRegistry,
	upsertSlotV2, renderRoomV2, deleteSlotsByPersonId, deleteSlotsBySeatId,
} = await import(fileURLToPath(new URL('../relay/relay-core.mjs', import.meta.url)))

const OWNER = 'o'.repeat(64)
const NOW = 1_766_500_000_000

function makeTicket(seatId: string, seatSecret: string, issuedAt: number, owner = OWNER): string {
	const secretHash = createHash('sha256').update(seatSecret).digest('hex')
	const mac = createHmac('sha256', owner).update(`${seatId}|${secretHash}|${issuedAt}`).digest('hex')
	return `${issuedAt}.${mac}`
}

interface SeatRecord { seatId: string; secretHash: string; personId: string | null; revoked: boolean }
interface SeatState { seats: SeatRecord[]; bans: string[] }

function memStore(initial?: SeatState) {
	let state: SeatState = initial ?? { seats: [], bans: [] }
	const save = vi.fn((s: SeatState) => { state = s })
	return { load: () => state, save, current: () => state }
}

const seat = { seatId: 'abcd1234abcd1234', seatSecret: 'c2VjcmV0c2VjcmV0' }
const goodTicket = makeTicket(seat.seatId, seat.seatSecret, NOW)

describe('verifyTicket', () => {
	test('valid ticket within window', () => {
		expect(verifyTicket(OWNER, seat.seatId, seat.seatSecret, goodTicket, NOW)).toBe(true)
		expect(verifyTicket(OWNER, seat.seatId, seat.seatSecret, goodTicket, NOW + TICKET_TTL_MS - 1)).toBe(true)
	})
	test('wrong mac / wrong owner rejected', () => {
		expect(verifyTicket(OWNER, seat.seatId, seat.seatSecret, makeTicket(seat.seatId, seat.seatSecret, NOW, 'x'.repeat(64)), NOW)).toBe(false)
		expect(verifyTicket(OWNER, seat.seatId, 'different', goodTicket, NOW)).toBe(false)
	})
	test('expired (8 days old) and far-future (8 days ahead) rejected', () => {
		const old = makeTicket(seat.seatId, seat.seatSecret, NOW - 8 * 86400000)
		const future = makeTicket(seat.seatId, seat.seatSecret, NOW + 8 * 86400000)
		expect(verifyTicket(OWNER, seat.seatId, seat.seatSecret, old, NOW)).toBe(false)
		expect(verifyTicket(OWNER, seat.seatId, seat.seatSecret, future, NOW)).toBe(false)
	})
	test('malformed ticket rejected', () => {
		expect(verifyTicket(OWNER, seat.seatId, seat.seatSecret, 'nodothere', NOW)).toBe(false)
		expect(verifyTicket(OWNER, seat.seatId, seat.seatSecret, 'abc.def', NOW)).toBe(false)
	})
	test('sha256Hex mirrors node', () => {
		expect(sha256Hex('hello')).toBe(createHash('sha256').update('hello').digest('hex'))
	})
})

describe('SeatRegistry authorize (TOFU + ticket)', () => {
	test('unknown seat + valid ticket registers (personId null) and saves', () => {
		const store = memStore()
		const reg = new SeatRegistry(store)
		const v = reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW)
		expect(v).toEqual({ ok: true, seatId: seat.seatId })
		expect(store.save).toHaveBeenCalledTimes(1)
		expect(store.current().seats).toEqual([{ seatId: seat.seatId, secretHash: sha256Hex(seat.seatSecret), personId: null, revoked: false }])
	})
	test('unknown seat + invalid ticket → empty 403, no save', () => {
		const store = memStore()
		const reg = new SeatRegistry(store)
		const v = reg.authorize({ ...seat, ticket: makeTicket(seat.seatId, seat.seatSecret, NOW, 'x'.repeat(64)) }, OWNER, NOW)
		expect(v).toEqual({ ok: false, status: 403 })
		expect(store.save).not.toHaveBeenCalled()
	})
	test('known seat ignores ticket, wrong secret → empty 403', () => {
		const reg = new SeatRegistry(memStore())
		reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW)
		const v = reg.authorize({ seatId: seat.seatId, seatSecret: 'wrong', ticket: 'irrelevant' }, OWNER, NOW + 1000)
		expect(v).toEqual({ ok: false, status: 403 })
	})
	test('known seat correct secret accepts even with garbage ticket', () => {
		const reg = new SeatRegistry(memStore())
		reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW)
		expect(reg.authorize({ seatId: seat.seatId, seatSecret: seat.seatSecret, ticket: 'garbage' }, OWNER, NOW + 1000)).toEqual({ ok: true, seatId: seat.seatId })
	})
	test('revoked seat → 403 revoked', () => {
		const reg = new SeatRegistry(memStore())
		reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW)
		reg.revokeSeat(seat.seatId)
		expect(reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW + 1000)).toEqual({ ok: false, status: 403, error: 'revoked' })
	})
})

describe('SeatRegistry personId binding', () => {
	test('first POST binds personId; later POST same personId ok; different personId → empty 403', () => {
		const store = memStore()
		const reg = new SeatRegistry(store)
		reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW, 'alice')
		expect(store.current().seats[0].personId).toBe('alice')
		expect(reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW + 1, 'alice').ok).toBe(true)
		expect(reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW + 2, 'bob')).toEqual({ ok: false, status: 403 })
	})
	test('binding a banned personId → 403 banned', () => {
		const reg = new SeatRegistry(memStore())
		reg.banPersonId('alice')
		expect(reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW, 'alice')).toEqual({ ok: false, status: 403, error: 'banned' })
	})
	test('GET (no personId) registers with personId null', () => {
		const store = memStore()
		const reg = new SeatRegistry(store)
		expect(reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW).ok).toBe(true)
		expect(store.current().seats[0].personId).toBeNull()
	})
})

describe('SeatRegistry kick / ban / unban', () => {
	test('kick revokes all seats bound to personId + bans; idempotent', () => {
		const store = memStore()
		const reg = new SeatRegistry(store)
		const s2 = { seatId: 'ffff0000ffff0000', seatSecret: 'c2VjcmV0Mg' }
		reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW, 'alice')
		reg.authorize({ ...s2, ticket: makeTicket(s2.seatId, s2.seatSecret, NOW) }, OWNER, NOW, 'alice')
		reg.kick('alice')
		const seats = store.current().seats
		expect(seats.every((s: { revoked: boolean }) => s.revoked)).toBe(true)
		expect(store.current().bans).toContain('alice')
		const savesAfterKick = store.save.mock.calls.length
		reg.kick('alice')
		expect(store.save.mock.calls.length).toBe(savesAfterKick + 1) // idempotent still persists, no throw
		expect(reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW + 1, 'alice')).toEqual({ ok: false, status: 403, error: 'revoked' })
	})
	test('unban allows a fresh seat to bind again', () => {
		const reg = new SeatRegistry(memStore())
		reg.banPersonId('alice')
		reg.unbanPersonId('alice')
		expect(reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW, 'alice').ok).toBe(true)
	})
	test('list returns seats with lastSeen + bans', () => {
		const reg = new SeatRegistry(memStore())
		reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW, 'alice')
		reg.banPersonId('bob')
		const l = reg.list()
		expect(l.bans).toEqual(['bob'])
		expect(l.seats[0]).toMatchObject({ seatId: seat.seatId, personId: 'alice', revoked: false })
		expect(typeof l.seats[0].lastSeen).toBe('number')
	})
	test('loads persisted seats and bans on construction', () => {
		const store = memStore({ seats: [{ seatId: seat.seatId, secretHash: sha256Hex(seat.seatSecret), personId: 'alice', revoked: false }], bans: ['bob'] })
		const reg = new SeatRegistry(store)
		expect(reg.authorize({ seatId: seat.seatId, seatSecret: seat.seatSecret, ticket: 'x' }, OWNER, NOW, 'alice').ok).toBe(true)
		expect(reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW, 'bob')).toEqual({ ok: false, status: 403, error: 'banned' })
	})
})

describe('persistence failure containment (a bad disk must not kill the room)', () => {
	test('a throwing store.save does not crash authorize; in-memory registration still succeeds', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const store = { load: () => ({ seats: [], bans: [] }), save: () => { throw new Error('disk full') } }
		const reg = new SeatRegistry(store)
		expect(reg.authorize({ ...seat, ticket: goodTicket }, OWNER, NOW, 'alice')).toEqual({ ok: true, seatId: seat.seatId })
		expect(warn).toHaveBeenCalled()
		// subsequent known-seat auth still works from memory
		expect(reg.authorize({ seatId: seat.seatId, seatSecret: seat.seatSecret, ticket: 'x' }, OWNER, NOW + 1, 'alice').ok).toBe(true)
		warn.mockRestore()
	})
})

describe('v2 slot seatId + deletion helpers', () => {
	test('upsertSlotV2 stores seatId; renderRoomV2 surfaces it', () => {
		const room = new Map()
		upsertSlotV2(room, { v: 2, id: 'alice.d1', personId: 'alice', device: 'desktop', payload: 'AAAA' }, NOW, seat.seatId)
		const rendered = renderRoomV2(room, NOW)
		expect(rendered.members[0].seatId).toBe(seat.seatId)
	})
	test('deleteSlotsByPersonId / deleteSlotsBySeatId remove matching slots', () => {
		const room = new Map()
		upsertSlotV2(room, { v: 2, id: 'alice.d1', personId: 'alice', device: 'desktop', payload: 'A' }, NOW, 's1')
		upsertSlotV2(room, { v: 2, id: 'alice.d2', personId: 'alice', device: 'ios', payload: 'B' }, NOW, 's2')
		upsertSlotV2(room, { v: 2, id: 'bob.d1', personId: 'bob', device: 'desktop', payload: 'C' }, NOW, 's3')
		expect(deleteSlotsByPersonId(room, 'alice')).toBe(2)
		expect(room.size).toBe(1)
		expect(deleteSlotsBySeatId(room, 's3')).toBe(1)
		expect(room.size).toBe(0)
	})
})