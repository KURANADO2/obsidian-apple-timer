import { describe, expect, test } from 'vitest'
import {
	PresenceClient,
	type PresenceClientConfig,
	type PresenceClientDeps,
	type HttpResult,
	type PresenceHttp,
} from '../src/presence/client'
import {
	buildPresenceMessage,
	splitForSealing,
	type PresenceMessage,
	type RoomState,
} from '../src/presence/protocol'
import { generateRoomKey, openPayload, sealPayload } from '../src/presence/crypto'
import type { ConnectionState } from '../src/presence/protocol'
import type { TimerSnapshot } from '../src/types'

// ---- fakes (same shape as tests/client.test.ts; crypto is REAL webcrypto) ----

class FakeClock {
	nowMs = 0
	private nextId = 1
	private timers = new Map<number, { fn: () => void; at: number }>()
	now = (): number => this.nowMs
	setTimer = (fn: () => void, ms: number): number => {
		const id = this.nextId++
		this.timers.set(id, { fn, at: this.nowMs + ms })
		return id
	}
	clearTimer = (id: number): void => { this.timers.delete(id) }
	advance(ms: number): void {
		const target = this.nowMs + ms
		for (;;) {
			let nextId: number | null = null
			let nextAt = Infinity
			for (const [id, entry] of this.timers) {
				if (entry.at <= target && (entry.at < nextAt || (entry.at === nextAt && nextId !== null && id < nextId))) {
					nextId = id
					nextAt = entry.at
				}
			}
			if (nextId === null) break
			const entry = this.timers.get(nextId)!
			this.timers.delete(nextId)
			this.nowMs = entry.at
			entry.fn()
		}
		this.nowMs = target
	}
}

class FakeHttp implements PresenceHttp {
	calls: Array<{ method: 'GET' | 'POST'; url: string; token: string; body?: string }> = []
	postImpl: () => HttpResult = () => ({ status: 200, body: '{}' })
	getImpl: () => HttpResult = () => ({ status: 200, body: '{"v":2,"relayNow":5000,"members":[]}' })
	async post(url: string, token: string, bodyText: string): Promise<HttpResult> {
		this.calls.push({ method: 'POST', url, token, body: bodyText })
		return this.postImpl()
	}
	async get(url: string, token: string): Promise<HttpResult> {
		this.calls.push({ method: 'GET', url, token })
		return this.getImpl()
	}
	posts() { return this.calls.filter((c) => c.method === 'POST') }
}

const IDLE_SNAPSHOT: TimerSnapshot = {
	phase: 'idle', running: false, endsAtMs: null, remainingMs: null,
	startedAtMs: null, cycleIndex: 0, cycleFallen: 0, title: '', anchor: null, interruptions: 0,
}
const FOCUS_SNAPSHOT: TimerSnapshot = {
	...IDLE_SNAPSHOT, phase: 'focus', running: true, endsAtMs: 900_000, title: 'deep work',
}

function config(overrides: Partial<PresenceClientConfig> = {}): PresenceClientConfig {
	return {
		relayUrl: 'http://relay:8787',
		roomToken: 'tok',
		roomKey: '',
		seatId: 'seat1',
		seatSecret: 'secret1',
		seatTicket: '1.mac',
		name: 'jing',
		broadcastMyPresence: true,
		watchPeers: true,
		pollIntervalMs: 3000,
		shareTitleWith: {},
		...overrides,
	}
}

interface Harness {
	client: PresenceClient
	clock: FakeClock
	http: FakeHttp
	rooms: RoomState[]
	conns: ConnectionState[]
	mismatches: number
	cfg: PresenceClientConfig
}

function makeHarness(cfgOverrides: Partial<PresenceClientConfig> = {}, snapshot: TimerSnapshot = IDLE_SNAPSHOT): Harness {
	const clock = new FakeClock()
	const http = new FakeHttp()
	const rooms: RoomState[] = []
	const conns: ConnectionState[] = []
	const h: Harness = { client: null as never, clock, http, rooms, conns, mismatches: 0, cfg: config(cfgOverrides) }
	const deps: PresenceClientDeps = {
		http,
		clock,
		getSnapshot: () => snapshot,
		getToday: () => ({ count: 2, minutes: 50 }),
		getConfig: () => h.cfg,
		getSync: () => ({}),
		personId: 'p1',
		deviceSuffix: 'd1',
		device: 'desktop',
		onRoom: (room) => rooms.push(room),
		onConnection: (state) => conns.push(state),
		onKeyMismatch: () => { h.mismatches++ },
	}
	h.client = new PresenceClient(deps)
	return h
}

async function flush(): Promise<void> {
	for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0))
}

/**
 * Drive the fake clock until the nth POST has been issued, then drain.
 * Real webcrypto runs on the libuv threadpool — completion latency is not
 * bounded by microtask drains, so exact-ms advancement races the async
 * tick under load. Driving by observed POST count is deterministic; exact
 * backoff delays are covered by the legacy v1 client tests.
 */
async function driveToPost(h: Harness, n: number): Promise<void> {
	for (let i = 0; i < 400 && h.http.posts().length < n; i++) {
		h.clock.advance(500)
		await flush()
	}
	await flush()
	expect(h.http.posts().length).toBe(n)
}

/** seal a peer slot's presence into a v2 room response */
async function sealedRoom(
	key: string,
	slots: Array<{ personId: string; boot: string; seq: number; msg?: PresenceMessage }>,
	relayNow = 5000,
): Promise<string> {
	const members = []
	for (const s of slots) {
		const msg = s.msg ?? buildPresenceMessage({
			personId: s.personId, deviceSuffix: 'd1', device: 'desktop', name: `name-${s.personId}`,
			snapshot: FOCUS_SNAPSHOT, nowMs: 300_000, today: { count: 1, minutes: 25 },
			shareTitleWith: {}, shareRecordsWith: {},
		})
		const { envelope, plaintext } = splitForSealing(msg, s.boot, s.seq)
		members.push({ id: envelope.id, personId: envelope.personId, device: envelope.device, seenAt: relayNow, seatId: `seat-${s.personId}`, payload: await sealPayload(key, envelope, plaintext) })
	}
	return JSON.stringify({ v: 2, relayNow, members })
}

// ---- tests ----------------------------------------------------------------

describe('v2 encrypted tick', () => {
	test('POST is envelope+ciphertext; GET decrypts to canonical v1-shaped RoomState', async () => {
		const key = generateRoomKey()
		const h = makeHarness({ roomKey: key })
		h.http.getImpl = () => ({ status: 200, body: '' }) // filled below (async seal)
		const roomBody = await sealedRoom(key, [{ personId: 'peer', boot: 'bootP', seq: 1 }])
		h.http.getImpl = () => ({ status: 200, body: roomBody })
		h.client.start()
		await driveToPost(h, 1)
		await flush()

		expect(h.http.calls.map((c) => c.method)).toEqual(['POST', 'GET'])
		expect(h.http.posts()[0].url).toBe('http://relay:8787/apple-presence/v2/presence')
		expect(h.http.calls[1].url).toBe('http://relay:8787/apple-presence/v2/room') // no me param
		const sent = JSON.parse(h.http.posts()[0].body!)
		expect(sent.v).toBe(2)
		expect(sent.id).toBe('p1.d1')
		expect(sent.personId).toBe('p1')
		expect(sent.device).toBe('desktop')
		expect('name' in sent).toBe(false)
		expect('phase' in sent).toBe(false)
		expect('payload' in sent).toBe(true)
		const opened = await openPayload(key, sent, sent.payload)
		expect(opened).not.toBeNull()
		const pt = JSON.parse(opened!)
		expect(pt.name).toBe('jing')
		expect(pt.boot).toMatch(/^[0-9a-f]{16}$/)
		expect(pt.seq).toBe(1)

		expect(h.rooms.length).toBe(1)
		expect(h.rooms[0].v).toBe(1) // canonical internal shape — downstream untouched
		expect(h.rooms[0].relayNow).toBe(5000)
		expect(h.rooms[0].members.length).toBe(1)
		const m = h.rooms[0].members[0]
		expect(m.personId).toBe('peer')
		expect(m.presence.name).toBe('name-peer')
		expect(m.presence.phase).toBe('focus')
		expect(m.presence.remainingMs).toBe(600_000)
		expect(h.conns).toEqual(['ok'])
	})
	test('seq increments per broadcast within one instance', async () => {
		const key = generateRoomKey()
		const h = makeHarness({ roomKey: key })
		h.client.start()
		await driveToPost(h, 2)
		const seqs = []
		for (const p of h.http.posts()) {
			const sent = JSON.parse(p.body!)
			const pt = JSON.parse((await openPayload(key, sent, sent.payload))!)
			seqs.push(pt.seq)
		}
		expect(seqs).toEqual([1, 2])
	})
})

describe('wrong-key aggregate detection', () => {
	test('3 consecutive ticks with undecryptable peers → failed + one Notice; recovery resets the episode', async () => {
		const key = generateRoomKey()
		const wrongKey = generateRoomKey()
		const h = makeHarness({ roomKey: key })
		// peer sealed with the WRONG key; my own slot with MY key (must not count)
		const badBody = await sealedRoom(wrongKey, [{ personId: 'peer', boot: 'bootP', seq: 1 }])
		const myMsg = buildPresenceMessage({
			personId: 'p1', deviceSuffix: 'd1', device: 'desktop', name: 'jing',
			snapshot: IDLE_SNAPSHOT, nowMs: 0, today: { count: 2, minutes: 50 }, shareTitleWith: {},
		})
		const mySplit = splitForSealing(myMsg, 'bootMe', 1)
		const myPayload = await sealPayload(key, mySplit.envelope, mySplit.plaintext)
		const withOwn = JSON.stringify({
			v: 2, relayNow: 5000,
			members: [
				...JSON.parse(badBody).members,
				{ id: 'p1.d1', personId: 'p1', device: 'desktop', seenAt: 5000, seatId: 'seat-p1', payload: myPayload },
			],
		})
		h.http.getImpl = () => ({ status: 200, body: withOwn })
		h.client.start()
		await driveToPost(h, 1) // tick 1
		expect(h.conns).toEqual(['retrying'])
		expect(h.mismatches).toBe(0)
		await driveToPost(h, 2) // tick 2
		expect(h.conns).toEqual(['retrying', 'retrying'])
		await driveToPost(h, 3) // tick 3 → verdict
		expect(h.conns).toEqual(['retrying', 'retrying', 'failed'])
		expect(h.mismatches).toBe(1)
		await driveToPost(h, 4) // tick 4 still wrong — no second Notice
		expect(h.mismatches).toBe(1)
		// recovery: peer now sealed with the right key
		const goodBody = await sealedRoom(key, [{ personId: 'peer', boot: 'bootP', seq: 2 }])
		h.http.getImpl = () => ({ status: 200, body: goodBody })
		await driveToPost(h, 5)
		expect(h.conns[h.conns.length - 1]).toBe('ok')
		expect(h.mismatches).toBe(1)
	})
	test('empty room stays ok, no mismatch', async () => {
		const h = makeHarness({ roomKey: generateRoomKey() })
		h.client.start()
		await driveToPost(h, 1)
		await flush()
		expect(h.conns).toEqual(['ok'])
		expect(h.mismatches).toBe(0)
		expect(h.rooms[0].members).toEqual([])
	})
	test('partial decrypt failure drops only that member, connection stays ok', async () => {
		const key = generateRoomKey()
		const h = makeHarness({ roomKey: key })
		const good = await sealedRoom(key, [{ personId: 'good', boot: 'b1', seq: 1 }])
		const bad = await sealedRoom(generateRoomKey(), [{ personId: 'bad', boot: 'b2', seq: 1 }])
		const mixed = JSON.stringify({
			v: 2, relayNow: 5000,
			members: [...JSON.parse(good).members, ...JSON.parse(bad).members],
		})
		h.http.getImpl = () => ({ status: 200, body: mixed })
		h.client.start()
		await driveToPost(h, 1)
		await flush()
		expect(h.conns).toEqual(['ok'])
		expect(h.mismatches).toBe(0)
		expect(h.rooms[0].members.map((m) => m.personId)).toEqual(['good'])
	})
})

describe('failure discipline', () => {
	test('invalid room key: seal throws → tick fails, NOTHING is sent, no plaintext fallback', async () => {
		const h = makeHarness({ roomKey: '!!!not-a-key' })
		h.client.start()
		h.clock.advance(0)
		await flush()
		await flush()
		expect(h.http.calls.length).toBe(0)
		expect(h.conns).toEqual(['retrying'])
	})
	test('replay guard integration: same-boot regression dropped, re-served equal seq kept, new boot accepted', async () => {
		const key = generateRoomKey()
		const h = makeHarness({ roomKey: key })
		const bodies = [
			await sealedRoom(key, [{ personId: 'peer', boot: 'bootA', seq: 50 }]),
			await sealedRoom(key, [{ personId: 'peer', boot: 'bootA', seq: 50 }]), // relay re-serves the last slot — must NOT vanish
			await sealedRoom(key, [{ personId: 'peer', boot: 'bootA', seq: 49 }]), // strict regression → replay, dropped
			await sealedRoom(key, [{ personId: 'peer', boot: 'bootB', seq: 0 }]),
		]
		let i = 0
		h.http.getImpl = () => ({ status: 200, body: bodies[Math.min(i++, bodies.length - 1)] })
		h.client.start()
		await driveToPost(h, 1)
		await driveToPost(h, 2)
		await driveToPost(h, 3)
		await driveToPost(h, 4)
		expect(h.rooms.map((r) => r.members.length)).toEqual([1, 1, 0, 1])
		expect(h.conns).toEqual(['ok', 'ok', 'ok', 'ok'])
	})
})