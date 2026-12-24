import { describe, expect, test } from 'vitest'
import {
	SETUP_PREFIX,
	PAIRING_PREFIX_V2,
	base64UrlEncode,
	formatSetupString,
	parseSetupString,
	formatPairingStringV2,
	parsePairingStringV2,
	parseRoomStateV2,
	isLegacyV2Room,
	probeVerdict,
	pairingImportDecision,
} from '../src/presence/protocol'
import { generateRoomKey } from '../src/presence/crypto'

const setup = { url: 'https://relay.example.ts.net', token: 'roomtok', ownerToken: 'ownertok' }
const invite = {
	url: 'https://relay.example.ts.net', token: 'roomtok', personId: 'p1', name: 'Alice',
	key: generateRoomKey(), seatId: 'abcd1234abcd1234', seatSecret: 'c2VjcmV0c2VjcmV0', ticket: '1766500000000.deadbeef',
}

describe('setup string S', () => {
	test('round-trip carries url/token/ownerToken', () => {
		expect(parseSetupString(formatSetupString(setup))).toEqual(setup)
	})
	test('strict rejects: javascript URL, missing ownerToken, bad base64url, non-JSON, wrong prefix', () => {
		expect(parseSetupString(formatSetupString({ ...setup, url: 'javascript:alert(1)' }))).toBeNull()
		expect(parseSetupString(SETUP_PREFIX + base64UrlEncode(JSON.stringify({ url: 'https://r', token: 't' })))).toBeNull()
		expect(parseSetupString(SETUP_PREFIX + '!!!')).toBeNull()
		expect(parseSetupString(SETUP_PREFIX + base64UrlEncode('not json'))).toBeNull()
		expect(parseSetupString('apple-presence:v2:' + base64UrlEncode(JSON.stringify(setup)))).toBeNull()
		expect(parseSetupString(formatSetupString({ ...setup, token: '' }))).toBeNull()
	})
})

describe('invite string I with seat fields', () => {
	test('round-trip carries key + seatId/seatSecret/ticket', () => {
		expect(parsePairingStringV2(formatPairingStringV2(invite))).toEqual(invite)
	})
	test('missing any seat field rejects (old no-seat v2 included)', () => {
		for (const field of ['seatId', 'seatSecret', 'ticket'] as const) {
			const partial = { ...invite }
			delete (partial as Record<string, unknown>)[field]
			expect(parsePairingStringV2(PAIRING_PREFIX_V2 + base64UrlEncode(JSON.stringify(partial)))).toBeNull()
		}
		// old v2 (key only, no seats) — the pre-room-ux format
		const oldV2 = { url: invite.url, token: invite.token, personId: 'p1', name: 'Alice', key: invite.key }
		expect(parsePairingStringV2(PAIRING_PREFIX_V2 + base64UrlEncode(JSON.stringify(oldV2)))).toBeNull()
	})
	test('still rejects bad key / javascript URL / garbage', () => {
		expect(parsePairingStringV2(formatPairingStringV2({ ...invite, url: 'javascript:alert(1)' }))).toBeNull()
		expect(parsePairingStringV2(PAIRING_PREFIX_V2 + '!!!')).toBeNull()
	})
})

function v2Room(members: Array<Record<string, unknown>>): string {
	return JSON.stringify({ v: 2, relayNow: 1_000_000, members })
}
const seatMember = { id: 'p1.d1', personId: 'p1', device: 'desktop', seenAt: 999_000, payload: 'AAAA', seatId: 'abcd1234abcd1234' }

describe('parseRoomStateV2 seatId gate + legacy detector', () => {
	test('member with seatId parses; seatId surfaced', () => {
		const room = parseRoomStateV2(v2Room([seatMember]))
		expect(room).not.toBeNull()
		expect(room?.members[0].seatId).toBe('abcd1234abcd1234')
		expect(isLegacyV2Room(v2Room([seatMember]))).toBe(false)
	})
	test('member without seatId nulls the room and flags legacy v2', () => {
		const { seatId: _s, ...noSeat } = seatMember
		expect(parseRoomStateV2(v2Room([noSeat]))).toBeNull()
		expect(isLegacyV2Room(v2Room([noSeat]))).toBe(true)
	})
	test('empty room is not legacy; garbage is not legacy', () => {
		expect(isLegacyV2Room(v2Room([]))).toBe(false)
		expect(parseRoomStateV2(v2Room([]))).not.toBeNull()
		expect(isLegacyV2Room('not json')).toBe(false)
		expect(isLegacyV2Room(JSON.stringify({ v: 1, relayNow: 1, members: [] }))).toBe(false)
	})
})

describe('probeVerdict matrix (plan decision 6)', () => {
	test('admin/seats 200 → ready', () => {
		expect(probeVerdict({ adminSeats: 200, bareV2: 0, v1: 0 })).toBe('ready')
	})
	test('admin/seats timeout → unreachable', () => {
		expect(probeVerdict({ adminSeats: 0, bareV2: 200, v1: 200 })).toBe('unreachable')
	})
	test('admin 404 + bare v2 200 → legacy-v2', () => {
		expect(probeVerdict({ adminSeats: 404, bareV2: 200, v1: 0 })).toBe('legacy-v2')
	})
	test('admin 404 + bare v2 403 → bad-owner-token', () => {
		expect(probeVerdict({ adminSeats: 404, bareV2: 403, v1: 0 })).toBe('bad-owner-token')
	})
	test('admin 404 + bare v2 timeout → unreachable', () => {
		expect(probeVerdict({ adminSeats: 404, bareV2: 0, v1: 200 })).toBe('unreachable')
	})
	test('admin 404 + bare v2 404 + v1 200 → legacy-v1', () => {
		expect(probeVerdict({ adminSeats: 404, bareV2: 404, v1: 200 })).toBe('legacy-v1')
	})
	test('admin 404 + bare v2 404 + v1 timeout → unreachable', () => {
		expect(probeVerdict({ adminSeats: 404, bareV2: 404, v1: 0 })).toBe('unreachable')
	})
	test('admin 404 + bare v2 404 + v1 404 → bad-token-or-url', () => {
		expect(probeVerdict({ adminSeats: 404, bareV2: 404, v1: 404 })).toBe('bad-token-or-url')
	})
})

describe('pairingImportDecision (seat era, no mode change)', () => {
	const configured = { relayUrl: 'u', roomToken: 't', roomKey: 'k' }
	const unconfigured = { relayUrl: '', roomToken: '', roomKey: '' }
	const incoming = { url: 'u', token: 't', key: 'k', seatId: 's1' }
	test('unconfigured → no diff', () => {
		expect(pairingImportDecision(unconfigured, incoming)).toEqual({ differs: false })
	})
	test('identical url/token/key/seatId → no diff', () => {
		expect(pairingImportDecision({ ...configured, seatId: 's1' } as never, incoming)).toEqual({ differs: false })
	})
	test('different key → differs', () => {
		expect(pairingImportDecision(configured, { ...incoming, key: 'k2' })).toEqual({ differs: true })
	})
	test('different seatId → differs', () => {
		expect(pairingImportDecision({ ...configured, seatId: 's1' } as never, { ...incoming, seatId: 's2' })).toEqual({ differs: true })
	})
})