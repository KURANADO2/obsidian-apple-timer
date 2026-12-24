import { describe, expect, test } from 'vitest'
import { createHmac, createHash } from 'node:crypto'
import { generateSeat, computeTicket, sha256Hex, TICKET_TTL_MS } from '../src/presence/crypto'
import { base64UrlDecodeBytes } from '../src/presence/protocol'

describe('generateSeat', () => {
	test('seatId 16 hex, seatSecret decodes to 32 bytes, two seats differ', () => {
		const a = generateSeat(), b = generateSeat()
		expect(a.seatId).toMatch(/^[0-9a-f]{16}$/)
		expect(base64UrlDecodeBytes(a.seatSecret)?.length).toBe(32)
		expect(a.seatId).not.toBe(b.seatId)
		expect(a.seatSecret).not.toBe(b.seatSecret)
	})
})

describe('computeTicket cross-implementation (WebCrypto vs node:crypto)', () => {
	test('ticket = issuedAt.hexHmac; node recomputation matches byte-for-byte', async () => {
		const ownerToken = 'a'.repeat(64), seatId = 'abcd1234abcd1234', seatSecret = 'c2VjcmV0'
		const issuedAt = 1_766_500_000_000
		const ticket = await computeTicket(ownerToken, seatId, seatSecret, issuedAt)
		const [iat, mac] = ticket.split('.')
		expect(Number(iat)).toBe(issuedAt)
		const secretHash = createHash('sha256').update(seatSecret).digest('hex')
		const expectMac = createHmac('sha256', ownerToken).update(`${seatId}|${secretHash}|${issuedAt}`).digest('hex')
		expect(mac).toBe(expectMac)
		expect(await sha256Hex(seatSecret)).toBe(secretHash)
	})
	test('TICKET_TTL_MS is exactly 7 days', () => {
		expect(TICKET_TTL_MS).toBe(7 * 24 * 3600 * 1000)
	})
})