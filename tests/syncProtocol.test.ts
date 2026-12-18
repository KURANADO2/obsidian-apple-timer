import { describe, expect, test } from 'vitest'
import {
	FOCUS_MS_MAX,
	INVITE_ID_MAX,
	buildPresenceMessage,
	parseRoomState,
	sanitizeInvite,
} from '../src/presence/protocol'
import type { InviteWire, OutboundSync } from '../src/presence/protocol'
import type { TimerSnapshot } from '../src/types'

const NOW = 1_700_000_000_000

function makeSnapshot(overrides: Partial<TimerSnapshot> = {}): TimerSnapshot {
	return {
		phase: 'idle',
		running: false,
		endsAtMs: null,
		remainingMs: null,
		startedAtMs: null,
		cycleIndex: 0,
		cycleFallen: 0,
		title: '',
		anchor: null,
		interruptions: 0,
		...overrides,
	}
}

function baseInput(overrides: Record<string, unknown> = {}) {
	return {
		personId: 'me1',
		deviceSuffix: 'dev1',
		device: 'desktop' as const,
		name: 'jing',
		snapshot: makeSnapshot(),
		nowMs: NOW,
		today: { count: 5, minutes: 125 },
		shareTitleWith: {} as Record<string, boolean>,
		...overrides,
	}
}

const INVITE: InviteWire = { id: 'p1-123', startAtMs: NOW + 300_000, focusMs: 1_500_000 }

function roomJson(presenceExtra: Record<string, unknown> = {}) {
	return {
		v: 1,
		relayNow: NOW,
		members: [
			{
				id: 'p1.d1',
				personId: 'p1',
				device: 'desktop',
				seenAt: NOW - 1000,
				presence: {
					name: 'Alice',
					phase: 'idle',
					running: false,
					remainingMs: 0,
					cycleIndex: 0,
					today: { count: 0, minutes: 0 },
					...presenceExtra,
				},
			},
		],
	}
}

describe('sanitizeInvite', () => {
	test('valid invite passes through unchanged', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 1_500_000 }))
			.toEqual({ id: 'p1-123', startAtMs: 1000, focusMs: 1_500_000 })
	})
	test('seconds-mode 30s focus is legal (fractional minutes, no rounding)', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 30_000 })).not.toBeNull()
	})
	test('clock-editor 25:30 (1_530_000ms) is legal', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 1_530_000 })).not.toBeNull()
	})
	test('negative focusMs rejected', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: -5 })).toBeNull()
	})
	test('zero focusMs rejected', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 0 })).toBeNull()
	})
	test('focusMs beyond 24h cap rejected', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: FOCUS_MS_MAX + 1 })).toBeNull()
	})
	test('id longer than 128 rejected', () => {
		expect(sanitizeInvite({ id: 'x'.repeat(129), startAtMs: 1000, focusMs: 1000 })).toBeNull()
	})
	test('empty id rejected', () => {
		expect(sanitizeInvite({ id: '', startAtMs: 1000, focusMs: 1000 })).toBeNull()
	})
	test('negative startAtMs rejected', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: -1, focusMs: 1000 })).toBeNull()
	})
	test('non-boolean cancelled rejected (Review Focus 2)', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 1000, cancelled: 'yes' })).toBeNull()
	})
	test('cancelled:true preserved', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 1000, cancelled: true }))
			.toEqual({ id: 'p1-123', startAtMs: 1000, focusMs: 1000, cancelled: true })
	})
	test('cancelled:false omitted (treated as absent)', () => {
		expect(sanitizeInvite({ id: 'p1-123', startAtMs: 1000, focusMs: 1000, cancelled: false }))
			.toEqual({ id: 'p1-123', startAtMs: 1000, focusMs: 1000 })
	})
	test('non-object rejected', () => {
		expect(sanitizeInvite(null)).toBeNull()
		expect(sanitizeInvite('invite')).toBeNull()
	})
})

describe('buildPresenceMessage sync fields', () => {
	test('sync fields ride the TOP level (public), private untouched', () => {
		const sync: OutboundSync = { invite: INVITE, joined: 'p2-9', synced: 'p3-9' }
		const msg = buildPresenceMessage(baseInput({ sync, shareTitleWith: { p9: true }, snapshot: makeSnapshot({ title: 'secret' }) }))
		expect(msg.invite).toEqual(INVITE)
		expect(msg.joined).toBe('p2-9')
		expect(msg.synced).toBe('p3-9')
		// title-sharing opt-in still works independently of sync
		expect(msg.private?.p9?.title).toBe('secret')
	})
	test('no sync → old shape byte-identical (no new keys)', () => {
		const msg = buildPresenceMessage(baseInput())
		expect('invite' in msg).toBe(false)
		expect('joined' in msg).toBe(false)
		expect('synced' in msg).toBe(false)
	})
	test('empty sync object → no new keys', () => {
		const msg = buildPresenceMessage(baseInput({ sync: {} }))
		expect('invite' in msg).toBe(false)
		expect('joined' in msg).toBe(false)
		expect('synced' in msg).toBe(false)
	})
	test('partial sync carries only the present fields', () => {
		const msg = buildPresenceMessage(baseInput({ sync: { joined: 'p2-9' } }))
		expect(msg.joined).toBe('p2-9')
		expect('invite' in msg).toBe(false)
		expect('synced' in msg).toBe(false)
	})
})

describe('parseRoomState sync fields', () => {
	test('room with invite/joined/synced round-trips', () => {
		const json = roomJson({ invite: INVITE, joined: 'p2-9', synced: 'p3-9' })
		const room = parseRoomState(JSON.stringify(json))
		expect(room).not.toBeNull()
		expect(room!.members[0].presence.invite).toEqual(INVITE)
		expect(room!.members[0].presence.joined).toBe('p2-9')
		expect(room!.members[0].presence.synced).toBe('p3-9')
	})
	test('malformed invite dropped, room survives (Review Focus 2)', () => {
		const json = roomJson({ invite: { id: 'p1-123', startAtMs: 1000, focusMs: -5 }, joined: 'p2-9' })
		const room = parseRoomState(JSON.stringify(json))
		expect(room).not.toBeNull()
		expect(room!.members[0].presence.invite).toBeUndefined()
		expect(room!.members[0].presence.joined).toBe('p2-9')
	})
	test('non-string joined dropped, room survives', () => {
		const room = parseRoomState(JSON.stringify(roomJson({ joined: 42 })))
		expect(room).not.toBeNull()
		expect(room!.members[0].presence.joined).toBeUndefined()
	})
	test('over-length synced dropped, room survives', () => {
		const room = parseRoomState(JSON.stringify(roomJson({ synced: 'x'.repeat(INVITE_ID_MAX + 1) })))
		expect(room).not.toBeNull()
		expect(room!.members[0].presence.synced).toBeUndefined()
	})
	test('room without sync fields stays old-shape (no undefined keys added)', () => {
		const json = roomJson()
		expect(parseRoomState(JSON.stringify(json))).toEqual(json)
	})
})