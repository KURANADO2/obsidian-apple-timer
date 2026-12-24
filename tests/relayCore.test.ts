import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

// relay-core.mjs is plain JS outside tsconfig include (allowJs off) — load it
// dynamically so `tsc -noEmit` never tries to resolve the bare specifier.
const core = await import(fileURLToPath(new URL('../relay/relay-core.mjs', import.meta.url)))

describe('timingSafeEqualStr', () => {
	test('identical strings match', () => {
		expect(core.timingSafeEqualStr('abc123', 'abc123')).toBe(true)
	})
	test('different strings do not match', () => {
		expect(core.timingSafeEqualStr('abc123', 'abc124')).toBe(false)
	})
	test('different lengths do not match', () => {
		expect(core.timingSafeEqualStr('abc', 'abcdef')).toBe(false)
	})
	test('empty vs empty matches', () => {
		expect(core.timingSafeEqualStr('', '')).toBe(true)
	})
})

// ---- v2 (E2E + seat era): envelope-only validation, ciphertext mailbox ----

function validV2(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		v: 2,
		id: 'person1.dev1',
		personId: 'person1',
		device: 'desktop',
		payload: 'AAAAAAAAAAAAAAAAAAAA',
		...overrides,
	}
}

describe('validatePresenceMessageV2', () => {
	test('accepts a well-formed envelope and keeps only routing fields', () => {
		const r = core.validatePresenceMessageV2(validV2())
		expect(r.ok).toBe(true)
		expect(r.message).toEqual({ v: 2, id: 'person1.dev1', personId: 'person1', device: 'desktop', payload: 'AAAAAAAAAAAAAAAAAAAA' })
	})
	test('envelope validation matrix — all bad shapes get 400', () => {
		const bads = [
			validV2({ v: 1 }),
			validV2({ id: 'other.dev1' }),
			validV2({ id: 'x' }),
			validV2({ personId: '' }),
			validV2({ device: 'tablet' }),
			validV2({ payload: 'has+plus' }),
			validV2({ payload: 'has/slash' }),
			validV2({ payload: 'pad=' }),
			validV2({ payload: '' }),
			validV2({ payload: 42 }),
			validV2({ payload: 'A'.repeat(60001) }),
			'not an object',
		]
		for (const bad of bads) {
			const r = core.validatePresenceMessageV2(bad)
			expect(r.ok).toBe(false)
			expect(r.status).toBe(400)
		}
	})
	test('payload at the cap is accepted', () => {
		expect(core.validatePresenceMessageV2(validV2({ payload: 'A'.repeat(60000) })).ok).toBe(true)
		expect(core.RELAY_MAX_PAYLOAD_CHARS).toBe(60000)
	})
	test('content fields are never validated or kept — relay is content-blind', () => {
		const r = core.validatePresenceMessageV2(validV2({ name: 'x', phase: 'banana', private: { y: 1 } }))
		expect(r.ok).toBe(true)
		expect('name' in r.message).toBe(false)
		expect('phase' in r.message).toBe(false)
		expect('private' in r.message).toBe(false)
	})
})

describe('v2 mailbox storage and rendering (seat era)', () => {
	test('renderRoomV2 passes ciphertext verbatim with seatId, no me filtering', () => {
		const room = new Map()
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2()).message, 1000, 'seat1')
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2({ id: 'person2.dev1', personId: 'person2', payload: 'BBBB' })).message, 1001, 'seat2')
		const rendered = core.renderRoomV2(room, 2000)
		expect(rendered.v).toBe(2)
		expect(rendered.relayNow).toBe(2000)
		expect(rendered.members.length).toBe(2)
		expect(rendered.members[0]).toEqual({ id: 'person1.dev1', personId: 'person1', device: 'desktop', seenAt: 1000, seatId: 'seat1', payload: 'AAAAAAAAAAAAAAAAAAAA' })
		expect(rendered.members[1].payload).toBe('BBBB')
		expect(rendered.members[1].seatId).toBe('seat2')
	})
	test('upsertSlotV2 replaces the same slot', () => {
		const room = new Map()
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2()).message, 1000, 'seat1')
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2({ payload: 'CCCC' })).message, 1500, 'seat1')
		expect(room.size).toBe(1)
		expect(core.renderRoomV2(room, 2000).members[0].payload).toBe('CCCC')
	})
	test('evictStaleSlots drops v2 slots by seenAt', () => {
		const room = new Map()
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2()).message, 1000, 'seat1')
		const evicted = core.evictStaleSlots(room, 1000 + 86_400_001, 86_400_000)
		expect(evicted).toBe(1)
		expect(room.size).toBe(0)
	})
	test('evictStaleSlots evicts only slots older than ttl and reports the count', () => {
		const room = new Map()
		const put = (id: string, personId: string, seenAt: number) =>
			core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2({ id, personId })).message, seenAt, `seat-${personId}`)
		put('p1.d1', 'p1', 0)
		put('p2.d2', 'p2', 9000)
		put('p3.d3', 'p3', 9500)
		expect(core.evictStaleSlots(room, 10000, 6000)).toBe(1)
		expect(room.size).toBe(2)
		expect(room.has('p1.d1')).toBe(false)
	})
})