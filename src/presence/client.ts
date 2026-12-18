import type { TimerSnapshot } from '../types'
import type { ConnectionState, DeviceKind, OutboundSync, RoomState, SettledRecordWire, TodayStatsWire } from './protocol'
import { BACKOFF_CAP_MS, DEBOUNCE_MS, RECS_MAX, REQUEST_TIMEOUT_MS, WINDOW_MS, buildPresenceMessage, parseRoomState } from './protocol'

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

export interface PresenceHttp {
	post(url: string, token: string, bodyText: string): Promise<HttpResult>
	get(url: string, token: string): Promise<HttpResult>
}

export interface PresenceClock {
	now(): number
	setTimer(fn: () => void, ms: number): number
	clearTimer(id: number): void
}

export interface PresenceClientConfig {
	relayUrl: string
	roomToken: string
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

		if (cfg.relayUrl.trim() === '' || cfg.roomToken.trim() === '') {
			// misconfiguration is not a network failure: report it, keep polling
			this.deps.onConnection('failed')
			this.scheduleNext(seqLocal, cfg.pollIntervalMs)
			return
		}

		const base = cfg.relayUrl.replace(/\/+$/, '')
		const postUrl = `${base}/apple-presence/v1/presence`
		const getUrl = `${base}/apple-presence/v1/room?me=${encodeURIComponent(this.deps.personId)}`

		// the request phase is fully guarded: an exception from any injected
		// callback (onRoom → UI render, getConfig, …) must degrade to a failed
		// tick, never to a silently dead polling loop
		let ok = true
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
				const result = await this.withTimeout(this.deps.http.post(postUrl, cfg.roomToken, JSON.stringify(message)))
				if (result.status !== 200) ok = false
			}

			// watch is independent of broadcast (design §8.4/§10): a failing POST
			// must not suppress the GET, or asymmetric failures would blind the
			// panel while the connection dot alone complains
			if (cfg.watchPeers) {
				const result = await this.withTimeout(this.deps.http.get(getUrl, cfg.roomToken))
				if (result.status !== 200) {
					ok = false
				} else {
					const room = parseRoomState(result.body)
					if (room === null) {
						// a 200 we cannot parse = relay misbehaving → treat as failure
						ok = false
					} else if (this.isCurrent(seqLocal)) {
						this.deps.onRoom(room)
					}
				}
			}
		} catch (e) {
			console.warn('Apple Timer: presence tick error', e)
			ok = false
		}

		// superseded or stopped ticks leave bookkeeping and scheduling to their successor
		if (!this.isCurrent(seqLocal)) return

		if (ok) {
			this.consecutiveFailures = 0
			this.deps.onConnection('ok')
			this.scheduleNext(seqLocal, cfg.pollIntervalMs)
		} else {
			this.consecutiveFailures++
			this.deps.onConnection(this.consecutiveFailures >= 3 ? 'failed' : 'retrying')
			const delay = Math.min(cfg.pollIntervalMs * 2 ** (this.consecutiveFailures - 1), BACKOFF_CAP_MS)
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
