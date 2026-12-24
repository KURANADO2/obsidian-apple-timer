/**
 * E2E crypto for presence v2 (design 2026-12-23 §6.1) — WebCrypto only, zero
 * obsidian imports, zero third-party deps. AES-256-GCM with a random 96-bit
 * nonce per message; AAD binds the ciphertext to its routing envelope so a
 * malicious relay cannot swap payloads between slots undetected.
 *
 * Wire format: base64url(nonce(12) || ciphertext || tag(16)) — WebCrypto's
 * GCM output already appends the tag to the ciphertext.
 */
import { base64UrlDecodeBytes, base64UrlEncodeBytes } from './protocol'

export interface SealEnvelope {
	id: string
	personId: string
	device: string
}

const KEY_BYTES = 32
const NONCE_BYTES = 12
const TAG_BYTES = 16

/** seat ticket registration validity — 7 days, relay clock authoritative (room-ux spec §6.1).
 *  Mirrored verbatim in relay/relay-core.mjs TICKET_TTL_MS. */
export const TICKET_TTL_MS = 604_800_000

function toHex(bytes: Uint8Array): string {
	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** SHA-256 of the UTF-8 bytes of a string, lowercase hex (WebCrypto). */
export async function sha256Hex(text: string): Promise<string> {
	const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
	return toHex(new Uint8Array(digest))
}

/** one seat credential: seatId = 16 hex (8 random bytes), seatSecret = 32 bytes base64url (room-ux spec §6.1) */
export function generateSeat(): { seatId: string; seatSecret: string } {
	const seatId = toHex(globalThis.crypto.getRandomValues(new Uint8Array(8)))
	const seatSecret = base64UrlEncodeBytes(globalThis.crypto.getRandomValues(new Uint8Array(KEY_BYTES)))
	return { seatId, seatSecret }
}

/**
 * seat ticket = `${issuedAtMs}.${hmacHex}` (room-ux spec §6.1, plan decision 1/2).
 * HMAC-SHA256 key = UTF-8(ownerToken) bytes; message = `seatId|sha256hex(seatSecret)|issuedAt`.
 * issuedAt rides inside the ticket so the invite string and request headers stay exactly
 * the spec's field set. Relay recomputes with node:crypto (tests/seatCrypto.test.ts pins
 * cross-implementation byte equality).
 */
export async function computeTicket(ownerToken: string, seatId: string, seatSecret: string, issuedAtMs: number): Promise<string> {
	const secretHash = await sha256Hex(seatSecret)
	const key = await globalThis.crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(ownerToken),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	)
	const mac = await globalThis.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${seatId}|${secretHash}|${issuedAtMs}`))
	return `${issuedAtMs}.${toHex(new Uint8Array(mac))}`
}

export function generateRoomKey(): string {
	return base64UrlEncodeBytes(globalThis.crypto.getRandomValues(new Uint8Array(KEY_BYTES)))
}

export function isValidRoomKey(s: string): boolean {
	const bytes = base64UrlDecodeBytes(s)
	return bytes !== null && bytes.length === KEY_BYTES
}

/** random 8-byte hex — regenerated per PresenceClient instance (hot restart included) */
export function randomBootId(): string {
	const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8))
	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function aadBytes(env: SealEnvelope): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(`v2|${env.id}|${env.personId}|${env.device}`)
}

async function importKey(keyB64: string, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
	const raw = base64UrlDecodeBytes(keyB64)
	if (raw === null || raw.length !== KEY_BYTES) throw new Error('invalid room key')
	return globalThis.crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [usage])
}

export async function sealPayload(keyB64: string, envelope: SealEnvelope, plaintext: string): Promise<string> {
	const key = await importKey(keyB64, 'encrypt')
	const nonce = globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
	const ct = await globalThis.crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv: nonce, additionalData: aadBytes(envelope) },
		key,
		new TextEncoder().encode(plaintext),
	)
	const out = new Uint8Array(NONCE_BYTES + ct.byteLength)
	out.set(nonce, 0)
	out.set(new Uint8Array(ct), NONCE_BYTES)
	return base64UrlEncodeBytes(out)
}

/** any failure (format / key / tag / AAD) → null, never throws */
export async function openPayload(keyB64: string, envelope: SealEnvelope, payloadB64: string): Promise<string | null> {
	try {
		const bytes = base64UrlDecodeBytes(payloadB64)
		if (bytes === null || bytes.length < NONCE_BYTES + TAG_BYTES) return null
		const key = await importKey(keyB64, 'decrypt')
		const pt = await globalThis.crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: bytes.slice(0, NONCE_BYTES), additionalData: aadBytes(envelope) },
			key,
			bytes.slice(NONCE_BYTES),
		)
		return new TextDecoder('utf-8', { fatal: true }).decode(pt)
	} catch {
		return null
	}
}