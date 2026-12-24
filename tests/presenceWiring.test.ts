import { describe, expect, test } from 'vitest'
import { seatHeaders, probeRelay, makeSeatInvite, remoteKick, revokeAllSeats, clearRoomSettings, checkInviteSeat } from '../src/presence/roomActions'
import { parsePairingStringV2, base64UrlDecode } from '../src/presence/protocol'
import { generateRoomKey } from '../src/presence/crypto'
import { DEFAULT_SETTINGS } from '../src/settings'
import type { PresenceHttp, HttpResult, SeatCredentials } from '../src/presence/client'

class FakeHttp implements PresenceHttp {
	constructor(private impl: (url: string, token: string) => HttpResult) {}
	async post(url: string, token: string): Promise<HttpResult> { return this.impl(url, token) }
	async get(url: string, token: string): Promise<HttpResult> { return this.impl(url, token) }
}

describe('seatHeaders', () => {
	test('maps a seat credential to the three X-Seat headers', () => {
		const seat: SeatCredentials = { seatId: 's1', seatSecret: 'sec', ticket: '1.mac' }
		expect(seatHeaders(seat)).toEqual({ 'X-Seat-Id': 's1', 'X-Seat-Secret': 'sec', 'X-Seat-Ticket': '1.mac' })
	})
})

describe('probeRelay matrix', () => {
	const probe = (statuses: Record<string, number>) =>
		probeRelay(new FakeHttp((url) => {
			if (url.endsWith('/admin/seats')) return { status: statuses.admin ?? 404, body: '' }
			if (url.endsWith('/v2/room')) return { status: statuses.v2 ?? 404, body: '' }
			if (url.endsWith('/v1/room')) return { status: statuses.v1 ?? 404, body: '' }
			return { status: 404, body: '' }
		}), 'http://relay:8787', 'roomtok', 'ownertok')

	test('admin 200 → ready', async () => { expect(await probe({ admin: 200 })).toBe('ready') })
	test('admin timeout → unreachable', async () => { expect(await probe({ admin: 0 })).toBe('unreachable') })
	test('admin 404 + v2 200 → legacy-v2', async () => { expect(await probe({ admin: 404, v2: 200 })).toBe('legacy-v2') })
	test('admin 404 + v2 403 → bad-owner-token', async () => { expect(await probe({ admin: 404, v2: 403 })).toBe('bad-owner-token') })
	test('admin 404 + v2 404 + v1 200 → legacy-v1', async () => { expect(await probe({ admin: 404, v2: 404, v1: 200 })).toBe('legacy-v1') })
	test('admin 404 + v2 404 + v1 404 → bad-token-or-url', async () => { expect(await probe({ admin: 404, v2: 404, v1: 404 })).toBe('bad-token-or-url') })
	test('admin 404 + v2 timeout → unreachable', async () => { expect(await probe({ admin: 404, v2: 0 })).toBe('unreachable') })
})

describe('makeSeatInvite', () => {
	test('produces a parseable seat invite that NEVER contains the ownerToken', async () => {
		const ownerToken = 'o'.repeat(64)
		const key = generateRoomKey()
		const base = { url: 'https://relay.example', token: 'roomtok', personId: 'p1', name: 'Alice' }
		const { invite, seat } = await makeSeatInvite(ownerToken, key, base, 1_766_500_000_000)
		const parsed = parsePairingStringV2(invite)
		expect(parsed).not.toBeNull()
		expect(parsed!.key).toBe(key)
		expect(parsed!.seatId).toBe(seat.seatId)
		expect(parsed!.seatSecret).toBe(seat.seatSecret)
		expect(parsed!.ticket).toBe(seat.ticket)
		// the decoded invite JSON must not carry the owner credential
		const json = base64UrlDecode(invite.slice('apple-presence:v2:'.length))!
		expect(json).not.toContain(ownerToken)
		expect(JSON.parse(json).ownerToken).toBeUndefined()
	})
	test('two invites for the same person use different seats', async () => {
		const ownerToken = 'o'.repeat(64), key = generateRoomKey()
		const base = { url: 'https://r', token: 't', personId: 'p1', name: 'A' }
		const a = await makeSeatInvite(ownerToken, key, base, 1)
		const b = await makeSeatInvite(ownerToken, key, base, 1)
		expect(a.seat.seatId).not.toBe(b.seat.seatId)
	})
})

describe('remoteKick (kick must not report success on a failed admin POST)', () => {
	const kick = (status: number) => remoteKick(new FakeHttp(() => ({ status, body: '' })), 'http://relay:8787', 'owner', 'p1')
	test('200 → true', async () => { expect(await kick(200)).toBe(true) })
	test('404 (wrong owner token) → false', async () => { expect(await kick(404)).toBe(false) })
	test('network failure (0) → false', async () => { expect(await kick(0)).toBe(false) })
})

describe('revokeAllSeats (rebuild must abort if revocation cannot be completed)', () => {
	test('roster fetch non-200 → false', async () => {
		const http = new FakeHttp(() => ({ status: 404, body: '' }))
		expect(await revokeAllSeats(http, 'http://relay:8787', 'owner')).toBe(false)
	})
	test('all revokes 200 → true; empty roster → true', async () => {
		const ok = new FakeHttp((url) => url.endsWith('/admin/seats')
			? { status: 200, body: JSON.stringify({ seats: [{ seatId: 's1', revoked: false }, { seatId: 's2', revoked: true }] }) }
			: { status: 200, body: '{}' })
		expect(await revokeAllSeats(ok, 'http://relay:8787', 'owner')).toBe(true)
		const empty = new FakeHttp((url) => url.endsWith('/admin/seats') ? { status: 200, body: '{"seats":[]}' } : { status: 200, body: '{}' })
		expect(await revokeAllSeats(empty, 'http://relay:8787', 'owner')).toBe(true)
	})
	test('a revoke POST failing → false', async () => {
		const http = new FakeHttp((url) => url.endsWith('/admin/seats')
			? { status: 200, body: JSON.stringify({ seats: [{ seatId: 's1', revoked: false }] }) }
			: { status: 0, body: '' })
		expect(await revokeAllSeats(http, 'http://relay:8787', 'owner')).toBe(false)
	})
})

describe('clearRoomSettings (leave / kicked clean slate)', () => {
	function configured() {
		const s = structuredClone(DEFAULT_SETTINGS)
		Object.assign(s, { relayUrl: 'u', roomToken: 't', roomKey: 'k', ownerToken: 'o', seatId: 's', seatSecret: 'ss', seatTicket: '1.m' })
		s.knownContacts = { p: 'A' }
		s.shareTitleWith = { p: true }
		s.shareRecordsWith = { p: true }
		s.copyPeerLogFrom = { p: true }
		return s
	}
	test('clears all room config fields', () => {
		const s = configured()
		clearRoomSettings(s, true)
		expect(s.relayUrl).toBe('')
		expect(s.roomToken).toBe('')
		expect(s.roomKey).toBe('')
		expect(s.ownerToken).toBe('')
		expect(s.seatId).toBe('')
		expect(s.seatSecret).toBe('')
		expect(s.seatTicket).toBe('')
	})
	test('forgetContacts=true clears contacts and every sharing opt-in', () => {
		const s = configured()
		clearRoomSettings(s, true)
		expect(s.knownContacts).toEqual({})
		expect(s.shareTitleWith).toEqual({})
		expect(s.shareRecordsWith).toEqual({})
		expect(s.copyPeerLogFrom).toEqual({})
	})
	test('forgetContacts=false keeps contacts and opt-ins (credential-error disconnect)', () => {
		const s = configured()
		clearRoomSettings(s, false)
		expect(s.relayUrl).toBe('')
		expect(s.knownContacts).toEqual({ p: 'A' })
		expect(s.shareTitleWith).toEqual({ p: true })
		expect(s.copyPeerLogFrom).toEqual({ p: true })
	})
})

describe('checkInviteSeat (validate before joining — no conflicting import/removed notices)', () => {
	const seat: SeatCredentials = { seatId: 's', seatSecret: 'ss', ticket: '1.m' }
	const verdict = (status: number, body = '') => checkInviteSeat(new FakeHttp(() => ({ status, body })), 'http://relay:8787', 'tok', seat)
	test('200 → ok', async () => { expect(await verdict(200)).toBe('ok') })
	test('403 revoked → revoked', async () => { expect(await verdict(403, '{"error":"revoked"}')).toBe('revoked') })
	test('403 banned → banned', async () => { expect(await verdict(403, '{"error":"banned"}')).toBe('banned') })
	test('403 empty → invalid', async () => { expect(await verdict(403, '')).toBe('invalid') })
	test('network failure (0) → unreachable', async () => { expect(await verdict(0)).toBe('unreachable') })
	test('404 → bad-url', async () => { expect(await verdict(404)).toBe('bad-url') })
})