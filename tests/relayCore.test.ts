import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

// relay-core.mjs is plain JS outside tsconfig include (allowJs off) — load it
// dynamically so `tsc -noEmit` never tries to resolve the bare specifier.
const core = await import(fileURLToPath(new URL('../relay/relay-core.mjs', import.meta.url)))

function validMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		v: 1,
		id: 'person1.dev1',
		personId: 'person1',
		device: 'desktop',
		name: 'jing',
		phase: 'focus',
		running: true,
		remainingMs: 754000,
		cycleIndex: 2,
		today: { count: 5, minutes: 125 },
		...overrides,
	}
}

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

describe('validatePresenceMessage — rejection (400)', () => {
	test('non-object body', () => {
		expect(core.validatePresenceMessage('nope')).toEqual({ ok: false, status: 400 })
		expect(core.validatePresenceMessage(null)).toEqual({ ok: false, status: 400 })
		expect(core.validatePresenceMessage([1, 2])).toEqual({ ok: false, status: 400 })
	})
	test('unknown protocol version', () => {
		expect(core.validatePresenceMessage(validMessage({ v: 2 }))).toEqual({ ok: false, status: 400 })
	})
	test('id not a string', () => {
		expect(core.validatePresenceMessage(validMessage({ id: 42 }))).toEqual({ ok: false, status: 400 })
	})
	test('id must start with personId + "."', () => {
		expect(core.validatePresenceMessage(validMessage({ id: 'other.dev1' }))).toEqual({ ok: false, status: 400 })
		expect(core.validatePresenceMessage(validMessage({ id: 'person1dev1' }))).toEqual({ ok: false, status: 400 })
	})
	test('empty personId', () => {
		expect(core.validatePresenceMessage(validMessage({ personId: '', id: '.dev1' }))).toEqual({ ok: false, status: 400 })
	})
	test('unknown device', () => {
		expect(core.validatePresenceMessage(validMessage({ device: 'windows' }))).toEqual({ ok: false, status: 400 })
	})
	test('unknown phase', () => {
		expect(core.validatePresenceMessage(validMessage({ phase: 'work' }))).toEqual({ ok: false, status: 400 })
	})
	test('running not boolean', () => {
		expect(core.validatePresenceMessage(validMessage({ running: 'yes' }))).toEqual({ ok: false, status: 400 })
	})
	test('remainingMs negative or wrong type', () => {
		expect(core.validatePresenceMessage(validMessage({ remainingMs: -1 }))).toEqual({ ok: false, status: 400 })
		expect(core.validatePresenceMessage(validMessage({ remainingMs: '100' }))).toEqual({ ok: false, status: 400 })
	})
	test('today missing', () => {
		const msg = validMessage()
		delete msg.today
		expect(core.validatePresenceMessage(msg)).toEqual({ ok: false, status: 400 })
	})
})

describe('validatePresenceMessage — sanitize on pass', () => {
	test('fully valid message passes with fields intact', () => {
		const result = core.validatePresenceMessage(validMessage())
		expect(result.ok).toBe(true)
		expect(result.message).toEqual({
			v: 1,
			id: 'person1.dev1',
			personId: 'person1',
			device: 'desktop',
			name: 'jing',
			phase: 'focus',
			running: true,
			remainingMs: 754000,
			cycleIndex: 2,
			today: { count: 5, minutes: 125 },
		})
	})
	test('name longer than 40 is truncated to 40', () => {
		const result = core.validatePresenceMessage(validMessage({ name: 'a'.repeat(50) }))
		expect(result.ok).toBe(true)
		expect(result.message.name).toBe('a'.repeat(40))
	})
	test('private title longer than 200 is truncated to 200', () => {
		const result = core.validatePresenceMessage(
			validMessage({ private: { peerA: { title: 't'.repeat(300) } } })
		)
		expect(result.ok).toBe(true)
		expect(result.message.private.peerA.title).toBe('t'.repeat(200))
	})
	test('private not an object is rejected', () => {
		expect(core.validatePresenceMessage(validMessage({ private: 'x' }))).toEqual({ ok: false, status: 400 })
	})
	test('fractional today counters are floored', () => {
		const result = core.validatePresenceMessage(validMessage({ today: { count: 5.9, minutes: 125.2 } }))
		expect(result.ok).toBe(true)
		expect(result.message.today).toEqual({ count: 5, minutes: 125 })
	})
})

describe('upsertSlot', () => {
	test('same id overwrites in place', () => {
		const room = new Map()
		core.upsertSlot(room, core.validatePresenceMessage(validMessage()).message, 1000)
		core.upsertSlot(room, core.validatePresenceMessage(validMessage({ remainingMs: 100 })).message, 2000)
		expect(room.size).toBe(1)
		const slot = room.get('person1.dev1')
		expect(slot.seenAt).toBe(2000)
		expect(slot.presence.remainingMs).toBe(100)
	})
	test('different ids coexist', () => {
		const room = new Map()
		core.upsertSlot(room, core.validatePresenceMessage(validMessage()).message, 1000)
		core.upsertSlot(
			room,
			core.validatePresenceMessage(validMessage({ id: 'person2.dev9', personId: 'person2' })).message,
			1000
		)
		expect(room.size).toBe(2)
	})
})

describe('evictStaleSlots', () => {
	test('evicts slots older than ttl and reports the count', () => {
		const room = new Map()
		const msg = (id: string, personId: string) =>
			core.validatePresenceMessage(validMessage({ id, personId })).message
		core.upsertSlot(room, msg('p1.d1', 'p1'), 0)
		core.upsertSlot(room, msg('p2.d2', 'p2'), 9000)
		core.upsertSlot(room, msg('p3.d3', 'p3'), 9500)
		const evicted = core.evictStaleSlots(room, 10000, 6000)
		expect(evicted).toBe(1)
		expect(room.size).toBe(2)
		expect(room.has('p1.d1')).toBe(false)
	})
	test('fresh room evicts nothing', () => {
		const room = new Map()
		core.upsertSlot(room, core.validatePresenceMessage(validMessage()).message, 9999)
		expect(core.evictStaleSlots(room, 10000, 6000)).toBe(0)
		expect(room.size).toBe(1)
	})
})

describe('renderRoom', () => {
	function twoSlotRoom() {
		const room = new Map()
		const withPrivate = (id: string, personId: string) =>
			core.validatePresenceMessage(
				validMessage({ id, personId, private: { A: { title: 't' }, B: { title: 's' } } })
			).message
		core.upsertSlot(room, withPrivate('p1.d1', 'p1'), 1000)
		core.upsertSlot(room, withPrivate('p2.d2', 'p2'), 1000)
		return room
	}

	test('me=A → every member carries only the A-addressed private entry', () => {
		const state = core.renderRoom(twoSlotRoom(), 5000, 'A')
		expect(state.v).toBe(1)
		expect(state.relayNow).toBe(5000)
		expect(state.members).toHaveLength(2)
		for (const m of state.members) {
			expect(m.private).toEqual({ title: 't' })
		}
	})
	test('me=null → no member has a private key', () => {
		const state = core.renderRoom(twoSlotRoom(), 5000, null)
		for (const m of state.members) {
			expect('private' in m).toBe(false)
		}
	})
	test('me=C (impersonation / not addressed) → no private key', () => {
		const state = core.renderRoom(twoSlotRoom(), 5000, 'C')
		for (const m of state.members) {
			expect('private' in m).toBe(false)
		}
	})
	test('members include every slot, including the requester’s own', () => {
		const state = core.renderRoom(twoSlotRoom(), 5000, 'p1')
		expect(state.members.map((m: { id: string }) => m.id).sort()).toEqual(['p1.d1', 'p2.d2'])
	})
	test('member shape carries id/personId/device/seenAt/presence', () => {
		const state = core.renderRoom(twoSlotRoom(), 5000, null)
		const m = state.members.find((x: { id: string }) => x.id === 'p1.d1')
		expect(m.personId).toBe('p1')
		expect(m.device).toBe('desktop')
		expect(m.seenAt).toBe(1000)
		expect(m.presence.name).toBe('jing')
	})
})

describe('validatePresenceMessage — settled records channel (design §5.3)', () => {
	const rec = (over: Record<string, unknown> = {}) => ({
		startMs: 1, endMs: 2, durMin: 25, status: 'done', kind: 'focus', ...over,
	})
	const privOf = (r: { ok: boolean; message?: any }) => r.message?.private?.peer1

	test('pinned RECS_MAX mirrors the client constant', () => {
		expect(core.RECS_MAX).toBe(4)
	})

	test('valid recs pass through', () => {
		const r = core.validatePresenceMessage(validMessage({ private: { peer1: { recs: [rec()] } } }))
		expect(r.ok).toBe(true)
		expect(privOf(r).recs).toEqual([rec()])
	})

	test('more than RECS_MAX entries → capped at 4', () => {
		const recs = [1, 2, 3, 4, 5].map((n) => rec({ startMs: n }))
		const r = core.validatePresenceMessage(validMessage({ private: { peer1: { recs } } }))
		expect(privOf(r).recs).toEqual(recs.slice(0, 4))
	})

	test('bad single entries dropped, good ones kept', () => {
		const r = core.validatePresenceMessage(
			validMessage({ private: { peer1: { recs: [rec(), { startMs: -1 }, 'x', rec({ startMs: 7 })] } } })
		)
		expect(privOf(r).recs).toEqual([rec(), rec({ startMs: 7 })])
	})

	test('non-array recs → field dropped, sibling title kept', () => {
		const r = core.validatePresenceMessage(validMessage({ private: { peer1: { title: 't', recs: 'nope' } } }))
		expect(privOf(r)).toEqual({ title: 't' })
	})

	test('all-bad recs → no recs field, message still ok', () => {
		const r = core.validatePresenceMessage(validMessage({ private: { peer1: { recs: ['x'] } } }))
		expect(r.ok).toBe(true)
		expect(privOf(r)?.recs).toBeUndefined()
	})

	test('author/title truncated at the mirrored defense caps', () => {
		const r = core.validatePresenceMessage(
			validMessage({ private: { peer1: { recs: [rec({ author: 'a'.repeat(41), title: 't'.repeat(201) })] } } })
		)
		expect(privOf(r).recs[0].author).toBe('a'.repeat(40))
		expect(privOf(r).recs[0].title).toBe('t'.repeat(200))
	})
})

describe('validatePresenceMessage — sync-focus public fields (design 2026-12-18 §7)', () => {
	const invite = (over: Record<string, unknown> = {}) => ({
		id: 'p1-123', startAtMs: 1000, focusMs: 1_500_000, ...over,
	})

	test('pinned caps mirror the client constants', () => {
		expect(core.INVITE_ID_MAX).toBe(128)
		expect(core.FOCUS_MS_MAX).toBe(86400000)
	})

	test('valid invite preserved (incl. seconds-mode and fractional minutes)', () => {
		for (const focusMs of [1_500_000, 30_000, 1_530_000]) {
			const r = core.validatePresenceMessage(validMessage({ invite: invite({ focusMs }) }))
			expect(r.ok).toBe(true)
			expect(r.message.invite).toEqual(invite({ focusMs }))
		}
	})

	test('cancelled:true preserved, cancelled:false omitted', () => {
		const r1 = core.validatePresenceMessage(validMessage({ invite: invite({ cancelled: true }) }))
		expect(r1.message.invite).toEqual(invite({ cancelled: true }))
		const r2 = core.validatePresenceMessage(validMessage({ invite: invite({ cancelled: false }) }))
		expect(r2.message.invite).toEqual(invite())
	})

	test('bad invite dropped, message still ok (Review Focus 2)', () => {
		const bads = [
			invite({ focusMs: -5 }),
			invite({ focusMs: 0 }),
			invite({ focusMs: 86400001 }),
			invite({ id: 'x'.repeat(129) }),
			invite({ id: '' }),
			invite({ startAtMs: -1 }),
			invite({ cancelled: 'yes' }),
			'nope',
		]
		for (const bad of bads) {
			const r = core.validatePresenceMessage(validMessage({ invite: bad, joined: 'p2-9' }))
			expect(r.ok).toBe(true)
			expect(r.message.invite).toBeUndefined()
			expect(r.message.joined).toBe('p2-9')
		}
	})

	test('joined/synced: valid strings kept, non-string or over-length dropped', () => {
		const good = core.validatePresenceMessage(validMessage({ joined: 'p2-9', synced: 'p3-9' }))
		expect(good.message.joined).toBe('p2-9')
		expect(good.message.synced).toBe('p3-9')
		for (const bad of [42, '', 'x'.repeat(129)]) {
			const r = core.validatePresenceMessage(validMessage({ joined: bad, synced: bad }))
			expect(r.ok).toBe(true)
			expect(r.message.joined).toBeUndefined()
			expect(r.message.synced).toBeUndefined()
		}
	})

	test('upsertSlot → renderRoom: sync fields are PUBLIC (visible without me)', () => {
		const r = core.validatePresenceMessage(validMessage({ invite: invite(), joined: 'p2-9', synced: 'p3-9' }))
		const room = new Map()
		core.upsertSlot(room, r.message, 5000)
		const rendered = core.renderRoom(room, 6000, null)
		const p = rendered.members[0].presence
		expect(p.invite).toEqual(invite())
		expect(p.joined).toBe('p2-9')
		expect(p.synced).toBe('p3-9')
	})

	test('message without sync fields stays old-shape', () => {
		const r = core.validatePresenceMessage(validMessage())
		expect('invite' in r.message).toBe(false)
		expect('joined' in r.message).toBe(false)
		expect('synced' in r.message).toBe(false)
	})
})

// ---- E2E v2 (design 2026-12-23): envelope-only validation, ciphertext mailbox ----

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

describe('v2 mailbox storage and rendering', () => {
	test('renderRoomV2 passes ciphertext verbatim with no me filtering', () => {
		const room = new Map()
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2()).message, 1000)
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2({ id: 'person2.dev1', personId: 'person2', payload: 'BBBB' })).message, 1001)
		const rendered = core.renderRoomV2(room, 2000)
		expect(rendered.v).toBe(2)
		expect(rendered.relayNow).toBe(2000)
		expect(rendered.members.length).toBe(2)
		expect(rendered.members[0]).toEqual({ id: 'person1.dev1', personId: 'person1', device: 'desktop', seenAt: 1000, payload: 'AAAAAAAAAAAAAAAAAAAA' })
		expect(rendered.members[1].payload).toBe('BBBB')
	})
	test('upsertSlotV2 replaces the same slot', () => {
		const room = new Map()
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2()).message, 1000)
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2({ payload: 'CCCC' })).message, 1500)
		expect(room.size).toBe(1)
		expect(core.renderRoomV2(room, 2000).members[0].payload).toBe('CCCC')
	})
	test('evictStaleSlots drops v2 slots by seenAt', () => {
		const room = new Map()
		core.upsertSlotV2(room, core.validatePresenceMessageV2(validV2()).message, 1000)
		const evicted = core.evictStaleSlots(room, 1000 + 86_400_001, 86_400_000)
		expect(evicted).toBe(1)
		expect(room.size).toBe(0)
	})
})
