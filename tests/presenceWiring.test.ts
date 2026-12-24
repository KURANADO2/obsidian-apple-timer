import { describe, expect, test } from 'vitest'
import { seatHeaders, probeRelay, makeSeatInvite } from '../src/presence/roomActions'
import { parsePairingStringV2, base64UrlDecode } from '../src/presence/protocol'
import { generateRoomKey } from '../src/presence/crypto'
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