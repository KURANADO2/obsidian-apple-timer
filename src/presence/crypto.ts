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