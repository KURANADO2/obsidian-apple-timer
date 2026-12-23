import { describe, expect, test } from 'vitest'
import type { TimerSnapshot } from '../src/types'
import {
	PAIRING_PREFIX_V2,
	base64UrlEncode,
	base64UrlEncodeBytes,
	buildPresenceMessage,
	formatPairingString,
	formatPairingStringV2,
	pairingImportDecision,
	parsePairingString,
	parsePairingStringV2,
	parseRoomState,
	parseRoomStateV2,
	splitForSealing,
	assembleMemberV2,
	type PresenceMessage,
	type RoomStateV2,
} from '../src/presence/protocol'
import { generateRoomKey, openPayload, sealPayload } from '../src/presence/crypto'

const SNAP: TimerSnapshot = {
	phase: 'focus',
	running: true,
	endsAtMs: 1_000_000,
	remainingMs: null,
	startedAtMs: 0,
	cycleIndex: 2,
	cycleFallen: 0,
	title: '写「苹果钟」设计🍎',
	anchor: null,
	interruptions: 0,
}

function fullMessage(): PresenceMessage {
	return buildPresenceMessage({
		personId: 'sender',
		deviceSuffix: 'dev1',
		device: 'desktop',
		name: '小明🍎',
		snapshot: SNAP,
		nowMs: 400_000,
		today: { count: 3, minutes: 75 },
		shareTitleWith: { me: true, other: true },
		shareRecordsWith: { me: true },
		settled: [{ startMs: 10, endMs: 20, durMin: 25, status: 'done', kind: 'focus', title: 'rec title' }],
		sync: { invite: { id: 'inv1', startAtMs: 500_000, focusMs: 1_500_000 }, joined: 'inv0', synced: 'inv0' },
	})
}

function v2RoomJson(payloads: string[]): string {
	const room: RoomStateV2 = {
		v: 2,
		relayNow: 1_000_000,
		members: payloads.map((payload, i) => ({
			id: `p${i}.dev1`,
			personId: `p${i}`,
			device: 'desktop',
			seenAt: 999_000,
			payload,
		})),
	}
	return JSON.stringify(room)
}

describe('parseRoomStateV2', () => {
	test('accepts a well-formed two-member response', () => {
		const room = parseRoomStateV2(v2RoomJson(['AAAA', 'BBBB']))
		expect(room).not.toBeNull()
		expect(room?.v).toBe(2)
		expect(room?.members.length).toBe(2)
		expect(room?.members[0].payload).toBe('AAAA')
	})
	test('rejects any off-shape member entirely', () => {
		const good = JSON.parse(v2RoomJson(['AAAA', 'BBBB'])) as RoomStateV2
		const badDevice = structuredClone(good)
		badDevice.members[1].device = 'tablet' as never
		const badPayload = structuredClone(good)
		badPayload.members[1].payload = 42 as never
		const badSeenAt = structuredClone(good)
		badSeenAt.members[1].seenAt = '999000' as never
		for (const bad of [badDevice, badPayload, badSeenAt]) {
			expect(parseRoomStateV2(JSON.stringify(bad))).toBeNull()
		}
	})
	test('rejects off-shape top level', () => {
		expect(parseRoomStateV2('not json')).toBeNull()
		expect(parseRoomStateV2(JSON.stringify({ v: 1, relayNow: 1, members: [] }))).toBeNull()
		expect(parseRoomStateV2(JSON.stringify({ v: 2, relayNow: 'x', members: [] }))).toBeNull()
		expect(parseRoomStateV2(JSON.stringify({ v: 2, relayNow: 1, members: {} }))).toBeNull()
	})
})

describe('split → seal → open → assemble', () => {
	test('round-trips a full message with invite, private and emoji', async () => {
		const key = generateRoomKey()
		const msg = fullMessage()
		const { envelope, plaintext } = splitForSealing(msg, 'bootX', 7)
		expect(envelope).toEqual({ v: 2, id: 'sender.dev1', personId: 'sender', device: 'desktop' })
		const sealed = await sealPayload(key, envelope, plaintext)
		const opened = await openPayload(key, envelope, sealed)
		expect(opened).toBe(plaintext)
		const slot = { id: envelope.id, personId: envelope.personId, device: envelope.device, seenAt: 999_000 }
		const result = assembleMemberV2(slot, opened!, 'me')
		expect(result).not.toBeNull()
		expect(result!.boot).toBe('bootX')
		expect(result!.seq).toBe(7)
		const m = result!.member
		expect(m.id).toBe('sender.dev1')
		expect(m.presence.name).toBe('小明🍎')
		expect(m.presence.phase).toBe('focus')
		expect(m.presence.remainingMs).toBe(600_000)
		expect(m.presence.today).toEqual({ count: 3, minutes: 75 })
		expect(m.presence.invite).toEqual({ id: 'inv1', startAtMs: 500_000, focusMs: 1_500_000 })
		expect(m.presence.joined).toBe('inv0')
		expect(m.presence.synced).toBe('inv0')
		// private: only the entry addressed to me survives, with title + recs
		expect(m.private?.title).toBe('写「苹果钟」设计🍎')
		expect(m.private?.recs?.length).toBe(1)
		expect(JSON.stringify(m.private)).not.toContain('other')
	})
	test('assemble drops malformed plaintext', () => {
		const slot = { id: 'p.dev1', personId: 'p', device: 'desktop' as const, seenAt: 1 }
		const base = JSON.parse(splitForSealing(fullMessage(), 'bootX', 7).plaintext) as Record<string, unknown>
		expect(assembleMemberV2(slot, 'not json', 'me')).toBeNull()
		expect(assembleMemberV2(slot, JSON.stringify({ ...base, boot: '' }), 'me')).toBeNull()
		expect(assembleMemberV2(slot, JSON.stringify({ ...base, seq: -1 }), 'me')).toBeNull()
		expect(assembleMemberV2(slot, JSON.stringify({ ...base, phase: 'banana' }), 'me')).toBeNull()
		const { boot: _b, ...noBoot } = base
		expect(assembleMemberV2(slot, JSON.stringify(noBoot), 'me')).toBeNull()
	})
	test('private addressed to someone else is absent for me', () => {
		const slot = { id: 'sender.dev1', personId: 'sender', device: 'desktop' as const, seenAt: 1 }
		const { plaintext } = splitForSealing(fullMessage(), 'bootX', 7)
		const result = assembleMemberV2(slot, plaintext, 'nobody')
		expect(result).not.toBeNull()
		expect(result!.member.private).toBeUndefined()
	})
})

describe('pairing string v2', () => {
	const validV2 = { url: 'https://r.example', token: 't', personId: 'p', name: 'n', key: generateRoomKey() }

	test('round-trip carries the key', () => {
		expect(parsePairingStringV2(formatPairingStringV2(validV2))).toEqual(validV2)
	})
	test('strict rejects: missing key, 31-byte key, javascript URL, garbage', () => {
		const noKey = PAIRING_PREFIX_V2 + base64UrlEncode(JSON.stringify({ url: 'https://r', token: 't', personId: 'p', name: 'n' }))
		expect(parsePairingStringV2(noKey)).toBeNull()
		expect(parsePairingStringV2(formatPairingStringV2({ ...validV2, key: base64UrlEncodeBytes(new Uint8Array(31)) }))).toBeNull()
		expect(parsePairingStringV2(formatPairingStringV2({ ...validV2, url: 'javascript:alert(1)' }))).toBeNull()
		expect(parsePairingStringV2(PAIRING_PREFIX_V2 + '!!!')).toBeNull()
		expect(parsePairingStringV2(formatPairingStringV2({ ...validV2, token: '' }))).toBeNull()
	})
	test('v1 parser rejects v2 prefix and vice versa', () => {
		expect(parsePairingString(formatPairingStringV2(validV2))).toBeNull()
		expect(parsePairingStringV2(formatPairingString({ url: 'https://r', token: 't', personId: 'p', name: 'n' }))).toBeNull()
	})
})

describe('pairingImportDecision', () => {
	const encrypted = { relayUrl: 'u', roomToken: 't', roomKey: 'k' }
	const plaintext = { relayUrl: 'u', roomToken: 't', roomKey: '' }
	const unconfigured = { relayUrl: '', roomToken: '', roomKey: '' }

	test('unconfigured + v2: no diff prompt, but upgrade notice', () => {
		expect(pairingImportDecision(unconfigured, { url: 'u', token: 't', key: 'k' })).toEqual({ differs: false, modeChange: 'upgrade' })
	})
	test('encrypted + v1 same url/token: differs (key cleared), downgrade', () => {
		expect(pairingImportDecision(encrypted, { url: 'u', token: 't' })).toEqual({ differs: true, modeChange: 'downgrade' })
	})
	test('encrypted + identical v2: no change', () => {
		expect(pairingImportDecision(encrypted, { url: 'u', token: 't', key: 'k' })).toEqual({ differs: false, modeChange: null })
	})
	test('plaintext + v2: differs and upgrade', () => {
		expect(pairingImportDecision(plaintext, { url: 'u', token: 't', key: 'k' })).toEqual({ differs: true, modeChange: 'upgrade' })
	})
	test('plaintext + identical v1: no change', () => {
		expect(pairingImportDecision(plaintext, { url: 'u', token: 't' })).toEqual({ differs: false, modeChange: null })
	})
	test('encrypted + v2 different key: differs, no mode change', () => {
		expect(pairingImportDecision(encrypted, { url: 'u', token: 't', key: 'k2' })).toEqual({ differs: true, modeChange: null })
	})
	test('key-only state (Create encrypted room before relay config) + v1 paste must prompt, never silently clear the key', () => {
		// reachable via the settings flow: Create encrypted room first, relay URL/token still empty
		const keyOnly = { relayUrl: '', roomToken: '', roomKey: 'k' }
		expect(pairingImportDecision(keyOnly, { url: 'u', token: 't' })).toEqual({ differs: true, modeChange: 'downgrade' })
	})
})

describe('v1 parseRoomState byte-identical after refactor', () => {
	test('v1 response with private.recs parses to the same shape as before', () => {
		const roomJson = JSON.stringify({
			v: 1,
			relayNow: 1_000_000,
			members: [{
				id: 'p.dev1',
				personId: 'p',
				device: 'desktop',
				seenAt: 999_000,
				presence: {
					name: 'n', phase: 'focus', running: true, remainingMs: 5, cycleIndex: 0,
					today: { count: 1, minutes: 25 },
					invite: { id: 'i', startAtMs: 1, focusMs: 2 },
				},
				private: {
					title: 't', task: 'k',
					recs: [{ startMs: 1, endMs: 2, durMin: 25, status: 'done', kind: 'focus', title: 'rt' }],
				},
			}],
		})
		expect(parseRoomState(roomJson)).toEqual({
			v: 1,
			relayNow: 1_000_000,
			members: [{
				id: 'p.dev1',
				personId: 'p',
				device: 'desktop',
				seenAt: 999_000,
				presence: {
					name: 'n', phase: 'focus', running: true, remainingMs: 5, cycleIndex: 0,
					today: { count: 1, minutes: 25 },
					invite: { id: 'i', startAtMs: 1, focusMs: 2 },
				},
				private: {
					title: 't', task: 'k',
					recs: [{ startMs: 1, endMs: 2, durMin: 25, status: 'done', kind: 'focus', title: 'rt' }],
				},
			}],
		})
	})
})