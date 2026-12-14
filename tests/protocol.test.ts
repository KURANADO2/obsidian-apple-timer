import { describe, expect, test } from 'vitest'
import {
	BACKOFF_CAP_MS,
	DEBOUNCE_MS,
	DEVICE_SUFFIX_KEY,
	NAME_MAX,
	PAIRING_PREFIX,
	PRIVATE_TEXT_MAX,
	REQUEST_TIMEOUT_MS,
	RECS_MAX,
	STALE_MIN_MS,
	WINDOW_MS,
	buildPresenceMessage,
	buildSlotId,
	ensureDeviceSuffix,
	forgetContact,
	formatPairingString,
	interpolateRemaining,
	mergeMemberRoster,
	parsePairingString,
	parseRoomState,
	recordToWire,
	remainingAtSend,
	sanitizeSettledRecord,
	slotAgeMs,
	staleThresholdMs,
	truncateText,
} from '../src/presence/protocol'
import type { RoomState, SettledRecordWire } from '../src/presence/protocol'
import type { SessionRecord, TimerSnapshot } from '../src/types'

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

describe('constants (kept in sync with relay-core.mjs by design)', () => {
	test('pinned values', () => {
		expect(NAME_MAX).toBe(40)
		expect(PRIVATE_TEXT_MAX).toBe(80)
		expect(PAIRING_PREFIX).toBe('apple-presence:v1:')
		expect(STALE_MIN_MS).toBe(15000)
		expect(REQUEST_TIMEOUT_MS).toBe(5000)
		expect(DEBOUNCE_MS).toBe(250)
		expect(BACKOFF_CAP_MS).toBe(30000)
		expect(DEVICE_SUFFIX_KEY).toBe('apple-timer-device-suffix')
	})
})

describe('remainingAtSend', () => {
	test('running focus → ms until endsAtMs', () => {
		const snap = makeSnapshot({ phase: 'focus', running: true, endsAtMs: NOW + 754_000 })
		expect(remainingAtSend(snap, NOW)).toBe(754_000)
	})
	test('running but already past endsAtMs → 0', () => {
		const snap = makeSnapshot({ phase: 'focus', running: true, endsAtMs: NOW - 1000 })
		expect(remainingAtSend(snap, NOW)).toBe(0)
	})
	test('paused → frozen remainingMs', () => {
		const snap = makeSnapshot({ phase: 'focus', running: false, remainingMs: 300_000 })
		expect(remainingAtSend(snap, NOW)).toBe(300_000)
	})
	test('idle → 0', () => {
		expect(remainingAtSend(makeSnapshot(), NOW)).toBe(0)
	})
})

test('buildSlotId joins personId and deviceSuffix', () => {
	expect(buildSlotId('p1', 'd9')).toBe('p1.d9')
})

describe('buildPresenceMessage', () => {
	test('private map contains exactly the opted-in peers, keyed by personId', () => {
		const msg = buildPresenceMessage(
			baseInput({
				snapshot: makeSnapshot({
					phase: 'focus',
					running: true,
					endsAtMs: NOW + 754_000,
					title: 'Write design doc',
					anchor: { kind: 'task', path: 'P/X.md', blockId: 'apple-a1', display: 'Fix parse layer' },
				}),
				shareTitleWith: { A: true, B: false, C: true },
			})
		)
		expect(msg.private).toEqual({
			A: { title: 'Write design doc', task: 'Fix parse layer' },
			C: { title: 'Write design doc', task: 'Fix parse layer' },
		})
	})
	test('self is never a private recipient even when opted in', () => {
		const msg = buildPresenceMessage(
			baseInput({
				snapshot: makeSnapshot({ title: 'T' }),
				shareTitleWith: { me1: true },
			})
		)
		expect('private' in msg).toBe(false)
	})
	test('title longer than 80 code points is truncated', () => {
		const msg = buildPresenceMessage(
			baseInput({
				snapshot: makeSnapshot({ title: 't'.repeat(100) }),
				shareTitleWith: { A: true },
			})
		)
		expect(msg.private?.A.title).toBe('t'.repeat(80))
	})
	test('name longer than 40 code points is truncated', () => {
		const msg = buildPresenceMessage(baseInput({ name: 'n'.repeat(50) }))
		expect(msg.name).toBe('n'.repeat(40))
	})
	test('empty title and anchor → peer gets no private entry', () => {
		const msg = buildPresenceMessage(
			baseInput({ snapshot: makeSnapshot({ title: '   ' }), shareTitleWith: { A: true } })
		)
		expect('private' in msg).toBe(false)
	})
	test('title only (no anchor) → entry without task', () => {
		const msg = buildPresenceMessage(
			baseInput({ snapshot: makeSnapshot({ title: 'Only title' }), shareTitleWith: { A: true } })
		)
		expect(msg.private).toEqual({ A: { title: 'Only title' } })
	})
	test('wire identity fields', () => {
		const msg = buildPresenceMessage(baseInput({}))
		expect(msg.v).toBe(1)
		expect(msg.id).toBe('me1.dev1')
		expect(msg.personId).toBe('me1')
		expect(msg.device).toBe('desktop')
		expect(msg.today).toEqual({ count: 5, minutes: 125 })
	})
	test('idle snapshot → running false, remainingMs 0, cycleIndex carried', () => {
		const msg = buildPresenceMessage(
			baseInput({ snapshot: makeSnapshot({ cycleIndex: 3 }) })
		)
		expect(msg.phase).toBe('idle')
		expect(msg.running).toBe(false)
		expect(msg.remainingMs).toBe(0)
		expect(msg.cycleIndex).toBe(3)
	})
})

describe('parseRoomState', () => {
	const room: RoomState = {
		v: 1,
		relayNow: NOW,
		members: [
			{
				id: 'p1.d1',
				personId: 'p1',
				device: 'desktop',
				seenAt: NOW - 1000,
				presence: {
					name: 'jing',
					phase: 'focus',
					running: true,
					remainingMs: 754_000,
					cycleIndex: 2,
					today: { count: 5, minutes: 125 },
				},
				private: { title: 'Write design doc' },
			},
		],
	}
	test('valid JSON round-trips', () => {
		expect(parseRoomState(JSON.stringify(room))).toEqual(room)
	})
	test('broken JSON → null', () => {
		expect(parseRoomState('{bad')).toBeNull()
	})
	test('unknown version → null', () => {
		expect(parseRoomState(JSON.stringify({ ...room, v: 2 }))).toBeNull()
	})
	test('members not an array → null', () => {
		expect(parseRoomState(JSON.stringify({ ...room, members: 'x' }))).toBeNull()
	})
	test('member missing seenAt → null', () => {
		const broken = { ...room, members: [{ ...room.members[0], seenAt: undefined }] }
		expect(parseRoomState(JSON.stringify(broken))).toBeNull()
	})
})

describe('interpolateRemaining', () => {
	test('running → subtract total data age (relay leg + local leg)', () => {
		expect(interpolateRemaining({ running: true, remainingMs: 60_000 }, 10_000)).toBe(50_000)
	})
	test('running past zero → clamped to 0', () => {
		expect(interpolateRemaining({ running: true, remainingMs: 60_000 }, 70_000)).toBe(0)
	})
	test('paused → frozen regardless of age', () => {
		expect(interpolateRemaining({ running: false, remainingMs: 60_000 }, 70_000)).toBe(60_000)
	})
})

describe('stale math', () => {
	test('threshold = max(15s, 5×poll)', () => {
		expect(staleThresholdMs(3000)).toBe(15000)
		expect(staleThresholdMs(10000)).toBe(50000)
	})
	test('age = relay clock delta + local elapsed', () => {
		expect(slotAgeMs(1000, 5000, 10_000, 12_000)).toBe(6000)
	})
	test('relayNow < seenAt (impossible data) → only local elapsed, never negative', () => {
		expect(slotAgeMs(9000, 5000, 10_000, 12_000)).toBe(2000)
	})
})

describe('pairing string', () => {
	test('round-trip incl. unicode name', () => {
		const payload = { url: 'http://203.0.113.2:8787', token: 'abc123', personId: 'p-9', name: '静🍎' }
		const formatted = formatPairingString(payload)
		expect(formatted.startsWith(PAIRING_PREFIX)).toBe(true)
		expect(parsePairingString(formatted)).toEqual(payload)
	})
	test('wrong prefix → null', () => {
		expect(parsePairingString('banana:v1:abc')).toBeNull()
	})
	test('non-base64url garbage → null', () => {
		expect(parsePairingString(`${PAIRING_PREFIX}!!!not-base64!!!`)).toBeNull()
	})
	test('valid base64url but not JSON → null', () => {
		expect(parsePairingString(`${PAIRING_PREFIX}${btoa('plain text')}`)).toBeNull()
	})
	test('missing url/token/personId → null', () => {
		const enc = (o: unknown) => PAIRING_PREFIX + btoa(JSON.stringify(o))
		expect(parsePairingString(enc({ token: 't', personId: 'p', name: 'n' }))).toBeNull()
		expect(parsePairingString(enc({ url: 'http://x', personId: 'p', name: 'n' }))).toBeNull()
		expect(parsePairingString(enc({ url: 'http://x', token: 't', name: 'n' }))).toBeNull()
	})
	test('non-http(s) schemes are rejected', () => {
		const enc = (url: string) =>
			PAIRING_PREFIX + btoa(JSON.stringify({ url, token: 't', personId: 'p', name: 'n' }))
		expect(parsePairingString(enc('javascript:alert(1)'))).toBeNull()
		expect(parsePairingString(enc('ftp://x/y'))).toBeNull()
	})
	test('http and https accepted, scheme case-insensitive', () => {
		const enc = (url: string) =>
			PAIRING_PREFIX + btoa(JSON.stringify({ url, token: 't', personId: 'p', name: 'n' }))
		expect(parsePairingString(enc('http://h:1'))?.url).toBe('http://h:1')
		expect(parsePairingString(enc('HTTPS://h'))?.url).toBe('HTTPS://h')
	})
	test('missing name decodes to empty string', () => {
		const s = PAIRING_PREFIX + btoa(JSON.stringify({ url: 'http://h', token: 't', personId: 'p' }))
		expect(parsePairingString(s)).toEqual({ url: 'http://h', token: 't', personId: 'p', name: '' })
	})
})

describe('truncateText', () => {
	test('ascii truncation', () => {
		expect(truncateText('hello world', 5)).toBe('hello')
	})
	test('shorter than max is untouched', () => {
		expect(truncateText('hi', 40)).toBe('hi')
	})
	test('emoji are truncated by code point, never split', () => {
		expect(truncateText('🍎🍏🍎', 2)).toBe('🍎🍏')
	})
})

describe('mergeMemberRoster', () => {
	test('known contacts win on names; discovered add new people; sorted by name', () => {
		expect(
			mergeMemberRoster({ p1: 'Alice' }, [
				{ personId: 'p2', name: 'Bob' },
				{ personId: 'p1', name: 'AliceX' },
			])
		).toEqual([
			{ personId: 'p1', name: 'Alice' },
			{ personId: 'p2', name: 'Bob' },
		])
	})
	test('discovered with empty name keeps empty string', () => {
		expect(mergeMemberRoster({}, [{ personId: 'p9', name: '' }])).toEqual([{ personId: 'p9', name: '' }])
	})
	test('discovered persons deduplicate by personId', () => {
		expect(
			mergeMemberRoster({}, [
				{ personId: 'p1', name: 'A' },
				{ personId: 'p1', name: 'B' },
			])
		).toEqual([{ personId: 'p1', name: 'A' }])
	})

	test('my own personId never appears in the roster, even if registered (self-paste residue)', () => {
		const known = { me1: 'Myself', p2: 'Bob' }
		const discovered = [
			{ personId: 'me1', name: 'Myself' },
			{ personId: 'p3', name: 'Cara' },
		]
		expect(mergeMemberRoster(known, discovered, 'me1')).toEqual([
			{ personId: 'p2', name: 'Bob' },
			{ personId: 'p3', name: 'Cara' },
		])
	})
})

describe('forgetContact', () => {
	function tables() {
		return {
			knownContacts: { p1: 'A', p2: 'B' } as Record<string, string>,
			shareTitleWith: { p1: true } as Record<string, boolean>,
			shareRecordsWith: { p1: true, p2: true } as Record<string, boolean>,
			copyPeerLogFrom: { p1: true } as Record<string, boolean>,
		}
	}

	test('drops the contact and resets every per-pair opt-in for them', () => {
		const t = tables()
		forgetContact(t, 'p1')
		expect(t).toEqual({
			knownContacts: { p2: 'B' },
			shareTitleWith: {},
			shareRecordsWith: { p2: true },
			copyPeerLogFrom: {},
		})
	})

	test('forgetting an unregistered personId is a no-op', () => {
		const t = tables()
		forgetContact(t, 'p9')
		expect(t).toEqual(tables())
	})
})

describe('ensureDeviceSuffix', () => {
	test('existing stored value is returned, generate never called', () => {
		const store = { getItem: () => 'stored1', setItem: () => undefined }
		let generated = 0
		expect(ensureDeviceSuffix(store, 'k', () => { generated++; return 'new' })).toBe('stored1')
		expect(generated).toBe(0)
	})
	test('missing value → generated, stored, returned', () => {
		const written: Record<string, string> = {}
		const store = {
			getItem: () => null,
			setItem: (k: string, v: string) => { written[k] = v },
		}
		expect(ensureDeviceSuffix(store, 'k', () => 'fresh1')).toBe('fresh1')
		expect(written.k).toBe('fresh1')
	})
	test('getItem throws (storage blocked) → generated value returned, no crash', () => {
		const store = {
			getItem: () => { throw new Error('blocked') },
			setItem: () => { throw new Error('blocked') },
		}
		expect(ensureDeviceSuffix(store, 'k', () => 'mem1')).toBe('mem1')
	})
	test('setItem throws (read-only storage) → generated value still returned', () => {
		const store = {
			getItem: () => null,
			setItem: () => { throw new Error('readonly') },
		}
		expect(ensureDeviceSuffix(store, 'k', () => 'mem2')).toBe('mem2')
	})
	test('empty stored string counts as missing', () => {
		const store = { getItem: () => '', setItem: () => undefined }
		expect(ensureDeviceSuffix(store, 'k', () => 'gen3')).toBe('gen3')
	})
})

describe('settled record channel (design §5.1)', () => {
	function wire(over: Partial<SettledRecordWire> = {}): SettledRecordWire {
		return { startMs: 1000, endMs: 2000, durMin: 25, status: 'done', kind: 'focus', ...over }
	}

	test('pinned channel constants', () => {
		expect(RECS_MAX).toBe(4)
		expect(WINDOW_MS).toBe(180_000)
	})

	test('recs go only to shareRecordsWith opt-ins; title opt-in stays independent; capped at 4', () => {
		const settled = [wire({ startMs: 1 }), wire({ startMs: 2 }), wire({ startMs: 3 }), wire({ startMs: 4 }), wire({ startMs: 5 })]
		const msg = buildPresenceMessage(
			baseInput({
				shareTitleWith: { a: true },
				shareRecordsWith: { b: true },
				settled,
			})
		)
		expect(msg.private?.a?.recs).toBeUndefined()
		expect(msg.private?.b?.recs).toEqual(settled.slice(0, 4))
	})

	test('no recs on the wire when nothing settled or nobody opted in', () => {
		expect(buildPresenceMessage(baseInput({ shareRecordsWith: { b: true } })).private?.b?.recs).toBeUndefined()
		expect(buildPresenceMessage(baseInput({ settled: [wire()] })).private).toBeUndefined()
	})

	test('rec titles go only to recipients also opted into title sharing (intersection rule, design §5.1)', () => {
		const titled = wire({ title: 'secret project' })
		const msg = buildPresenceMessage(
			baseInput({
				shareTitleWith: { b: true },
				shareRecordsWith: { a: true, b: true },
				settled: [titled],
			})
		)
		expect(msg.private?.a?.recs).toEqual([{ startMs: 1000, endMs: 2000, durMin: 25, status: 'done', kind: 'focus' }])
		expect(msg.private?.b?.recs).toEqual([titled])
	})

	test('recordToWire maps the engine record and drops empty optionals', () => {
		const bare: SessionRecord = {
			kind: 'focus', title: '', startMs: 1, endMs: 2, durationMinutes: 25,
			status: 'abandoned', interruptions: 0, taskPath: null, taskBlockId: null, author: '',
		}
		expect(recordToWire(bare)).toEqual({ startMs: 1, endMs: 2, durMin: 25, status: 'abandoned', kind: 'focus' })
		expect(recordToWire({ ...bare, title: 'T', interruptions: 2, author: 'jing' })).toEqual({
			startMs: 1, endMs: 2, durMin: 25, status: 'abandoned', kind: 'focus',
			interruptions: 2, author: 'jing', title: 'T',
		})
	})

	test('sanitizeSettledRecord drops malformed entries and truncates strings', () => {
		expect(sanitizeSettledRecord({ ...wire(), startMs: -5 })).toBeNull()
		expect(sanitizeSettledRecord({ ...wire(), status: 'nope' })).toBeNull()
		expect(sanitizeSettledRecord({ ...wire(), kind: 'nap' })).toBeNull()
		expect(sanitizeSettledRecord('garbage')).toBeNull()
		expect(sanitizeSettledRecord(null)).toBeNull()
		expect(sanitizeSettledRecord({ ...wire(), author: 'x'.repeat(50), title: 't'.repeat(100) }))
			.toMatchObject({ author: 'x'.repeat(NAME_MAX), title: 't'.repeat(PRIVATE_TEXT_MAX) })
	})

	test('parseRoomState keeps good recs and drops bad ones without nulling the room', () => {
		const good = wire({ startMs: 42 })
		const presence = { name: 'n', phase: 'idle', running: false, remainingMs: 0, cycleIndex: 0, today: { count: 0, minutes: 0 } }
		const memberJson = { id: 'p.d', personId: 'p', device: 'desktop', seenAt: 900, presence }
		const roomJson = { v: 1, relayNow: 1000, members: [{ ...memberJson, private: { recs: [good, { startMs: -5 }, 'garbage'] } }] }
		const room = parseRoomState(JSON.stringify(roomJson))
		expect(room?.members[0].private?.recs).toEqual([good])
		const room2 = parseRoomState(JSON.stringify({ ...roomJson, members: [{ ...memberJson, private: { recs: 'nope' } }] }))
		expect(room2?.members[0].presence.name).toBe('n')
		expect(room2?.members[0].private?.recs).toBeUndefined()
	})
})
