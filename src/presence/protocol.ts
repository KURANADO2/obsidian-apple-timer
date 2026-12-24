import type { Phase, SessionRecord, TimerSnapshot } from '../types'

/**
 * Presence wire protocol — pure logic, zero obsidian imports, zero Date.now().
 * Every clock value arrives as a parameter so tests drive fake time.
 *
 * Shared constants mirror relay/relay-core.mjs (name ≤40 both ends; private
 * text: client cuts at 80, relay defends at 200) — keep the two files in sync.
 * Sync-focus fields (invite/joined/synced, design 2026-12-18 §7) are PUBLIC
 * coordination metadata: invite.id ≤128, focusMs > 0 ≤ 24h (fractional minutes
 * legal), startAtMs on the RELAY clock. Mirror these caps in relay-core.mjs.
 */

export type DeviceKind = 'desktop' | 'ios' | 'android'
export type ConnectionState = 'ok' | 'retrying' | 'failed'

export interface TodayStatsWire {
	count: number
	minutes: number
}

export interface PresencePayload {
	name: string
	phase: Phase
	running: boolean
	remainingMs: number
	cycleIndex: number
	today: TodayStatsWire
	/** room-level synchronized-focus invite (sync-focus design §7; public, no private data) */
	invite?: InviteWire
	/** inviteId this device has joined (until start or leave) */
	joined?: string
	/** inviteId this device is synced with (during the synced focus) */
	synced?: string
}

/**
 * one synchronized-focus invite on the wire (sync-focus design §7).
 * startAtMs is on the RELAY clock; focusMs supports fractional minutes
 * (seconds mode, clock editor). No title/task/anchor ever rides this channel.
 */
export interface InviteWire {
	id: string
	startAtMs: number
	focusMs: number
	cancelled?: boolean
}

/** what this device broadcasts for sync-focus — merged onto the message top level */
export interface OutboundSync {
	invite?: InviteWire
	joined?: string
	synced?: string
}

export interface PrivateEntry {
	title?: string
	task?: string
	/** settled session records shared with this recipient (design §5.1) */
	recs?: SettledRecordWire[]
}

/**
 * one settled session record on the wire — the sender's engine values verbatim
 * (design §5.1). Times are epoch ms on the SENDER's clock; the receiver writes
 * them in its own local zone. No anchor/path ever crosses the wire (§8.4).
 */
export interface SettledRecordWire {
	startMs: number
	endMs: number
	durMin: number
	status: 'done' | 'abandoned'
	kind: 'focus' | 'break'
	interruptions?: number
	author?: string
	title?: string
}

export interface PresenceMessage extends PresencePayload {
	v: 1
	/** memberSlotId = `${personId}.${deviceSuffix}` — the relay's member key */
	id: string
	personId: string
	device: DeviceKind
	/** keyed by the RECIPIENT's personId — only opted-in peers appear */
	private?: Record<string, PrivateEntry>
}

export interface RoomMember {
	id: string
	personId: string
	device: DeviceKind
	seenAt: number
	presence: PresencePayload
	/** already flattened by the relay: only what the sender shared with `?me=` */
	private?: PrivateEntry
}

export interface RoomState {
	v: number
	relayNow: number
	members: RoomMember[]
}

export interface PairingPayload {
	url: string
	token: string
	personId: string
	name: string
}

export interface PairingPayloadV2 extends PairingPayload {
	/** base64url 32-byte room key — never reaches the relay */
	key: string
	/** seat credential (room-ux spec §6.1): one invite per person, revocable */
	seatId: string
	seatSecret: string
	/** `${issuedAt}.${hmacHex}` — issuedAt rides inside the ticket (plan decision 1) */
	ticket: string
}

/** owner-only setup string S (room-ux spec §6.1) — NEVER shares ownerToken with members */
export const SETUP_PREFIX = 'apple-presence:setup:v1:'
export interface SetupPayload {
	url: string
	token: string
	ownerToken: string
}

export const NAME_MAX = 40
export const PRIVATE_TEXT_MAX = 80
/** settled records carried per broadcast, newest first (design §5.2) */
export const RECS_MAX = 4
/** how long a settled record keeps riding broadcasts after settlement (design §5.2) */
export const WINDOW_MS = 180_000
export const PAIRING_PREFIX = 'apple-presence:v1:'
/** pairing v2 carries the room key (design 2026-12-23 §6.4) — the only key channel */
export const PAIRING_PREFIX_V2 = 'apple-presence:v2:'
export const STALE_MIN_MS = 15_000
export const REQUEST_TIMEOUT_MS = 5_000
export const DEBOUNCE_MS = 250
export const BACKOFF_CAP_MS = 30_000
export const DEVICE_SUFFIX_KEY = 'apple-timer-device-suffix'
/** invite id / joined / synced string cap — mirrors relay-core.mjs INVITE_ID_MAX */
export const INVITE_ID_MAX = 128
/** focusMs cap (24h) — mirrors relay-core.mjs FOCUS_MS_MAX; fractional minutes legal */
export const FOCUS_MS_MAX = 86_400_000

const DEVICES: readonly string[] = ['desktop', 'ios', 'android']
const PHASES: readonly string[] = ['idle', 'focus', 'shortBreak', 'longBreak']

function isObj(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** code-point-safe truncation — never splits a surrogate pair (emoji names) */
export function truncateText(s: string, max: number): string {
	return [...s].slice(0, max).join('')
}

export function buildSlotId(personId: string, deviceSuffix: string): string {
	return `${personId}.${deviceSuffix}`
}

/**
 * The remaining-ms value to put on the wire (design §8.1): the sender's clock
 * never crosses the network — running phases fold endsAtMs into "ms left right
 * now", paused/waiting phases send their frozen value.
 */
export function remainingAtSend(snap: TimerSnapshot, nowMs: number): number {
	if (snap.running && snap.endsAtMs !== null) {
		return Math.max(0, snap.endsAtMs - nowMs)
	}
	if (!snap.running && snap.remainingMs !== null) {
		return snap.remainingMs
	}
	return 0
}

export function buildPresenceMessage(input: {
	personId: string
	deviceSuffix: string
	device: DeviceKind
	name: string
	snapshot: TimerSnapshot
	nowMs: number
	today: TodayStatsWire
	shareTitleWith: Record<string, boolean>
	/** per-pair opt-in for the settled-record channel (design §5.1); default none */
	shareRecordsWith?: Record<string, boolean>
	/** carry-window buffer, newest first; capped at RECS_MAX on the wire */
	settled?: SettledRecordWire[]
	/** sync-focus fields (design 2026-12-18 §7); absent = old message shape */
	sync?: OutboundSync
}): PresenceMessage {
	const { personId, deviceSuffix, device, name, snapshot, nowMs, today, shareTitleWith } = input
	const shareRecordsWith = input.shareRecordsWith ?? {}
	const settled = input.settled ?? []
	const msg: PresenceMessage = {
		v: 1,
		id: buildSlotId(personId, deviceSuffix),
		personId,
		device,
		name: truncateText(name, NAME_MAX),
		phase: snapshot.phase,
		running: snapshot.running,
		remainingMs: remainingAtSend(snapshot, nowMs),
		cycleIndex: snapshot.cycleIndex,
		today: { count: today.count, minutes: today.minutes },
	}

	// sync-focus (design §7): public coordination metadata on the top level,
	// never inside private — present only when set, so old shapes stay byte-identical
	if (input.sync?.invite) msg.invite = input.sync.invite
	if (input.sync?.joined) msg.joined = input.sync.joined
	if (input.sync?.synced) msg.synced = input.sync.synced

	// per-pair opt-in (design §8.4): title/task reach the wire ONLY for peers
	// explicitly checked in settings, keyed by their personId — and never for
	// myself. `task` is the anchor's display text; path/blockId stay local.
	// Settled records (design §5.1) ride the same per-recipient channel under
	// their own opt-in; the two opt-ins are independent.
	const title = snapshot.title.trim()
	const task = snapshot.anchor?.display.trim() ?? ''
	const recs = settled.slice(0, RECS_MAX)
	const peerIds = new Set<string>()
	for (const [peerId, optedIn] of Object.entries(shareTitleWith)) if (optedIn) peerIds.add(peerId)
	for (const [peerId, optedIn] of Object.entries(shareRecordsWith)) if (optedIn) peerIds.add(peerId)
	if (peerIds.size > 0) {
		const priv: Record<string, PrivateEntry> = {}
		for (const peerId of peerIds) {
			if (peerId === personId) continue
			const entry: PrivateEntry = {}
			if (shareTitleWith[peerId]) {
				if (title !== '') entry.title = truncateText(title, PRIVATE_TEXT_MAX)
				if (task !== '') entry.task = truncateText(task, PRIVATE_TEXT_MAX)
			}
			if (shareRecordsWith[peerId] && recs.length > 0) {
				// title inside a record is title-sharing, not record-sharing:
				// strip it unless this recipient is also opted into shareTitleWith
				// (intersection rule, design §5.1)
				entry.recs = shareTitleWith[peerId]
					? recs
					: recs.map((r) => {
							const { title: _title, ...rest } = r
							return rest
						})
			}
			// an entry with nothing in it never goes on the wire (pre-existing
			// contract: empty title/anchor + no recs → no private entry at all)
			if (Object.keys(entry).length > 0) priv[peerId] = entry
		}
		if (Object.keys(priv).length > 0) msg.private = priv
	}
	return msg
}

/** engine record → wire shape; empty optionals are omitted (design §5.1) */
export function recordToWire(r: SessionRecord): SettledRecordWire {
	const w: SettledRecordWire = {
		startMs: r.startMs,
		endMs: r.endMs,
		durMin: r.durationMinutes,
		status: r.status,
		kind: r.kind,
	}
	if (r.interruptions > 0) w.interruptions = r.interruptions
	if (r.author !== '') w.author = r.author
	if (r.title !== '') w.title = r.title
	return w
}

/**
 * strict per-entry validation of a wire record — a bad entry is dropped by the
 * caller, never allowed to null a whole room response (design §5.4.1).
 * Strings are truncated at the mirrored defense caps (NAME_MAX / PRIVATE_TEXT_MAX).
 */
export function sanitizeSettledRecord(raw: unknown): SettledRecordWire | null {
	if (!isObj(raw)) return null
	if (!isNum(raw.startMs) || !isNum(raw.endMs) || !isNum(raw.durMin)) return null
	if (raw.status !== 'done' && raw.status !== 'abandoned') return null
	if (raw.kind !== 'focus' && raw.kind !== 'break') return null
	const w: SettledRecordWire = {
		startMs: raw.startMs,
		endMs: raw.endMs,
		durMin: raw.durMin,
		status: raw.status,
		kind: raw.kind,
	}
	if (raw.interruptions !== undefined) {
		if (!isNum(raw.interruptions)) return null
		w.interruptions = raw.interruptions
	}
	if (raw.author !== undefined) {
		if (typeof raw.author !== 'string') return null
		w.author = truncateText(raw.author, NAME_MAX)
	}
	if (raw.title !== undefined) {
		if (typeof raw.title !== 'string') return null
		w.title = truncateText(raw.title, PRIVATE_TEXT_MAX)
	}
	return w
}

function isNum(v: unknown): v is number {
	return typeof v === 'number' && Number.isFinite(v) && v >= 0
}

/**
 * strict invite validation (sync-focus design §7) — mirrors relay-core.mjs
 * sanitizeInvite. Off-shape → null; the caller drops the field without
 * sinking the message/room. focusMs is NOT rounded (seconds mode legal).
 */
export function sanitizeInvite(raw: unknown): InviteWire | null {
	if (!isObj(raw)) return null
	if (typeof raw.id !== 'string' || raw.id.length < 1 || raw.id.length > INVITE_ID_MAX) return null
	if (!isNum(raw.startAtMs)) return null
	if (typeof raw.focusMs !== 'number' || !Number.isFinite(raw.focusMs) || raw.focusMs <= 0 || raw.focusMs > FOCUS_MS_MAX) return null
	const w: InviteWire = { id: raw.id, startAtMs: raw.startAtMs, focusMs: raw.focusMs }
	if (raw.cancelled !== undefined) {
		if (typeof raw.cancelled !== 'boolean') return null
		if (raw.cancelled) w.cancelled = true
	}
	return w
}

/** joined/synced pass through only as non-empty strings within the id cap */
function sanitizeSyncId(raw: unknown): string | undefined {
	return typeof raw === 'string' && raw.length >= 1 && raw.length <= INVITE_ID_MAX ? raw : undefined
}

/**
 * strict per-field presence sanitize — shared by the v1 room parse and the
 * v2 post-decrypt assembly (design 2026-12-23 §6.1: the crypto layer invents
 * no new validation, decrypted plaintext rides the v1 sanitizers verbatim).
 */
export function sanitizePresencePayload(p: unknown): PresencePayload | null {
	if (!isObj(p)) return null
	if (typeof p.name !== 'string') return null
	if (!PHASES.includes(String(p.phase))) return null
	if (typeof p.running !== 'boolean') return null
	if (typeof p.remainingMs !== 'number' || !Number.isFinite(p.remainingMs)) return null
	if (typeof p.cycleIndex !== 'number' || !Number.isFinite(p.cycleIndex)) return null
	if (!isObj(p.today)) return null
	if (typeof p.today.count !== 'number' || typeof p.today.minutes !== 'number') return null
	const payload: PresencePayload = {
		name: p.name,
		phase: p.phase as Phase,
		running: p.running,
		remainingMs: p.remainingMs,
		cycleIndex: p.cycleIndex,
		today: { count: p.today.count, minutes: p.today.minutes },
	}
	// sync-focus fields (design §7): a bad invite drops the field, never the payload
	const invite = sanitizeInvite(p.invite)
	if (invite !== null) payload.invite = invite
	const joined = sanitizeSyncId(p.joined)
	if (joined !== undefined) payload.joined = joined
	const synced = sanitizeSyncId(p.synced)
	if (synced !== undefined) payload.synced = synced
	return payload
}

/**
 * strict private-entry sanitize (title/task/recs) — shared by v1 parse and v2
 * assembly. Non-object → null; an object yields an entry (possibly empty,
 * matching the v1 contract where member.private is set for any object).
 * recs: per-entry validation — one bad entry is dropped, never the channel.
 */
export function sanitizePrivateEntry(raw: unknown): PrivateEntry | null {
	if (!isObj(raw)) return null
	const entry: PrivateEntry = {}
	if (typeof raw.title === 'string') entry.title = raw.title
	if (typeof raw.task === 'string') entry.task = raw.task
	if (Array.isArray(raw.recs)) {
		const clean: SettledRecordWire[] = []
		for (const r of raw.recs.slice(0, RECS_MAX)) {
			const w = sanitizeSettledRecord(r)
			if (w !== null) clean.push(w)
		}
		if (clean.length > 0) entry.recs = clean
	}
	return entry
}

/** strict parse of a GET /room response — anything off-shape is null (→ backoff) */
export function parseRoomState(text: string): RoomState | null {
	let raw: unknown
	try {
		raw = JSON.parse(text)
	} catch {
		return null
	}
	if (!isObj(raw)) return null
	if (raw.v !== 1) return null
	if (typeof raw.relayNow !== 'number' || !Number.isFinite(raw.relayNow)) return null
	if (!Array.isArray(raw.members)) return null

	const members: RoomMember[] = []
	for (const m of raw.members) {
		if (!isObj(m)) return null
		if (typeof m.id !== 'string' || typeof m.personId !== 'string') return null
		if (!DEVICES.includes(String(m.device))) return null
		if (typeof m.seenAt !== 'number' || !Number.isFinite(m.seenAt)) return null
		const presence = sanitizePresencePayload(m.presence)
		if (presence === null) return null
		const member: RoomMember = {
			id: m.id,
			personId: m.personId,
			device: m.device as DeviceKind,
			seenAt: m.seenAt,
			presence,
		}
		const priv = sanitizePrivateEntry(m.private)
		if (priv !== null) member.private = priv
		members.push(member)
	}
	return { v: 1, relayNow: raw.relayNow, members }
}

// ---- E2E v2 wire (design 2026-12-23) ----

export interface V2Envelope {
	v: 2
	id: string
	personId: string
	device: DeviceKind
}

export interface PresenceMessageV2 extends V2Envelope {
	/** base64url(nonce(12) || ciphertext || tag(16)) — opaque to the relay */
	payload: string
}

export interface RoomMemberV2 {
	id: string
	personId: string
	device: DeviceKind
	seenAt: number
	payload: string
	/** pseudonymous seat metadata (room-ux spec §6.2) — required; absent = legacy no-seat relay */
	seatId: string
}

export interface RoomStateV2 {
	v: 2
	relayNow: number
	members: RoomMemberV2[]
}

/** v2 member routing-shape check (everything except seatId) — shared by parse + legacy detector */
function v2MemberShape(m: unknown): m is { id: string; personId: string; device: DeviceKind; seenAt: number; payload: string; seatId?: unknown } {
	if (!isObj(m)) return false
	if (typeof m.id !== 'string' || typeof m.personId !== 'string') return false
	if (!DEVICES.includes(String(m.device))) return false
	if (typeof m.seenAt !== 'number' || !Number.isFinite(m.seenAt)) return false
	if (typeof m.payload !== 'string') return false
	return true
}

/**
 * strict parse of a GET /v2/room response — mirrors v1's all-or-nothing
 * strictness: any off-shape member nulls the whole room (a relay that
 * misbehaves earns backoff, not a silently partial room). seatId is REQUIRED
 * (room-ux spec §6.6): a 200 whose members lack it is a legacy no-seat relay.
 */
export function parseRoomStateV2(text: string): RoomStateV2 | null {
	let raw: unknown
	try {
		raw = JSON.parse(text)
	} catch {
		return null
	}
	if (!isObj(raw)) return null
	if (raw.v !== 2) return null
	if (typeof raw.relayNow !== 'number' || !Number.isFinite(raw.relayNow)) return null
	if (!Array.isArray(raw.members)) return null
	const members: RoomMemberV2[] = []
	for (const m of raw.members) {
		if (!v2MemberShape(m)) return null
		if (typeof m.seatId !== 'string' || m.seatId === '') return null
		members.push({ id: m.id, personId: m.personId, device: m.device, seenAt: m.seenAt, payload: m.payload, seatId: m.seatId })
	}
	return { v: 2, relayNow: raw.relayNow, members }
}

/**
 * true when a 200 response is a well-formed v2 room whose members carry NO seatId
 * (room-ux spec §6.6) — the pre-seat relay. Lets the client tell "old relay, upgrade"
 * apart from a generic parse failure. Empty room / garbage / non-v2 → false.
 */
export function isLegacyV2Room(text: string): boolean {
	let raw: unknown
	try {
		raw = JSON.parse(text)
	} catch {
		return false
	}
	if (!isObj(raw) || raw.v !== 2) return false
	if (typeof raw.relayNow !== 'number' || !Number.isFinite(raw.relayNow)) return false
	if (!Array.isArray(raw.members) || raw.members.length === 0) return false
	return raw.members.every((m) => v2MemberShape(m) && (m.seatId === undefined || m.seatId === null))
}

/** probe verdict (room-ux spec §6.6, plan decision 6). 0 = timeout / network failure. */
export type ProbeVerdict = 'ready' | 'legacy-v2' | 'legacy-v1' | 'bad-owner-token' | 'bad-token-or-url' | 'unreachable'
export function probeVerdict(r: { adminSeats: number; bareV2: number; v1: number }): ProbeVerdict {
	if (r.adminSeats === 200) return 'ready'
	if (r.adminSeats === 0) return 'unreachable'
	// admin/seats gave 404 (silence): could be wrong ownerToken, or an old relay.
	if (r.bareV2 === 0) return 'unreachable'
	if (r.bareV2 === 200) return 'legacy-v2'
	if (r.bareV2 === 403) return 'bad-owner-token'
	// bare v2 404: pre-E2E relay, or wrong room token / address.
	if (r.v1 === 200) return 'legacy-v1'
	if (r.v1 === 0) return 'unreachable'
	return 'bad-token-or-url'
}

/**
 * split a built v1 message into the routing envelope and the JSON plaintext
 * to seal. Optional fields are omitted when absent (same wire discipline as
 * buildPresenceMessage); boot/seq ride INSIDE the ciphertext (replay guard).
 */
export function splitForSealing(msg: PresenceMessage, boot: string, seq: number): { envelope: V2Envelope; plaintext: string } {
	const envelope: V2Envelope = { v: 2, id: msg.id, personId: msg.personId, device: msg.device }
	const pt: Record<string, unknown> = {
		name: msg.name,
		phase: msg.phase,
		running: msg.running,
		remainingMs: msg.remainingMs,
		cycleIndex: msg.cycleIndex,
		today: msg.today,
	}
	if (msg.invite !== undefined) pt.invite = msg.invite
	if (msg.joined !== undefined) pt.joined = msg.joined
	if (msg.synced !== undefined) pt.synced = msg.synced
	if (msg.private !== undefined) pt.private = msg.private
	pt.boot = boot
	pt.seq = seq
	return { envelope, plaintext: JSON.stringify(pt) }
}

/**
 * decrypt-side assembly: sanitized plaintext → the canonical v1 RoomMember
 * shape, so onRoom/UI/peerStore/syncController stay untouched. The private
 * channel is client-enforced in v2 (single room key): only the entry addressed
 * to mePersonId survives, everything else is dropped — per-pair opt-in among
 * members is honor-system by design (spec §5.2, user-approved).
 */
export function assembleMemberV2(
	slot: { id: string; personId: string; device: DeviceKind; seenAt: number },
	plaintextJson: string,
	mePersonId: string,
): { member: RoomMember; boot: string; seq: number } | null {
	let pt: unknown
	try {
		pt = JSON.parse(plaintextJson)
	} catch {
		return null
	}
	if (!isObj(pt)) return null
	if (typeof pt.boot !== 'string' || pt.boot === '') return null
	if (typeof pt.seq !== 'number' || !Number.isInteger(pt.seq) || pt.seq < 0) return null
	const presence = sanitizePresencePayload(pt)
	if (presence === null) return null
	const member: RoomMember = {
		id: slot.id,
		personId: slot.personId,
		device: slot.device,
		seenAt: slot.seenAt,
		presence,
	}
	if (isObj(pt.private)) {
		const entry = sanitizePrivateEntry(pt.private[mePersonId])
		if (entry !== null) member.private = entry
	}
	return { member, boot: pt.boot, seq: pt.seq }
}

/**
 * Receiver-side countdown interpolation (design §8.1): subtract the data's
 * TOTAL age — the relay-clock age it already had when the response arrived
 * (relayNow − seenAt) plus the local elapsed time since arrival, both legs
 * computed by slotAgeMs, each on ONE clock. Subtracting only the local leg
 * let the display jump UP whenever a poll carried an older POST than the
 * previous one (user report 2026-12-13). The sender's clock never takes part —
 * immune to clock skew between machines. Paused phases carry a frozen value.
 */
export function interpolateRemaining(
	presence: { running: boolean; remainingMs: number },
	ageMs: number
): number {
	if (!presence.running) return presence.remainingMs
	return Math.max(0, presence.remainingMs - ageMs)
}

/** design §8.2: stale = max(15s, 5 × poll interval) */
export function staleThresholdMs(pollIntervalMs: number): number {
	return Math.max(STALE_MIN_MS, 5 * pollIntervalMs)
}

/**
 * How long a slot has been silent, measured on ONE clock per leg (design §8.2):
 * the relay-side delta (relayNow − seenAt, same machine) plus the local elapsed
 * time since the response arrived. Both legs clamped at 0 — impossible clock
 * data can never produce a negative age.
 */
export function slotAgeMs(
	seenAt: number,
	relayNow: number,
	localArrivalMs: number,
	localNowMs: number
): number {
	return Math.max(0, relayNow - seenAt) + Math.max(0, localNowMs - localArrivalMs)
}

// ---- pairing string (design §8.3) ----

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
	let binary = ''
	for (const byte of bytes) binary += String.fromCharCode(byte)
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** strict byte-level decode: bad charset or undecodable length → null */
export function base64UrlDecodeBytes(s: string): Uint8Array<ArrayBuffer> | null {
	if (!/^[A-Za-z0-9_-]*$/.test(s)) return null
	try {
		const b64 = s.replace(/-/g, '+').replace(/_/g, '/')
		const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
		const binary = atob(padded)
		return Uint8Array.from(binary, (c) => c.charCodeAt(0))
	} catch {
		return null
	}
}

export function base64UrlEncode(text: string): string {
	return base64UrlEncodeBytes(new TextEncoder().encode(text))
}

export function base64UrlDecode(encoded: string): string | null {
	// lenient legacy contract (tests/protocol.test.ts): standard-base64 input
	// (+ / =) must still decode — do NOT route through the strict byte helper
	try {
		const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
		const binary = atob(b64)
		const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
	} catch {
		return null
	}
}

export function formatPairingString(p: PairingPayload): string {
	return PAIRING_PREFIX + base64UrlEncode(JSON.stringify({ url: p.url, token: p.token, personId: p.personId, name: p.name }))
}

/**
 * Strict pairing-string parse: unknown prefix, bad encoding, non-JSON, missing
 * identity fields or a non-http(s) URL all yield null — pasted garbage must
 * never reach settings (a `javascript:` URL in relayUrl would be stored and
 * later handed to requestUrl).
 */
export function parsePairingString(s: string): PairingPayload | null {
	if (!s.startsWith(PAIRING_PREFIX)) return null
	const json = base64UrlDecode(s.slice(PAIRING_PREFIX.length))
	if (json === null) return null
	let raw: unknown
	try {
		raw = JSON.parse(json)
	} catch {
		return null
	}
	if (!isObj(raw)) return null
	const { url, token, personId, name } = raw
	if (typeof url !== 'string' || url === '') return null
	if (typeof token !== 'string' || token === '') return null
	if (typeof personId !== 'string' || personId === '') return null
	const lower = url.toLowerCase()
	if (!lower.startsWith('http://') && !lower.startsWith('https://')) return null
	return { url, token, personId, name: typeof name === 'string' ? name : '' }
}

export function formatPairingStringV2(p: PairingPayloadV2): string {
	return PAIRING_PREFIX_V2 + base64UrlEncode(JSON.stringify({
		url: p.url, token: p.token, personId: p.personId, name: p.name, key: p.key,
		seatId: p.seatId, seatSecret: p.seatSecret, ticket: p.ticket,
	}))
}

/**
 * strict v2 parse — mirrors v1 plus the key gate AND the seat gate (room-ux spec
 * §6.1): missing key / non-32-byte key / missing seatId/seatSecret/ticket → null.
 * Old no-seat v2 strings are rejected so the join flow can say "ask for a new invite".
 * The 32-byte check is inlined (protocol must not import crypto).
 */
export function parsePairingStringV2(s: string): PairingPayloadV2 | null {
	if (!s.startsWith(PAIRING_PREFIX_V2)) return null
	const json = base64UrlDecode(s.slice(PAIRING_PREFIX_V2.length))
	if (json === null) return null
	let raw: unknown
	try {
		raw = JSON.parse(json)
	} catch {
		return null
	}
	if (!isObj(raw)) return null
	const { url, token, personId, name, key, seatId, seatSecret, ticket } = raw
	if (typeof url !== 'string' || url === '') return null
	if (typeof token !== 'string' || token === '') return null
	if (typeof personId !== 'string' || personId === '') return null
	if (typeof key !== 'string' || key === '') return null
	const keyBytes = base64UrlDecodeBytes(key)
	if (keyBytes === null || keyBytes.length !== 32) return null
	if (typeof seatId !== 'string' || seatId === '') return null
	if (typeof seatSecret !== 'string' || seatSecret === '') return null
	if (typeof ticket !== 'string' || ticket === '') return null
	const lower = url.toLowerCase()
	if (!lower.startsWith('http://') && !lower.startsWith('https://')) return null
	return { url, token, personId, name: typeof name === 'string' ? name : '', key, seatId, seatSecret, ticket }
}

export function formatSetupString(p: SetupPayload): string {
	return SETUP_PREFIX + base64UrlEncode(JSON.stringify({ url: p.url, token: p.token, ownerToken: p.ownerToken }))
}

/** strict owner setup-string parse — mirrors the pairing discipline (non-http(s)/missing field/bad encoding → null) */
export function parseSetupString(s: string): SetupPayload | null {
	if (!s.startsWith(SETUP_PREFIX)) return null
	const json = base64UrlDecode(s.slice(SETUP_PREFIX.length))
	if (json === null) return null
	let raw: unknown
	try {
		raw = JSON.parse(json)
	} catch {
		return null
	}
	if (!isObj(raw)) return null
	const { url, token, ownerToken } = raw
	if (typeof url !== 'string' || url === '') return null
	if (typeof token !== 'string' || token === '') return null
	if (typeof ownerToken !== 'string' || ownerToken === '') return null
	const lower = url.toLowerCase()
	if (!lower.startsWith('http://') && !lower.startsWith('https://')) return null
	return { url, token, ownerToken }
}

/**
 * pure import decision for the join paste flow (room-ux spec §6.6): whether the
 * Replace/Keep-mine prompt is needed. Every invite now carries key + seat, so there
 * is no plaintext mode change to warn about — Replace swaps url/token/key/seat atomically.
 */
export function pairingImportDecision(
	current: { relayUrl: string; roomToken: string; roomKey: string; seatId?: string },
	incoming: { url: string; token: string; key: string; seatId: string },
): { differs: boolean } {
	const configured = current.relayUrl !== '' || current.roomToken !== '' || current.roomKey !== ''
	const differs = configured
		&& (current.relayUrl !== incoming.url
			|| current.roomToken !== incoming.token
			|| current.roomKey !== incoming.key
			|| (current.seatId ?? '') !== incoming.seatId)
	return { differs }
}

/**
 * Settings member-list source (design §9.6): known contacts (pairing-string
 * imports) win on names; discovered room members fill in the rest; sorted by
 * name so the list is stable while people come and go.
 */
export function mergeMemberRoster(
	knownContacts: Record<string, string>,
	discovered: Array<{ personId: string; name: string }>,
	myPersonId = ''
): Array<{ personId: string; name: string }> {
	const byId = new Map<string, string>()
	for (const d of discovered) {
		// myself is never my own contact (self-pasted pairing strings, 2026-12-09)
		if (myPersonId !== '' && d.personId === myPersonId) continue
		if (!byId.has(d.personId)) byId.set(d.personId, d.name)
	}
	for (const [personId, name] of Object.entries(knownContacts)) {
		if (myPersonId !== '' && personId === myPersonId) continue
		byId.set(personId, name)
	}
	return [...byId.entries()]
		.map(([personId, name]) => ({ personId, name }))
		.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Forget a registered contact: drop them from the contacts roster and reset
 * every per-pair opt-in (title, records both directions). Discovered-but-
 * unregistered peers are untouched — they live in the room, not in settings.
 */
export function forgetContact(
	tables: {
		knownContacts: Record<string, string>
		shareTitleWith: Record<string, boolean>
		shareRecordsWith: Record<string, boolean>
		copyPeerLogFrom: Record<string, boolean>
	},
	personId: string
): void {
	delete tables.knownContacts[personId]
	delete tables.shareTitleWith[personId]
	delete tables.shareRecordsWith[personId]
	delete tables.copyPeerLogFrom[personId]
}

// ---- device suffix (design §9.2 / §14.7) ----

export interface KeyValueStore {
	getItem(key: string): string | null
	setItem(key: string, value: string): void
}

/**
 * Get-or-create the per-device suffix in the given key/value store (localStorage
 * in production). Any storage failure degrades to a fresh in-memory suffix: the
 * device simply occupies a new relay slot for this launch — person-level identity
 * and title opt-ins are untouched.
 */
export function ensureDeviceSuffix(store: KeyValueStore, key: string, generate: () => string): string {
	try {
		const existing = store.getItem(key)
		if (typeof existing === 'string' && existing !== '') return existing
	} catch {
		// storage blocked — fall through to in-memory suffix
	}
	const fresh = generate()
	try {
		store.setItem(key, fresh)
	} catch {
		// read-only storage: this launch runs on the in-memory suffix
	}
	return fresh
}
