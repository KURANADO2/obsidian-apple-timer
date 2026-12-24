import { describe, expect, test } from 'vitest'
import { PresenceClient, type PresenceClientConfig, type PresenceClientDeps, type HttpResult, type PresenceHttp, type SeatCredentials, httpResultFromError } from '../src/presence/client'
import { type ConnectionState } from '../src/presence/protocol'
import { buildPresenceMessage, splitForSealing } from '../src/presence/protocol'
import { generateRoomKey, sealPayload } from '../src/presence/crypto'
import type { TimerSnapshot } from '../src/types'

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
			for (const [id, e] of this.timers) if (e.at <= target && (e.at < nextAt || (e.at === nextAt && nextId !== null && id < nextId))) { nextId = id; nextAt = e.at }
			if (nextId === null) break
			const e = this.timers.get(nextId)!; this.timers.delete(nextId); this.nowMs = e.at; e.fn()
		}
		this.nowMs = target
	}
}

class FakeHttp implements PresenceHttp {
	calls: Array<{ method: 'GET' | 'POST'; url: string; seat?: SeatCredentials }> = []
	postImpl: () => HttpResult = () => ({ status: 200, body: '{}' })
	getImpl: () => HttpResult = () => ({ status: 200, body: '{"v":2,"relayNow":5000,"members":[]}' })
	async post(url: string, _token: string, _body: string, seat?: SeatCredentials): Promise<HttpResult> { this.calls.push({ method: 'POST', url, seat }); return this.postImpl() }
	async get(url: string, _token: string, seat?: SeatCredentials): Promise<HttpResult> { this.calls.push({ method: 'GET', url, seat }); return this.getImpl() }
	posts() { return this.calls.filter((c) => c.method === 'POST') }
}

const IDLE: TimerSnapshot = { phase: 'idle', running: false, endsAtMs: null, remainingMs: null, startedAtMs: null, cycleIndex: 0, cycleFallen: 0, title: '', anchor: null, interruptions: 0 }

function config(over: Partial<PresenceClientConfig> = {}): PresenceClientConfig {
	return {
		relayUrl: 'http://relay:8787', roomToken: 'tok', roomKey: generateRoomKey(),
		seatId: 'seat1', seatSecret: 'secret1', seatTicket: '1.mac',
		name: 'jing', broadcastMyPresence: true, watchPeers: true, pollIntervalMs: 3000, shareTitleWith: {}, ...over,
	}
}

function makeHarness(cfgOver: Partial<PresenceClientConfig> = {}) {
	const clock = new FakeClock(), http = new FakeHttp()
	const conns: ConnectionState[] = []
	const rooms: Array<{ members: unknown[] }> = []
	const h = { clock, http, conns, rooms, removed: 0, invalid: 0, legacy: 0, cfg: config(cfgOver), client: null as unknown as PresenceClient }
	const deps: PresenceClientDeps = {
		http, clock, getSnapshot: () => IDLE, getToday: () => ({ count: 0, minutes: 0 }),
		getConfig: () => h.cfg, getSync: () => ({}), personId: 'p1', deviceSuffix: 'd1', device: 'desktop',
		onRoom: (room) => { rooms.push({ members: room.members }) }, onConnection: (s) => conns.push(s),
		onRemoved: () => { h.removed++ }, onInvalidSeat: () => { h.invalid++ }, onLegacyRelay: () => { h.legacy++ },
	}
	h.client = new PresenceClient(deps)
	return h
}

async function flush() { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }
async function driveToPost(h: ReturnType<typeof makeHarness>, n: number) {
	for (let i = 0; i < 400 && h.http.posts().length < n; i++) { h.clock.advance(500); await flush() }
	await flush()
}

describe('seat credentials on the wire', () => {
	test('POST and GET carry the seat credential; URLs are always v2', async () => {
		const h = makeHarness()
		h.client.start()
		await driveToPost(h, 1)
		expect(h.http.calls.map((c) => c.method)).toEqual(['POST', 'GET'])
		expect(h.http.calls[0].url).toBe('http://relay:8787/apple-presence/v2/presence')
		expect(h.http.calls[1].url).toBe('http://relay:8787/apple-presence/v2/room')
		for (const c of h.http.calls) expect(c.seat).toEqual({ seatId: 'seat1', seatSecret: 'secret1', ticket: '1.mac' })
	})
})

describe('403 split and long backoff', () => {
	test('403 revoked → onRemoved once + failed + next tick at BACKOFF_CAP (not poll interval)', async () => {
		const h = makeHarness()
		h.http.postImpl = () => ({ status: 403, body: '{"error":"revoked"}' })
		h.http.getImpl = () => ({ status: 403, body: '{"error":"revoked"}' })
		h.client.start()
		await driveToPost(h, 1)
		expect(h.removed).toBe(1)
		expect(h.invalid).toBe(0)
		expect(h.conns).toEqual(['failed'])
		// advancing one poll interval must NOT fire a second POST (long backoff)
		h.clock.advance(3000); await flush()
		expect(h.http.posts().length).toBe(1)
		// advancing to the 30s cap fires the retry
		h.clock.advance(30000); await flush()
		expect(h.http.posts().length).toBe(2)
		expect(h.removed).toBe(1) // once per episode
	})
	test('403 banned → onRemoved', async () => {
		const h = makeHarness()
		h.http.postImpl = () => ({ status: 403, body: '{"error":"banned"}' })
		h.http.getImpl = () => ({ status: 200, body: '{"v":2,"relayNow":5000,"members":[]}' })
		h.client.start()
		await driveToPost(h, 1)
		expect(h.removed).toBe(1)
	})
	test('empty 403 → onInvalidSeat, NOT onRemoved', async () => {
		const h = makeHarness()
		h.http.postImpl = () => ({ status: 403, body: '' })
		h.http.getImpl = () => ({ status: 403, body: '' })
		h.client.start()
		await driveToPost(h, 1)
		expect(h.invalid).toBe(1)
		expect(h.removed).toBe(0)
		expect(h.conns).toEqual(['failed'])
	})
	test('recovery resets the episode: a later 403 fires the Notice again', async () => {
		const h = makeHarness()
		h.http.postImpl = () => ({ status: 403, body: '{"error":"revoked"}' })
		h.http.getImpl = () => ({ status: 403, body: '{"error":"revoked"}' })
		h.client.start()
		await driveToPost(h, 1)
		expect(h.removed).toBe(1)
		// recover
		h.http.postImpl = () => ({ status: 200, body: '{}' })
		h.http.getImpl = () => ({ status: 200, body: '{"v":2,"relayNow":5000,"members":[]}' })
		h.clock.advance(30000); await flush()
		expect(h.conns[h.conns.length - 1]).toBe('ok')
		// kicked again
		h.http.postImpl = () => ({ status: 403, body: '{"error":"revoked"}' })
		h.http.getImpl = () => ({ status: 403, body: '{"error":"revoked"}' })
		h.clock.advance(3000); await flush()
		expect(h.removed).toBe(2)
	})
})

describe('legacy relay guidance', () => {
	test('200 v2 room without seatId → onLegacyRelay + failed', async () => {
		const h = makeHarness()
		h.http.getImpl = () => ({ status: 200, body: JSON.stringify({ v: 2, relayNow: 5000, members: [{ id: 'peer.d1', personId: 'peer', device: 'desktop', seenAt: 5000, payload: 'AAAA' }] }) })
		h.client.start()
		await driveToPost(h, 1)
		expect(h.legacy).toBe(1)
		expect(h.conns).toEqual(['failed'])
	})
})

describe('misconfiguration', () => {
	test('empty roomKey → failed, zero network requests', async () => {
		const h = makeHarness({ roomKey: '' })
		h.client.start()
		h.clock.advance(0); await flush(); await flush()
		expect(h.http.calls.length).toBe(0)
		expect(h.conns).toEqual(['failed'])
	})
})

describe('httpResultFromError (requestUrl throws on non-2xx, body unavailable)', () => {
	test('403 with X-Seat-Error header reconstructs the revoked/banned body', () => {
		expect(httpResultFromError({ status: 403, headers: { 'x-seat-error': 'revoked' } })).toEqual({ status: 403, body: '{"error":"revoked"}' })
		expect(httpResultFromError({ status: 403, headers: { 'x-seat-error': 'banned' } })).toEqual({ status: 403, body: '{"error":"banned"}' })
	})
	test('403 without the header stays an empty body (silent credential failure)', () => {
		expect(httpResultFromError({ status: 403, headers: {} })).toEqual({ status: 403, body: '' })
	})
	test('other non-2xx statuses are preserved; a bare throw normalizes to status 0', () => {
		expect(httpResultFromError({ status: 404, headers: {} })).toEqual({ status: 404, body: '' })
		expect(httpResultFromError(new Error('network down'))).toEqual({ status: 0, body: '' })
		expect(httpResultFromError(null)).toEqual({ status: 0, body: '' })
	})
})

describe('credential 403 clears the room view (a removed member must not see stale peers)', () => {
	async function peerRoom(key: string): Promise<string> {
		const msg = buildPresenceMessage({ personId: 'peer', deviceSuffix: 'd1', device: 'desktop', name: 'Peer', snapshot: IDLE, nowMs: 0, today: { count: 0, minutes: 0 }, shareTitleWith: {} })
		const { envelope, plaintext } = splitForSealing(msg, 'bootPeer', 1)
		const payload = await sealPayload(key, envelope, plaintext)
		return JSON.stringify({ v: 2, relayNow: 5000, members: [{ id: 'peer.d1', personId: 'peer', device: 'desktop', seenAt: 5000, seatId: 'seat-peer', payload }] })
	}

	test('403 revoked emits an empty room so the panel clears', async () => {
		const h = makeHarness()
		h.http.postImpl = () => ({ status: 403, body: '{"error":"revoked"}' })
		h.http.getImpl = () => ({ status: 403, body: '{"error":"revoked"}' })
		h.client.start()
		await driveToPost(h, 1)
		expect(h.rooms.some((r) => r.members.length === 0)).toBe(true)
	})
	test('empty 403 (invalid credential) also clears the room', async () => {
		const h = makeHarness()
		h.http.postImpl = () => ({ status: 403, body: '' })
		h.http.getImpl = () => ({ status: 403, body: '' })
		h.client.start()
		await driveToPost(h, 1)
		expect(h.rooms.some((r) => r.members.length === 0)).toBe(true)
	})
	test('transient network failure does NOT clear the room (peers grey out, not vanish)', async () => {
		const h = makeHarness()
		const body = await peerRoom(h.cfg.roomKey)
		let n = 0
		h.http.getImpl = () => (++n <= 1 ? { status: 200, body } : { status: 0, body: '' })
		h.client.start()
		await driveToPost(h, 2)
		expect(h.rooms.length).toBe(1)
		expect(h.rooms[0].members.length).toBe(1)
	})
})