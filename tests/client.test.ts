import { describe, expect, test } from 'vitest'
import {
	PresenceClient,
	type PresenceClientConfig,
	type PresenceClientDeps,
	type HttpResult,
	type PresenceHttp,
} from '../src/presence/client'
import { buildPresenceMessage, splitForSealing, type ConnectionState, type RoomState, type SettledRecordWire } from '../src/presence/protocol'
import { generateRoomKey, openPayload, sealPayload } from '../src/presence/crypto'
import type { TimerSnapshot } from '../src/types'

// Encrypted-only era (room-ux design 2026-12-24): the loop is always v2. These
// tests pin the GENERIC loop behavior (cadence, backoff, timeout, sequence guard,
// switches, stop, carry window, sync outbound) on top of the v2 wire.

const KEY = generateRoomKey()

// ---- fakes ----------------------------------------------------------------

class FakeClock {
	nowMs = 0
	private nextId = 1
	private timers = new Map<number, { fn: () => void; at: number }>()
	now = (): number => this.nowMs
	setTimer = (fn: () => void, ms: number): number => { const id = this.nextId++; this.timers.set(id, { fn, at: this.nowMs + ms }); return id }
	clearTimer = (id: number): void => { this.timers.delete(id) }
	advance(ms: number): void {
		const target = this.nowMs + ms
		for (;;) {
			let nextId: number | null = null, nextAt = Infinity
			for (const [id, entry] of this.timers) if (entry.at <= target && (entry.at < nextAt || (entry.at === nextAt && nextId !== null && id < nextId))) { nextId = id; nextAt = entry.at }
			if (nextId === null) break
			const entry = this.timers.get(nextId)!; this.timers.delete(nextId); this.nowMs = entry.at; entry.fn()
		}
		this.nowMs = target
	}
	pendingTimerCount(): number { return this.timers.size }
}

interface HttpCall { method: 'GET' | 'POST'; url: string; token: string; body?: string }
interface Deferred { promise: Promise<HttpResult>; resolve: (r: HttpResult) => void }
function deferred(): Deferred { let resolve!: (r: HttpResult) => void; const promise = new Promise<HttpResult>((res) => { resolve = res }); return { promise, resolve } }

class FakeHttp implements PresenceHttp {
	calls: HttpCall[] = []
	postImpl: () => Promise<HttpResult> | HttpResult = () => ({ status: 200, body: '{}' })
	getImpl: () => Promise<HttpResult> | HttpResult = () => ({ status: 200, body: ROOM_A_BODY })
	async post(url: string, token: string, bodyText: string): Promise<HttpResult> { this.calls.push({ method: 'POST', url, token, body: bodyText }); return this.postImpl() }
	async get(url: string, token: string): Promise<HttpResult> { this.calls.push({ method: 'GET', url, token }); return this.getImpl() }
	posts(): HttpCall[] { return this.calls.filter((c) => c.method === 'POST') }
	gets(): HttpCall[] { return this.calls.filter((c) => c.method === 'GET') }
}

const IDLE_SNAPSHOT: TimerSnapshot = {
	phase: 'idle', running: false, endsAtMs: null, remainingMs: null,
	startedAtMs: null, cycleIndex: 0, cycleFallen: 0, title: '', anchor: null, interruptions: 0,
}

/** seal one idle peer into a v2 room wire body; the canonical decrypted shape is ROOM_A/B */
async function sealPeerRoom(relayNow: number): Promise<string> {
	const msg = buildPresenceMessage({
		personId: 'peer', deviceSuffix: 'd1', device: 'desktop', name: 'Peer',
		snapshot: IDLE_SNAPSHOT, nowMs: relayNow, today: { count: 0, minutes: 0 }, shareTitleWith: {},
	})
	const { envelope, plaintext } = splitForSealing(msg, 'bootPeer', 1)
	const payload = await sealPayload(KEY, envelope, plaintext)
	return JSON.stringify({ v: 2, relayNow, members: [{ id: 'peer.d1', personId: 'peer', device: 'desktop', seenAt: relayNow, seatId: 'seat-peer', payload }] })
}
const ROOM_A_BODY = await sealPeerRoom(5000)
const ROOM_B_BODY = await sealPeerRoom(9000)

/** what onRoom receives after decryption — canonical v1-shaped RoomState (downstream untouched) */
const ROOM_A: RoomState = {
	v: 1, relayNow: 5000,
	members: [{ id: 'peer.d1', personId: 'peer', device: 'desktop', seenAt: 5000, presence: { name: 'Peer', phase: 'idle', running: false, remainingMs: 0, cycleIndex: 0, today: { count: 0, minutes: 0 } } }],
}
const ROOM_B: RoomState = { ...ROOM_A, relayNow: 9000, members: [{ ...ROOM_A.members[0], seenAt: 9000 }] }

function baseConfig(overrides: Partial<PresenceClientConfig> = {}): PresenceClientConfig {
	return {
		relayUrl: 'http://relay:8787', roomToken: 'tok', roomKey: KEY,
		seatId: 'seat1', seatSecret: 'secret1', seatTicket: '1.mac',
		name: 'jing', broadcastMyPresence: true, watchPeers: true, pollIntervalMs: 3000, shareTitleWith: {}, ...overrides,
	}
}

interface Harness { client: PresenceClient; clock: FakeClock; http: FakeHttp; rooms: RoomState[]; conns: ConnectionState[]; config: PresenceClientConfig }

function makeHarness(configOverrides: Partial<PresenceClientConfig> = {}, depsOverrides: Partial<PresenceClientDeps> = {}): Harness {
	const clock = new FakeClock(), http = new FakeHttp()
	const rooms: RoomState[] = [], conns: ConnectionState[] = []
	const config = baseConfig(configOverrides)
	const deps: PresenceClientDeps = {
		http, clock, getSnapshot: () => IDLE_SNAPSHOT, getToday: () => ({ count: 2, minutes: 50 }),
		getConfig: () => config, getSync: () => ({}), personId: 'p1', deviceSuffix: 'd1', device: 'desktop',
		onRoom: (room) => rooms.push(room), onConnection: (state) => conns.push(state), ...depsOverrides,
	}
	return { client: new PresenceClient(deps), clock, http, rooms, conns, config }
}

async function flush(): Promise<void> { await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)) }

/** open the last POST's ciphertext → plaintext JSON (carry-window / sync assertions) */
async function lastPostPlaintext(h: Harness): Promise<Record<string, any>> {
	const posts = h.http.posts()
	const env = JSON.parse(posts[posts.length - 1].body!)
	const pt = await openPayload(KEY, env, env.payload)
	return JSON.parse(pt!)
}

// ---- tests ----------------------------------------------------------------

describe('normal loop', () => {
	test('start → immediate tick POSTs then GETs, reports ok, reschedules at poll interval', async () => {
		const h = makeHarness()
		h.client.start()
		h.clock.advance(0)
		await flush()
		expect(h.http.calls.map((c) => c.method)).toEqual(['POST', 'GET'])
		expect(h.http.calls[0].url).toBe('http://relay:8787/apple-presence/v2/presence')
		expect(h.http.calls[1].url).toBe('http://relay:8787/apple-presence/v2/room')
		expect(h.http.calls[0].token).toBe('tok')
		const env = JSON.parse(h.http.posts()[0].body!)
		expect(env.id).toBe('p1.d1')
		expect(env.personId).toBe('p1')
		const pt = await lastPostPlaintext(h)
		expect(pt.name).toBe('jing')
		expect(pt.today).toEqual({ count: 2, minutes: 50 })
		expect(h.rooms).toEqual([ROOM_A])
		expect(h.conns).toEqual(['ok'])
		h.clock.advance(3000)
		await flush()
		expect(h.http.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'POST', 'GET'])
		expect(h.rooms).toHaveLength(2)
	})
})

describe('engine-event debounce', () => {
	test('bursts collapse into one immediate tick 250ms later, which re-anchors the schedule', async () => {
		const h = makeHarness()
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.calls).toHaveLength(2)
		h.client.notifyEngineEvent(); h.client.notifyEngineEvent(); h.client.notifyEngineEvent()
		h.clock.advance(249); await flush()
		expect(h.http.calls).toHaveLength(2)
		h.clock.advance(1); await flush()
		expect(h.http.calls).toHaveLength(4)
		h.clock.advance(2999); await flush()
		expect(h.http.calls).toHaveLength(4)
		h.clock.advance(1); await flush()
		expect(h.http.calls).toHaveLength(6)
	})
})

describe('exponential backoff', () => {
	test('3s → 6s → 12s → 24s → 30s cap; success resets to 3s; states retrying/retrying/failed…/ok', async () => {
		const h = makeHarness()
		h.http.postImpl = () => ({ status: 0, body: '' })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.posts()).toHaveLength(1)
		expect(h.conns[h.conns.length - 1]).toBe('retrying')
		h.clock.advance(2999); await flush()
		expect(h.http.posts()).toHaveLength(1)
		h.clock.advance(1); await flush()
		expect(h.http.posts()).toHaveLength(2)
		expect(h.conns[h.conns.length - 1]).toBe('retrying')
		h.clock.advance(6000); await flush()
		expect(h.http.posts()).toHaveLength(3)
		expect(h.conns[h.conns.length - 1]).toBe('failed')
		h.clock.advance(12000); await flush()
		expect(h.http.posts()).toHaveLength(4)
		h.clock.advance(24000); await flush()
		expect(h.http.posts()).toHaveLength(5)
		h.clock.advance(29999); await flush()
		expect(h.http.posts()).toHaveLength(5)
		h.clock.advance(1); await flush()
		expect(h.http.posts()).toHaveLength(6)
		h.http.postImpl = () => ({ status: 200, body: '{}' })
		h.clock.advance(30000); await flush()
		expect(h.http.posts()).toHaveLength(7)
		expect(h.conns[h.conns.length - 1]).toBe('ok')
		h.clock.advance(3000); await flush()
		expect(h.http.posts()).toHaveLength(8)
	})
})

describe('timeout race', () => {
	test('a hanging GET resolves as failure after 5s and enters backoff', async () => {
		const h = makeHarness()
		h.http.getImpl = () => new Promise<HttpResult>(() => { /* never resolves */ })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.gets()).toHaveLength(1)
		h.clock.advance(4999); await flush()
		expect(h.conns).toEqual([])
		h.clock.advance(1); await flush()
		expect(h.conns[h.conns.length - 1]).toBe('retrying')
		h.clock.advance(2999); await flush()
		expect(h.http.gets()).toHaveLength(1)
		h.clock.advance(1); await flush()
		expect(h.http.gets()).toHaveLength(2)
	})
})

describe('sequence guard (Review Focus 2)', () => {
	test('a superseded tick’s late response never reaches onRoom or the scheduler', async () => {
		const h = makeHarness()
		const pending: Deferred[] = []
		h.http.getImpl = () => { const d = deferred(); pending.push(d); return d.promise }
		h.client.start()
		h.clock.advance(0); await flush()
		h.client.notifyEngineEvent()
		h.clock.advance(250); await flush()
		expect(pending).toHaveLength(2)
		pending[1].resolve({ status: 200, body: ROOM_B_BODY })
		await flush()
		expect(h.rooms).toEqual([ROOM_B])
		pending[0].resolve({ status: 200, body: ROOM_A_BODY })
		await flush()
		expect(h.rooms).toEqual([ROOM_B])
		const connsAfterLate = [...h.conns]
		const getsAfterLate = h.http.gets().length
		h.clock.advance(1000); await flush()
		expect(h.conns).toEqual(connsAfterLate)
		expect(h.http.gets()).toHaveLength(getsAfterLate)
	})
})

describe('loop survival', () => {
	test('an exception from an injected callback counts as a tick failure — the loop lives on', async () => {
		let boom = true
		const h = makeHarness({}, {
			onRoom: (room) => { if (boom) { boom = false; throw new Error('render exploded') } h.rooms.push(room) },
		})
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.conns[h.conns.length - 1]).toBe('retrying')
		expect(h.rooms).toEqual([])
		h.clock.advance(3000); await flush()
		expect(h.rooms).toEqual([ROOM_A])
		expect(h.conns[h.conns.length - 1]).toBe('ok')
	})
})

describe('switch independence', () => {
	test('a failed POST must not suppress the GET (watch works while broadcast fails)', async () => {
		const h = makeHarness()
		h.http.postImpl = () => ({ status: 0, body: '' })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.gets()).toHaveLength(1)
		expect(h.rooms).toEqual([ROOM_A])
		expect(h.conns[h.conns.length - 1]).toBe('retrying')
	})
})

describe('switch matrix', () => {
	test('broadcast off → GET only', async () => {
		const h = makeHarness({ broadcastMyPresence: false })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.posts()).toHaveLength(0)
		expect(h.http.gets()).toHaveLength(1)
		expect(h.conns).toEqual(['ok'])
	})
	test('watch off → POST only', async () => {
		const h = makeHarness({ watchPeers: false })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.posts()).toHaveLength(1)
		expect(h.http.gets()).toHaveLength(0)
		expect(h.conns).toEqual(['ok'])
	})
	test('both off → zero requests, still ok and still ticking', async () => {
		const h = makeHarness({ broadcastMyPresence: false, watchPeers: false })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.calls).toHaveLength(0)
		expect(h.conns).toEqual(['ok'])
		h.clock.advance(3000); await flush()
		expect(h.http.calls).toHaveLength(0)
		expect(h.conns).toEqual(['ok', 'ok'])
	})
})

describe('stop', () => {
	test('no further ticks; an in-flight response is dropped', async () => {
		const h = makeHarness()
		const pending: Deferred[] = []
		h.http.getImpl = () => { const d = deferred(); pending.push(d); return d.promise }
		h.client.start()
		h.clock.advance(0); await flush()
		h.client.stop()
		pending[0].resolve({ status: 200, body: ROOM_A_BODY })
		await flush()
		expect(h.rooms).toEqual([])
		h.clock.advance(100000); await flush()
		expect(h.http.posts()).toHaveLength(1)
		expect(h.clock.pendingTimerCount()).toBe(0)
	})
	test('notifyEngineEvent after stop does nothing', async () => {
		const h = makeHarness()
		h.client.start()
		h.clock.advance(0); await flush()
		h.client.stop()
		h.client.notifyEngineEvent()
		h.clock.advance(1000); await flush()
		expect(h.http.calls).toHaveLength(2)
	})
})

describe('URL joining (Review Focus 4)', () => {
	test('trailing slash is stripped; v2 room has no me param', async () => {
		const h = makeHarness({ relayUrl: 'http://relay:8787/' }, { personId: 'a&b' })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.posts()[0].url).toBe('http://relay:8787/apple-presence/v2/presence')
		expect(h.http.gets()[0].url).toBe('http://relay:8787/apple-presence/v2/room')
	})
})

describe('invalid configuration', () => {
	test('empty relayUrl → zero requests, failed state, loop stays alive', async () => {
		const h = makeHarness({ relayUrl: '' })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.calls).toHaveLength(0)
		expect(h.conns).toEqual(['failed'])
		h.clock.advance(3000); await flush()
		expect(h.http.calls).toHaveLength(0)
		expect(h.conns).toEqual(['failed', 'failed'])
	})
	test('empty roomToken → zero requests, failed state', async () => {
		const h = makeHarness({ roomToken: '' })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.http.calls).toHaveLength(0)
		expect(h.conns).toEqual(['failed'])
	})
	test('GET 200 with a malformed body counts as failure', async () => {
		const h = makeHarness()
		h.http.getImpl = () => ({ status: 200, body: 'not json' })
		h.client.start()
		h.clock.advance(0); await flush()
		expect(h.rooms).toEqual([])
		expect(h.conns).toEqual(['retrying'])
	})
})

describe('settled record carry window (design §5.2)', () => {
	function wire(startMs: number): SettledRecordWire { return { startMs, endMs: startMs + 1000, durMin: 25, status: 'done', kind: 'focus' } }
	async function lastPostRecs(h: Harness): Promise<SettledRecordWire[] | undefined> { return (await lastPostPlaintext(h)).private?.peer?.recs }

	test('records ride broadcasts inside the window, newest first', async () => {
		const h = makeHarness({ shareRecordsWith: { peer: true } })
		h.client.start()
		h.clock.advance(0); await flush()
		h.client.noteSettledRecord(wire(1))
		h.clock.advance(60_000); await flush()
		h.client.noteSettledRecord(wire(2))
		h.clock.advance(3000); await flush()
		expect(await lastPostRecs(h)).toEqual([wire(2), wire(1)])
	})
	test('records expire once past WINDOW_MS', async () => {
		const h = makeHarness({ shareRecordsWith: { peer: true } })
		h.client.start()
		h.clock.advance(0); await flush()
		h.client.noteSettledRecord(wire(1))
		h.clock.advance(181_000); await flush()
		h.clock.advance(3000); await flush()
		expect(await lastPostRecs(h)).toBeUndefined()
	})
	test('buffer caps at 4 entries, evicting the oldest', async () => {
		const h = makeHarness({ shareRecordsWith: { peer: true } })
		h.client.start()
		h.clock.advance(0); await flush()
		for (const n of [1, 2, 3, 4, 5]) h.client.noteSettledRecord(wire(n))
		h.clock.advance(3000); await flush()
		expect(await lastPostRecs(h)).toEqual([wire(5), wire(4), wire(3), wire(2)])
	})
	test('title-only opt-in never receives recs', async () => {
		const h = makeHarness({ shareTitleWith: { peer: true } })
		h.client.start()
		h.clock.advance(0); await flush()
		h.client.noteSettledRecord(wire(1))
		h.clock.advance(3000); await flush()
		expect(await lastPostRecs(h)).toBeUndefined()
	})
})

describe('sync-focus OutboundSync riding broadcasts (design 2026-12-18 §8.4)', () => {
	const INVITE = { id: 'p1-1', startAtMs: 305_000, focusMs: 1_500_000 }
	test('getSync fields ride the POST plaintext', async () => {
		const h = makeHarness({}, { getSync: () => ({ invite: INVITE, joined: 'p2-1', synced: 'p3-1' }) })
		h.client.start()
		h.clock.advance(0); await flush()
		const pt = await lastPostPlaintext(h)
		expect(pt.invite).toEqual(INVITE)
		expect(pt.joined).toBe('p2-1')
		expect(pt.synced).toBe('p3-1')
	})
	test('empty getSync keeps the old message shape', async () => {
		const h = makeHarness({}, { getSync: () => ({}) })
		h.client.start()
		h.clock.advance(0); await flush()
		const pt = await lastPostPlaintext(h)
		expect('invite' in pt).toBe(false)
		expect('joined' in pt).toBe(false)
		expect('synced' in pt).toBe(false)
	})
	test('getSync is read fresh on every tick', async () => {
		let sync: { joined?: string } = {}
		const h = makeHarness({}, { getSync: () => sync })
		h.client.start()
		h.clock.advance(0); await flush()
		expect((await lastPostPlaintext(h)).joined).toBeUndefined()
		sync = { joined: 'p2-1' }
		h.clock.advance(3000); await flush()
		const posts = h.http.posts()
		const env = JSON.parse(posts[1].body!)
		const pt = JSON.parse((await openPayload(KEY, env, env.payload))!)
		expect(pt.joined).toBe('p2-1')
	})
})