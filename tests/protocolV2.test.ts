import { describe, expect, test } from 'vitest'
import type { TimerSnapshot } from '../src/types'
import {
	PAIRING_PREFIX_V2,
	base64UrlEncode,
	base64UrlEncodeBytes,
	buildPresenceMessage,
	formatPairingStringV2,
	parsePairingStringV2,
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
			seatId: `seat${i}`,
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
		expect(room?.members[0].seatId).toBe('seat0')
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

describe('pairing string v2 (seat era)', () => {
	const validV2 = {
		url: 'https://r.example', token: 't', personId: 'p', name: 'n', key: generateRoomKey(),
		seatId: 'abcd1234abcd1234', seatSecret: 'c2VjcmV0', ticket: '1766500000000.mac',
	}

	test('round-trip carries the key and seat credential', () => {
		expect(parsePairingStringV2(formatPairingStringV2(validV2))).toEqual(validV2)
	})
	test('strict rejects: missing key, 31-byte key, javascript URL, garbage, missing seat', () => {
		const noKey = PAIRING_PREFIX_V2 + base64UrlEncode(JSON.stringify({ url: 'https://r', token: 't', personId: 'p', name: 'n', seatId: 's', seatSecret: 'x', ticket: '1.m' }))
		expect(parsePairingStringV2(noKey)).toBeNull()
		expect(parsePairingStringV2(formatPairingStringV2({ ...validV2, key: base64UrlEncodeBytes(new Uint8Array(31)) }))).toBeNull()
		expect(parsePairingStringV2(formatPairingStringV2({ ...validV2, url: 'javascript:alert(1)' }))).toBeNull()
		expect(parsePairingStringV2(PAIRING_PREFIX_V2 + '!!!')).toBeNull()
		expect(parsePairingStringV2(formatPairingStringV2({ ...validV2, token: '' }))).toBeNull()
		expect(parsePairingStringV2(formatPairingStringV2({ ...validV2, seatId: '' }))).toBeNull()
	})
	test('v2 parser rejects the v1 prefix', () => {
		expect(parsePairingStringV2('apple-presence:v1:' + base64UrlEncode(JSON.stringify({ url: 'https://r', token: 't', personId: 'p', name: 'n' })))).toBeNull()
	})
})