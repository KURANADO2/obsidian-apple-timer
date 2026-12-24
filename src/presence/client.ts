import type { TimerSnapshot } from '../types'
import type { ConnectionState, DeviceKind, OutboundSync, RoomMember, RoomState, RoomStateV2, SettledRecordWire, TodayStatsWire } from './protocol'
import { BACKOFF_CAP_MS, DEBOUNCE_MS, RECS_MAX, REQUEST_TIMEOUT_MS, WINDOW_MS, assembleMemberV2, buildPresenceMessage, isLegacyV2Room, parseRoomStateV2, splitForSealing } from './protocol'
import { openPayload, randomBootId, sealPayload } from './crypto'
import { ReplayGuard } from './replayGuard'

/** consecutive undecryptable-peer ticks before the wrong-key verdict (design §6.2) */
const WRONG_KEY_TICKS = 3

/** seat credential sent as X-Seat-* headers on every room request (room-ux spec §6.2) */
export interface SeatCredentials {
	seatId: string
	seatSecret: string
	ticket: string
}

/**
 * PresenceClient — the polling loop (design §8.8 / §9.4). Quasi-pure: every
 * side effect (HTTP, clock, timers) arrives through injected seams, so this
 * file has ZERO obsidian imports and the whole loop is vitest-testable.
 *
 * Loop shape (one tick):
 *   POST my presence (if broadcasting) → GET the room (if watching) → bookkeeping
 * The next tick is scheduled when this one SETTLES (each request is bounded by
 * a 5s race timeout), except engine events, which cancel the pending schedule
 * and fire an immediate debounced tick — that can overlap an in-flight one,
 * and the monotonic sequence number makes the older tick's late results inert.
 */

export interface HttpResult {
	/** 0 = network-level failure or timeout (normalized by the adapter) */
	status: number
	body: string
}

/**
 * Normalize a thrown requestUrl error into an HttpResult. Obsidian's requestUrl
 * THROWS on non-2xx and the error carries `status` + `headers` but NOT the body.
 * The relay mirrors the 403 revoked/banned marker into an `X-Seat-Error` header
 * (room-ux spec §6.2 body contract stays for fetch clients), so reconstruct the
 * body from that header here; other statuses pass through with an empty body.
 */
export function httpResultFromError(e: unknown): HttpResult {
	const err = e as { status?: unknown; headers?: Record<string, string>; text?: unknown } | null
	const status = typeof err?.status === 'number' ? err.status : 0
	const seatError = err?.headers?.['x-seat-error']
	if (seatError === 'revoked' || seatError === 'banned') return { status, body: JSON.stringify({ error: seatError }) }
	return { status, body: typeof err?.text === 'string' ? err.text : '' }
}

export interface PresenceHttp {
	post(url: string, token: string, bodyText: string, seat?: SeatCredentials): Promise<HttpResult>
	get(url: string, token: string, seat?: SeatCredentials): Promise<HttpResult>
}

export interface PresenceClock {
	now(): number
	setTimer(fn: () => void, ms: number): number
	clearTimer(id: number): void
}

export interface PresenceClientConfig {
	relayUrl: string
	roomToken: string
	/** base64url 32-byte room key — required (encrypted-only, room-ux spec); empty = misconfigured */
	roomKey: string
	/** seat credential (room-ux spec §6.1) — sent as X-Seat-* headers */
	seatId: string
	seatSecret: string
	seatTicket: string
	name: string
	broadcastMyPresence: boolean
	watchPeers: boolean
	pollIntervalMs: number
	shareTitleWith: Record<string, boolean>
	/** per-pair opt-in for the settled-record channel (design §5.1); optional so
	 *  configs built before the wiring task lands still typecheck (absent = none) */
	shareRecordsWith?: Record<string, boolean>
}

export interface PresenceClientDeps {
	http: PresenceHttp
	clock: PresenceClock
	getSnapshot(): TimerSnapshot
	getToday(): TodayStatsWire
	/** read fresh on every tick */
	getConfig(): PresenceClientConfig
	/** sync-focus outbound (invite/joined/synced), read fresh on every tick */
	getSync(): OutboundSync
	personId: string
	deviceSuffix: string
	device: DeviceKind
	onRoom(room: RoomState): void
	onConnection(state: ConnectionState): void
	/** wrong-key aggregate fired (3 consecutive ticks with undecryptable peers) — once per episode; glue shows the Notice */
	onKeyMismatch?: () => void
	/** 403 revoked/banned — kicked from the room; once per episode (room-ux spec §6.5) */
	onRemoved?: () => void
	/** empty 403 — seat credential invalid/expired, NOT a kick; once per episode (room-ux spec §6.2) */
	onInvalidSeat?: () => void
	/** 200 v2 room without seatId — pre-seat relay; once per episode (room-ux spec §6.6) */
	onLegacyRelay?: () => void
}

export class PresenceClient {
	private deps: PresenceClientDeps
	private started = false
	private stopped = false
	/** monotonic tick id — a tick whose id is no longer current is inert */
	private seq = 0
	private consecutiveFailures = 0
	private nextTimerId: number | null = null
	private debounceTimerId: number | null = null
	/** carry-window buffer of settled records, oldest first (design §5.2) */
	private settled: Array<{ rec: SettledRecordWire; atMs: number }> = []
	// ---- E2E v2 state (design 2026-12-23 §6.1/§6.6) ----
	/** boot regenerates per instance — settings hot restarts included; seq resets with it */
	private boot = randomBootId()
	private broadcastSeq = 0
	private guard = new ReplayGuard()
	/** consecutive ticks with peer slots present but zero decryptable (pre-guard: a replay is not a wrong key) */
	private wrongKeyTicks = 0
	private mismatchFired = false
	/** once-per-episode flags for the seat-era guidance Notices (reset on a clean tick) */
	private removedFired = false
	private invalidSeatFired = false
	private legacyFired = false

	constructor(deps: PresenceClientDeps) {
		this.deps = deps
	}

	start(): void {
		if (this.started || this.stopped) return
		this.started = true
		// first tick fires immediately (0ms); runTick takes the seq from there
		this.nextTimerId = this.deps.clock.setTimer(() => {
			this.nextTimerId = null
			void this.runTick()
		}, 0)
	}

	stop(): void {
		this.stopped = true
		this.seq++ // invalidate anything in flight
		if (this.nextTimerId !== null) {
			this.deps.clock.clearTimer(this.nextTimerId)
			this.nextTimerId = null
		}
		if (this.debounceTimerId !== null) {
			this.deps.clock.clearTimer(this.debounceTimerId)
			this.debounceTimerId = null
		}
	}

	/** engine event → immediate broadcast, bursts collapsed by a 250ms debounce */
	notifyEngineEvent(): void {
		if (this.stopped || !this.started) return
		if (this.debounceTimerId !== null) return
		this.debounceTimerId = this.deps.clock.setTimer(() => {
			this.debounceTimerId = null
			if (this.stopped) return
			// the immediate tick supersedes the scheduled one
			if (this.nextTimerId !== null) {
				this.deps.clock.clearTimer(this.nextTimerId)
				this.nextTimerId = null
			}
			void this.runTick()
		}, DEBOUNCE_MS)
	}

	/**
	 * a session settled locally → ride the next broadcasts for WINDOW_MS
	 * (design §5.2). Prunes by age and caps at RECS_MAX (oldest evicted).
	 */
	noteSettledRecord(rec: SettledRecordWire): void {
		if (this.stopped || !this.started) return
		const now = this.deps.clock.now()
		this.settled.push({ rec, atMs: now })
		this.settled = this.settled.filter((e) => now - e.atMs < WINDOW_MS).slice(-RECS_MAX)
	}

	/** buffer snapshot for the wire, newest first, age-pruned at read time */
	private settledForWire(nowMs: number): SettledRecordWire[] {
		this.settled = this.settled.filter((e) => nowMs - e.atMs < WINDOW_MS)
		return this.settled.slice().reverse().map((e) => e.rec)
	}

	// ---- internals ----

	/**
	 * decrypt + assemble + replay-guard one v2 room. decryptedPeers counts
	 * DECRYPTION successes (pre-guard): a replayed-but-decryptable peer is not
	 * a wrong key. Undecryptable members drop silently; the aggregate wrong-key
	 * decision is the caller's.
	 */
	private async decryptRoom(room: RoomStateV2, roomKey: string): Promise<{ members: RoomMember[]; peerSlots: number; decryptedPeers: number }> {
		const members: RoomMember[] = []
		let peerSlots = 0
		let decryptedPeers = 0
		for (const m of room.members) {
			const isOwn = m.personId === this.deps.personId
			if (!isOwn) peerSlots++
			const plaintext = await openPayload(roomKey, m, m.payload)
			if (plaintext === null) continue
			const assembled = assembleMemberV2(m, plaintext, this.deps.personId)
			if (assembled === null) continue
			if (!isOwn) decryptedPeers++
			if (!this.guard.accept(m.id, assembled.boot, assembled.seq)) continue
			members.push(assembled.member)
		}
		return { members, peerSlots, decryptedPeers }
	}

	private isCurrent(seqLocal: number): boolean {
		return !this.stopped && seqLocal === this.seq
	}

	private scheduleNext(seqLocal: number, delayMs: number): void {
		if (!this.isCurrent(seqLocal)) return
		this.nextTimerId = this.deps.clock.setTimer(() => {
			this.nextTimerId = null
			void this.runTick()
		}, delayMs)
	}

	private async runTick(): Promise<void> {
		const seqLocal = ++this.seq
		const cfg = this.deps.getConfig()

		if (cfg.relayUrl.trim() === '' || cfg.roomToken.trim() === '' || cfg.roomKey.trim() === '') {
			// misconfiguration is not a network failure: report it, keep polling.
			// Encrypted-only (room-ux spec): an empty roomKey is misconfigured, never plaintext.
			this.deps.onConnection('failed')
			this.scheduleNext(seqLocal, cfg.pollIntervalMs)
			return
		}

		const base = cfg.relayUrl.replace(/\/+$/, '')
		const postUrl = `${base}/apple-presence/v2/presence`
		// v2 has no me param: the relay cannot filter what it cannot read;
		// per-pair private filtering happens client-side after decryption
		const getUrl = `${base}/apple-presence/v2/room`
		const seat: SeatCredentials = { seatId: cfg.seatId, seatSecret: cfg.seatSecret, ticket: cfg.seatTicket }

		// the request phase is fully guarded: an exception from any injected
		// callback (onRoom → UI render, getConfig, …) must degrade to a failed
		// tick, never to a silently dead polling loop
		let ok = true
		let longBackoff = false
		let credentialFailed = false
		// 403 split (room-ux spec §6.2): revoked/banned → removed; empty → invalid credential.
		// Either way back off to the cap immediately — no retry storm on a dead credential.
		const handle403 = (body: string): void => {
			ok = false
			longBackoff = true
			credentialFailed = true
			let error: string | undefined
			try {
				error = (JSON.parse(body) as { error?: string }).error
			} catch {
				/* empty body = silent credential failure */
			}
			if (error === 'revoked' || error === 'banned') {
				if (!this.removedFired) { this.removedFired = true; this.deps.onRemoved?.() }
			} else if (!this.invalidSeatFired) {
				this.invalidSeatFired = true
				this.deps.onInvalidSeat?.()
			}
		}
		try {
			if (cfg.broadcastMyPresence) {
				const nowMs = this.deps.clock.now()
				const message = buildPresenceMessage({
					personId: this.deps.personId,
					deviceSuffix: this.deps.deviceSuffix,
					device: this.deps.device,
					name: cfg.name,
					snapshot: this.deps.getSnapshot(),
					nowMs,
					today: this.deps.getToday(),
					shareTitleWith: cfg.shareTitleWith,
					shareRecordsWith: cfg.shareRecordsWith,
					settled: this.settledForWire(nowMs),
					sync: this.deps.getSync(),
				})
				// seal failure (bad key, WebCrypto error) throws into the tick
				// guard below — a failed tick, NEVER a plaintext fallback
				const { envelope, plaintext } = splitForSealing(message, this.boot, ++this.broadcastSeq)
				const payload = await sealPayload(cfg.roomKey, envelope, plaintext)
				const bodyText = JSON.stringify({ ...envelope, payload })
				const result = await this.withTimeout(this.deps.http.post(postUrl, cfg.roomToken, bodyText, seat))
				if (result.status === 403) handle403(result.body)
				else if (result.status !== 200) ok = false
			}

			// watch is independent of broadcast (design §8.4/§10): a failing POST
			// must not suppress the GET, or asymmetric failures would blind the
			// panel while the connection dot alone complains
			if (cfg.watchPeers) {
				const result = await this.withTimeout(this.deps.http.get(getUrl, cfg.roomToken, seat))
				if (result.status === 403) {
					handle403(result.body)
				} else if (result.status !== 200) {
					ok = false
				} else {
					const roomV2 = parseRoomStateV2(result.body)
					if (roomV2 === null) {
						// a 200 we cannot parse: a pre-seat relay gets guidance, anything else is misbehaving
						if (isLegacyV2Room(result.body)) {
							longBackoff = true
							if (!this.legacyFired) { this.legacyFired = true; this.deps.onLegacyRelay?.() }
						}
						ok = false
					} else {
						const { members, peerSlots, decryptedPeers } = await this.decryptRoom(roomV2, cfg.roomKey)
						if (peerSlots > 0 && decryptedPeers === 0) {
							// wrong-key aggregate (design §6.2): loud failure, not an
							// empty room with a green dot. Own slots never count.
							this.wrongKeyTicks++
							ok = false
							if (this.wrongKeyTicks >= WRONG_KEY_TICKS && !this.mismatchFired) {
								this.mismatchFired = true
								this.deps.onKeyMismatch?.()
							}
						} else {
							this.wrongKeyTicks = 0
							this.mismatchFired = false
						}
						if (this.isCurrent(seqLocal)) {
							// canonical internal shape — downstream stays untouched
							this.deps.onRoom({ v: 1, relayNow: roomV2.relayNow, members })
						}
					}
				}
			}
		} catch (e) {
			console.warn('Apple Timer: presence tick error', e)
			ok = false
		}

		// superseded or stopped ticks leave bookkeeping and scheduling to their successor
		if (!this.isCurrent(seqLocal)) return

		// a dead credential (revoked/banned/invalid) means we are locked out of the room:
		// clear the room view so a removed member sees an empty Peers section, not a stale
		// greyed-out snapshot of the last successful poll. Transient network failures (status
		// 0) do NOT clear — peers should grey out on a blip, not vanish.
		if (credentialFailed) {
			this.deps.onRoom({ v: 1, relayNow: this.deps.clock.now(), members: [] })
		}

		if (ok) {
			this.consecutiveFailures = 0
			this.removedFired = false
			this.invalidSeatFired = false
			this.legacyFired = false
			this.deps.onConnection('ok')
			this.scheduleNext(seqLocal, cfg.pollIntervalMs)
		} else {
			this.consecutiveFailures++
			this.deps.onConnection(longBackoff || this.consecutiveFailures >= 3 ? 'failed' : 'retrying')
			const delay = longBackoff ? BACKOFF_CAP_MS : Math.min(cfg.pollIntervalMs * 2 ** (this.consecutiveFailures - 1), BACKOFF_CAP_MS)
			this.scheduleNext(seqLocal, delay)
		}
	}

	/** requestUrl has no AbortController — race a clock timer instead (design §8.7) */
	private withTimeout(pending: Promise<HttpResult>): Promise<HttpResult> {
		return new Promise<HttpResult>((resolve) => {
			let settled = false
			const timer = this.deps.clock.setTimer(() => {
				if (!settled) {
					settled = true
					resolve({ status: 0, body: '' })
				}
			}, REQUEST_TIMEOUT_MS)
			pending.then(
				(result) => {
					if (!settled) {
						settled = true
						this.deps.clock.clearTimer(timer)
						resolve(result)
					}
				},
				() => {
					if (!settled) {
						settled = true
						this.deps.clock.clearTimer(timer)
						resolve({ status: 0, body: '' })
					}
				}
			)
		})
	}
}
