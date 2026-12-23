import { describe, expect, test } from 'vitest'
import { base64UrlDecodeBytes, base64UrlEncodeBytes } from '../src/presence/protocol'
import { generateRoomKey, isValidRoomKey, openPayload, randomBootId, sealPayload } from '../src/presence/crypto'

const ENV = { id: 'p1.dev1', personId: 'p1', device: 'desktop' }

describe('byte-level base64url helpers', () => {
	test('round-trips arbitrary bytes', () => {
		const bytes = new Uint8Array([0, 1, 127, 128, 255, 42, 7])
		const encoded = base64UrlEncodeBytes(bytes)
		expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/)
		expect(base64UrlDecodeBytes(encoded)).toEqual(bytes)
	})
	test('rejects bad charset and bad length', () => {
		expect(base64UrlDecodeBytes('not!base64url')).toBeNull()
		expect(base64UrlDecodeBytes('A')).toBeNull() // 1 char cannot decode to whole bytes
		expect(base64UrlDecodeBytes('')).toEqual(new Uint8Array(0))
	})
})

describe('room key helpers', () => {
	test('generateRoomKey returns 32-byte base64url', () => {
		const key = generateRoomKey()
		expect(key).toMatch(/^[A-Za-z0-9_-]+$/)
		expect(base64UrlDecodeBytes(key)?.length).toBe(32)
	})
	test('isValidRoomKey rejects garbage', () => {
		expect(isValidRoomKey(generateRoomKey())).toBe(true)
		expect(isValidRoomKey('')).toBe(false)
		expect(isValidRoomKey('not!base64url')).toBe(false)
		expect(isValidRoomKey(base64UrlEncodeBytes(new Uint8Array(31)))).toBe(false)
		expect(isValidRoomKey(base64UrlEncodeBytes(new Uint8Array(33)))).toBe(false)
	})
	test('randomBootId is 16 hex chars and does not repeat', () => {
		const ids = new Set(Array.from({ length: 100 }, () => randomBootId()))
		expect(ids.size).toBe(100)
		for (const id of ids) expect(id).toMatch(/^[0-9a-f]{16}$/)
	})
})

describe('seal/open payload', () => {
	test('round-trip preserves multi-byte content byte-for-byte', async () => {
		const key = generateRoomKey()
		const plaintext = JSON.stringify({ name: '小明🍎', title: '写「苹果钟」设计' })
		const sealed = await sealPayload(key, ENV, plaintext)
		expect(await openPayload(key, ENV, sealed)).toBe(plaintext)
	})
	test('tampered payload yields null', async () => {
		const key = generateRoomKey()
		const sealed = await sealPayload(key, ENV, 'hello')
		// flip one character in the middle of the ciphertext region
		const mid = Math.floor(sealed.length / 2)
		const flipped = sealed.slice(0, mid) + (sealed[mid] === 'A' ? 'B' : 'A') + sealed.slice(mid + 1)
		expect(await openPayload(key, ENV, flipped)).toBeNull()
	})
	test('wrong key yields null', async () => {
		const sealed = await sealPayload(generateRoomKey(), ENV, 'hello')
		expect(await openPayload(generateRoomKey(), ENV, sealed)).toBeNull()
	})
	test('swapped envelope yields null (AAD binding)', async () => {
		const key = generateRoomKey()
		const sealed = await sealPayload(key, ENV, 'hello')
		expect(await openPayload(key, { ...ENV, personId: 'someone-else' }, sealed)).toBeNull()
		expect(await openPayload(key, { ...ENV, id: 'p2.dev1' }, sealed)).toBeNull()
		expect(await openPayload(key, { ...ENV, device: 'ios' }, sealed)).toBeNull()
	})
	test('malformed payload yields null, never throws', async () => {
		const key = generateRoomKey()
		expect(await openPayload(key, ENV, '')).toBeNull()
		expect(await openPayload(key, ENV, '!!!')).toBeNull()
		// valid base64url but too short to hold nonce+tag
		expect(await openPayload(key, ENV, base64UrlEncodeBytes(new Uint8Array(10)))).toBeNull()
	})
	test('nonce never repeats across 100 seals', async () => {
		const key = generateRoomKey()
		const prefixes = new Set<string>()
		for (let i = 0; i < 100; i++) {
			const sealed = await sealPayload(key, ENV, `msg ${i}`)
			prefixes.add(sealed.slice(0, 16))
		}
		expect(prefixes.size).toBe(100)
	})
})