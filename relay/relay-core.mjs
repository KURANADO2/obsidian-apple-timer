/**
 * relay-core.mjs — pure-function core of the self-hosted Apple Timer presence relay.
 *
 * Zero npm dependencies (node:crypto only). This file is imported directly by
 * vitest (tests/relayCore.test.ts) and by the HTTP shell (apple-presence-relay.mjs).
 *
 * Shared constants with the plugin client (src/presence/protocol.ts) — keep in sync:
 * name ≤40 both ends; private title/task: client cuts at 80, relay defends at 200;
 * body limit 64KB (tests/relayIntegration.test.ts cross-checks these values).
 * Sync-focus public fields (invite/joined/synced, design 2026-12-18 §7):
 * invite.id ≤128, focusMs > 0 ≤ 24h (fractional minutes legal), startAtMs on the
 * relay clock; joined/synced strings ≤128. Bad fields drop, never sink the message.
 * v2 (E2E, design 2026-12-23): envelope-only validation; RELAY_MAX_PAYLOAD_CHARS
 * is a relay-side defense cap with no client mirror (clients seal whole payloads).
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const RELAY_MAX_BODY_BYTES = 65536

const NAME_MAX = 40
const PRIVATE_TEXT_MAX = 200
const PERSON_ID_MAX = 128
const SLOT_ID_MAX = 256
/** settled records per private entry — mirrors src/presence/protocol.ts RECS_MAX */
export const RECS_MAX = 4
/** invite id / joined / synced cap — mirrors protocol.ts INVITE_ID_MAX */
export const INVITE_ID_MAX = 128
/** focusMs cap (24h) — mirrors protocol.ts FOCUS_MS_MAX; fractional minutes legal */
export const FOCUS_MS_MAX = 86400000
const REC_STATUSES = new Set(['done', 'abandoned'])
const REC_KINDS = new Set(['focus', 'break'])
const DEVICES = new Set(['desktop', 'ios', 'android'])
const PHASES = new Set(['idle', 'focus', 'shortBreak', 'longBreak'])

/**
 * Constant-time string comparison. Both sides are sha256-hashed first so the
 * comparison length is uniform — no length or prefix leaks, no timing signal.
 */
export function timingSafeEqualStr(a, b) {
	const ha = createHash('sha256').update(String(a)).digest()
	const hb = createHash('sha256').update(String(b)).digest()
	return timingSafeEqual(ha, hb)
}

// ---- seat credentials (room-ux design 2026-12-24 §6.1/§6.2) ----
// Mirrors src/presence/crypto.ts: ticket = `${issuedAt}.${hmacHex}`,
// HMAC-SHA256 key = UTF-8(ownerToken), message = `seatId|sha256hex(seatSecret)|issuedAt`.

/** 7-day registration validity, relay clock authoritative; symmetric window absorbs skew both ways */
export const TICKET_TTL_MS = 604_800_000

export function sha256Hex(text) {
	return createHash('sha256').update(String(text)).digest('hex')
}

/** recompute the ticket HMAC and check the 7-day window; any malformed input → false */
export function verifyTicket(ownerToken, seatId, seatSecret, ticket, nowMs) {
	if (typeof ticket !== 'string') return false
	const dot = ticket.indexOf('.')
	if (dot < 1) return false
	const issuedAt = Number(ticket.slice(0, dot))
	const mac = ticket.slice(dot + 1)
	if (!Number.isFinite(issuedAt) || !/^[0-9a-f]+$/.test(mac)) return false
	if (Math.abs(nowMs - issuedAt) > TICKET_TTL_MS) return false
	const expect = createHmac('sha256', String(ownerToken)).update(`${seatId}|${sha256Hex(seatSecret)}|${issuedAt}`).digest('hex')
	return timingSafeEqualStr(mac, expect)
}

/**
 * In-memory seat registry with a persistence seam (room-ux spec §6.3).
 * store = { load(): {seats, bans}, save(state) } — optional; absent = pure memory.
 * save fires ONLY on registration / revocation / ban / unban, never on polling.
 * lastSeen is memory-only (admin/seats reports it; the file redline excludes it).
 */
export class SeatRegistry {
	constructor(store) {
		this.store = store ?? null
		this.seats = new Map()
		this.bans = new Set()
		this.lastSeen = new Map()
		if (this.store) {
			const state = this.store.load()
			for (const s of state.seats ?? []) {
				this.seats.set(s.seatId, { seatId: s.seatId, secretHash: s.secretHash, personId: s.personId ?? null, revoked: !!s.revoked })
			}
			for (const p of state.bans ?? []) this.bans.add(p)
		}
	}

	_persist() {
		if (!this.store) return
		this.store.save({ seats: [...this.seats.values()], bans: [...this.bans] })
	}

	/**
	 * authorize one request. personId present (POST) → bind/enforce; absent (GET) → register only.
	 * @returns {{ok:true, seatId:string} | {ok:false, status:403, error?:'revoked'|'banned'}}
	 */
	authorize({ seatId, seatSecret, ticket }, ownerToken, nowMs, personId) {
		if (typeof seatId !== 'string' || seatId === '' || typeof seatSecret !== 'string' || seatSecret === '') {
			return { ok: false, status: 403 }
		}
		const hasPerson = personId !== undefined && personId !== null
		const secretHash = sha256Hex(seatSecret)
		const rec = this.seats.get(seatId)
		if (rec) {
			// known seat: revocation outranks ban (the seat itself is dead)
			if (rec.revoked) return { ok: false, status: 403, error: 'revoked' }
			if (!timingSafeEqualStr(rec.secretHash, secretHash)) return { ok: false, status: 403 }
			if (hasPerson) {
				if (this.bans.has(personId)) return { ok: false, status: 403, error: 'banned' }
				if (rec.personId === null) {
					rec.personId = personId
					this._persist()
				} else if (rec.personId !== personId) {
					return { ok: false, status: 403 } // seat lent to another identity
				}
			}
		} else {
			// TOFU: a banned identity cannot register a fresh seat; unknown seat needs a valid ticket
			if (hasPerson && this.bans.has(personId)) return { ok: false, status: 403, error: 'banned' }
			if (!verifyTicket(ownerToken, seatId, seatSecret, ticket, nowMs)) return { ok: false, status: 403 }
			this.seats.set(seatId, { seatId, secretHash, personId: hasPerson ? personId : null, revoked: false })
			this._persist()
		}
		this.lastSeen.set(seatId, nowMs)
		return { ok: true, seatId }
	}

	revokeSeat(seatId) {
		const rec = this.seats.get(seatId)
		if (rec) rec.revoked = true
		this._persist()
	}

	revokeByPersonId(personId) {
		for (const rec of this.seats.values()) if (rec.personId === personId) rec.revoked = true
		this._persist()
	}

	banPersonId(personId) {
		this.bans.add(personId)
		this._persist()
	}

	unbanPersonId(personId) {
		this.bans.delete(personId)
		this._persist()
	}

	/** kick = revoke every seat bound to this identity + ban the identity (one persist) */
	kick(personId) {
		for (const rec of this.seats.values()) if (rec.personId === personId) rec.revoked = true
		this.bans.add(personId)
		this._persist()
	}

	list() {
		return {
			seats: [...this.seats.values()].map((s) => ({ seatId: s.seatId, personId: s.personId, revoked: s.revoked, lastSeen: this.lastSeen.get(s.seatId) ?? null })),
			bans: [...this.bans],
		}
	}
}

/** code-point-safe truncation (never splits a surrogate pair) */
function truncateText(s, max) {
	return [...s].slice(0, max).join('')
}

function isPlainObject(v) {
	return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function bad() {
	return { ok: false, status: 400 }
}

function isNonNegativeNumber(v) {
	return typeof v === 'number' && Number.isFinite(v) && v >= 0
}

/**
 * Validate one settled-record entry (design §5.3) — mirrors the client's
 * sanitizeSettledRecord in src/presence/protocol.ts. Returns null when the
 * entry is off-shape; the caller drops nulls without sinking the message.
 */
function sanitizeSettledRecord(raw) {
	if (!isPlainObject(raw)) return null
	if (!isNonNegativeNumber(raw.startMs)) return null
	if (!isNonNegativeNumber(raw.endMs)) return null
	if (!isNonNegativeNumber(raw.durMin)) return null
	if (!REC_STATUSES.has(raw.status)) return null
	if (!REC_KINDS.has(raw.kind)) return null
	const clean = {
		startMs: raw.startMs,
		endMs: raw.endMs,
		durMin: raw.durMin,
		status: raw.status,
		kind: raw.kind,
	}
	if (raw.interruptions !== undefined) {
		if (!isNonNegativeNumber(raw.interruptions)) return null
		clean.interruptions = raw.interruptions
	}
	if (raw.author !== undefined) {
		if (typeof raw.author !== 'string') return null
		clean.author = truncateText(raw.author, NAME_MAX)
	}
	if (raw.title !== undefined) {
		if (typeof raw.title !== 'string') return null
		clean.title = truncateText(raw.title, PRIVATE_TEXT_MAX)
	}
	return clean
}

/**
 * Validate one sync-focus invite (design 2026-12-18 §7) — mirrors the client's
 * sanitizeInvite in src/presence/protocol.ts. Off-shape → null; the caller
 * drops the field without sinking the message. focusMs is NOT rounded.
 */
function sanitizeInvite(raw) {
	if (!isPlainObject(raw)) return null
	if (typeof raw.id !== 'string' || raw.id.length < 1 || raw.id.length > INVITE_ID_MAX) return null
	if (!isNonNegativeNumber(raw.startAtMs)) return null
	if (typeof raw.focusMs !== 'number' || !Number.isFinite(raw.focusMs) || raw.focusMs <= 0 || raw.focusMs > FOCUS_MS_MAX) return null
	const clean = { id: raw.id, startAtMs: raw.startAtMs, focusMs: raw.focusMs }
	if (raw.cancelled !== undefined) {
		if (typeof raw.cancelled !== 'boolean') return null
		if (raw.cancelled) clean.cancelled = true
	}
	return clean
}

/** joined/synced pass through only as non-empty strings within the id cap */
function sanitizeSyncId(raw) {
	return typeof raw === 'string' && raw.length >= 1 && raw.length <= INVITE_ID_MAX ? raw : undefined
}

/**
 * Validate + sanitize one POST body into the canonical stored shape.
 * Strict on types and enums (anything off-spec is a broken or hostile client);
 * lenient only where the spec says to cut down instead of rejecting (text lengths).
 * @returns {{ok: true, message: object} | {ok: false, status: 400}}
 */
export function validatePresenceMessage(raw) {
	if (!isPlainObject(raw)) return bad()
	if (raw.v !== 1) return bad()
	if (typeof raw.id !== 'string' || raw.id.length < 3 || raw.id.length > SLOT_ID_MAX) return bad()
	if (typeof raw.personId !== 'string' || raw.personId.length < 1 || raw.personId.length > PERSON_ID_MAX) return bad()
	// slot id must be `<personId>.<deviceSuffix>` — one member cannot write another's slot
	if (!raw.id.startsWith(`${raw.personId}.`)) return bad()
	if (!DEVICES.has(raw.device)) return bad()
	if (typeof raw.name !== 'string') return bad()
	if (!PHASES.has(raw.phase)) return bad()
	if (typeof raw.running !== 'boolean') return bad()
	if (!isNonNegativeNumber(raw.remainingMs)) return bad()
	if (!Number.isInteger(raw.cycleIndex) || raw.cycleIndex < 0) return bad()
	if (!isPlainObject(raw.today)) return bad()
	if (!isNonNegativeNumber(raw.today.count)) return bad()
	if (!isNonNegativeNumber(raw.today.minutes)) return bad()

	const message = {
		v: 1,
		id: raw.id,
		personId: raw.personId,
		device: raw.device,
		name: truncateText(raw.name, NAME_MAX),
		phase: raw.phase,
		running: raw.running,
		remainingMs: raw.remainingMs,
		cycleIndex: raw.cycleIndex,
		today: { count: Math.floor(raw.today.count), minutes: Math.floor(raw.today.minutes) },
	}

	// sync-focus public fields (design §7): bad fields drop silently, the
	// presence update itself survives — same leniency as private entries
	const invite = sanitizeInvite(raw.invite)
	if (invite !== null) message.invite = invite
	const joined = sanitizeSyncId(raw.joined)
	if (joined !== undefined) message.joined = joined
	const synced = sanitizeSyncId(raw.synced)
	if (synced !== undefined) message.synced = synced

	if (raw.private !== undefined) {
		if (!isPlainObject(raw.private)) return bad()
		const priv = {}
		for (const [peerId, entry] of Object.entries(raw.private)) {
			// unknown-shape entries are dropped silently: private is opt-in metadata,
			// a junk entry must not sink the whole presence update
			if (peerId.length < 1 || peerId.length > PERSON_ID_MAX || !isPlainObject(entry)) continue
			const clean = {}
			if (typeof entry.title === 'string' && entry.title !== '') {
				clean.title = truncateText(entry.title, PRIVATE_TEXT_MAX)
			}
			if (typeof entry.task === 'string' && entry.task !== '') {
				clean.task = truncateText(entry.task, PRIVATE_TEXT_MAX)
			}
			// settled-record channel (design §5.3): array capped at RECS_MAX,
			// per-entry validation; bad entries dropped, never sink the message
			if (Array.isArray(entry.recs)) {
				const cleanRecs = []
				for (const raw of entry.recs.slice(0, RECS_MAX)) {
					const cr = sanitizeSettledRecord(raw)
					if (cr !== null) cleanRecs.push(cr)
				}
				if (cleanRecs.length > 0) clean.recs = cleanRecs
			}
			if (Object.keys(clean).length > 0) priv[peerId] = clean
		}
		if (Object.keys(priv).length > 0) message.private = priv
	}

	return { ok: true, message }
}

/**
 * Insert or replace one member slot. `room` is Map<slotId, Slot> — the relay's
 * only state; it lives in process memory and dies with the process (privacy:
 * zero disk writes, by design).
 */
export function upsertSlot(room, message, seenAt) {
	const priv = {}
	if (message.private) {
		for (const [peerId, entry] of Object.entries(message.private)) {
			priv[peerId] = { ...entry }
		}
	}
	room.set(message.id, {
		id: message.id,
		personId: message.personId,
		device: message.device,
		seenAt,
		presence: {
			name: message.name,
			phase: message.phase,
			running: message.running,
			remainingMs: message.remainingMs,
			cycleIndex: message.cycleIndex,
			today: { ...message.today },
			// sync-focus public fields ride the presence (renderRoom's shallow
			// spread forwards them; they are NOT part of the per-me private channel)
			...(message.invite !== undefined ? { invite: { ...message.invite } } : {}),
			...(message.joined !== undefined ? { joined: message.joined } : {}),
			...(message.synced !== undefined ? { synced: message.synced } : {}),
		},
		private: priv,
	})
}

/** drop slots whose last POST is older than ttlMs; returns how many were dropped */
export function evictStaleSlots(room, relayNowMs, ttlMs) {
	let evicted = 0
	for (const [slotId, slot] of room) {
		if (relayNowMs - slot.seenAt > ttlMs) {
			room.delete(slotId)
			evicted++
		}
	}
	return evicted
}

/**
 * Render the room for one GET. `mePersonId` addresses the private channel:
 * each member's private entry keyed by that personId is flattened into the
 * member object; anything not addressed to `me` (or everything, when `me` is
 * absent/null) is stripped — the per-pair opt-in red line.
 * The requester's own slots are included; the client filters them.
 */
export function renderRoom(room, relayNowMs, mePersonId) {
	const members = []
	for (const slot of room.values()) {
		const member = {
			id: slot.id,
			personId: slot.personId,
			device: slot.device,
			seenAt: slot.seenAt,
			presence: { ...slot.presence, today: { ...slot.presence.today } },
		}
		const priv = mePersonId ? slot.private?.[mePersonId] : undefined
		if (priv) member.private = { ...priv }
		members.push(member)
	}
	return { v: 1, relayNow: relayNowMs, members }
}

// ---- E2E v2 (design 2026-12-23): envelope-only validation, ciphertext mailbox ----
// The relay is content-blind in v2: no field validation, no per-me filtering,
// no understanding of the payload. It stores opaque ciphertext per slot and
// hands every slot's payload to every room member; decryption and the per-pair
// opt-in live in the clients (single room key, user-approved trust model).

/** base64url payload char cap — 64KB body minus envelope JSON overhead */
export const RELAY_MAX_PAYLOAD_CHARS = 60000

const PAYLOAD_CHARSET = /^[A-Za-z0-9_-]+$/

/**
 * Validate ONLY the routing envelope of a v2 POST. Mirrors v1's id/personId/
 * device rules; the payload must be a non-empty base64url string within the
 * cap. Anything else is a broken or hostile client → 400. Content is never
 * inspected — that is the whole point of v2.
 */
export function validatePresenceMessageV2(raw) {
	if (!isPlainObject(raw)) return bad()
	if (raw.v !== 2) return bad()
	if (typeof raw.id !== 'string' || raw.id.length < 3 || raw.id.length > SLOT_ID_MAX) return bad()
	if (typeof raw.personId !== 'string' || raw.personId.length < 1 || raw.personId.length > PERSON_ID_MAX) return bad()
	if (!raw.id.startsWith(`${raw.personId}.`)) return bad()
	if (!DEVICES.has(raw.device)) return bad()
	if (typeof raw.payload !== 'string' || raw.payload.length === 0 || raw.payload.length > RELAY_MAX_PAYLOAD_CHARS) return bad()
	if (!PAYLOAD_CHARSET.test(raw.payload)) return bad()
	return { ok: true, message: { v: 2, id: raw.id, personId: raw.personId, device: raw.device, payload: raw.payload } }
}

/** insert or replace one v2 slot — same Map and seenAt shape as v1, so eviction is shared.
 *  seatId (room-ux spec §6.2) rides the slot so kick/revoke can delete it and GET surfaces it. */
export function upsertSlotV2(room, message, seenAt, seatId) {
	room.set(message.id, {
		id: message.id,
		personId: message.personId,
		device: message.device,
		seenAt,
		seatId,
		payload: message.payload,
	})
}

/** render the v2 room: ciphertext verbatim to everyone, no me parameter exists; seatId is pseudonymous metadata */
export function renderRoomV2(room, relayNowMs) {
	const members = []
	for (const slot of room.values()) {
		members.push({ id: slot.id, personId: slot.personId, device: slot.device, seenAt: slot.seenAt, seatId: slot.seatId, payload: slot.payload })
	}
	return { v: 2, relayNow: relayNowMs, members }
}

/** drop every slot bound to one identity (kick) — returns how many were dropped */
export function deleteSlotsByPersonId(room, personId) {
	let dropped = 0
	for (const [slotId, slot] of room) {
		if (slot.personId === personId) {
			room.delete(slotId)
			dropped++
		}
	}
	return dropped
}

/** drop every slot held by one seat (revoke) — returns how many were dropped */
export function deleteSlotsBySeatId(room, seatId) {
	let dropped = 0
	for (const [slotId, slot] of room) {
		if (slot.seatId === seatId) {
			room.delete(slotId)
			dropped++
		}
	}
	return dropped
}
