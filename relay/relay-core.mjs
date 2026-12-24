/**
 * relay-core.mjs — pure-function core of the self-hosted Apple Timer presence relay.
 *
 * Zero npm dependencies (node:crypto only). Imported directly by vitest
 * (tests/relayCore.test.ts, tests/relaySeats.test.ts) and by the HTTP shell.
 *
 * Encrypted-only (room-ux design 2026-12-24): the v1 plaintext protocol is gone.
 * v2 is envelope-only validation + a ciphertext mailbox; RELAY_MAX_PAYLOAD_CHARS
 * is a relay-side defense cap with no client mirror (clients seal whole payloads).
 * Body limit 64KB. Seat credentials (SeatRegistry, verifyTicket) add a revocable
 * per-person identity layer; ticket construction mirrors src/presence/crypto.ts.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const RELAY_MAX_BODY_BYTES = 65536

const PERSON_ID_MAX = 128
const SLOT_ID_MAX = 256
const DEVICES = new Set(['desktop', 'ios', 'android'])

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
		// a failing disk (full / permission drift / read-only custom path) must NOT take
		// down the room: keep serving from memory and log loudly (room-ux robustness)
		try {
			this.store.save({ seats: [...this.seats.values()], bans: [...this.bans] })
		} catch (e) {
			console.warn(`apple-presence-relay: failed to persist seat roster (${e?.message ?? e}) — continuing in memory; revocations may not survive a restart`)
		}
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
			// TOFU: verify the owner-signed ticket FIRST — a forger without a valid ticket
			// gets an empty 403 and learns nothing (silence discipline); only a holder of a
			// valid invite then discovers a ban. A banned identity cannot register a fresh seat.
			if (!verifyTicket(ownerToken, seatId, seatSecret, ticket, nowMs)) return { ok: false, status: 403 }
			if (hasPerson && this.bans.has(personId)) return { ok: false, status: 403, error: 'banned' }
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

function isPlainObject(v) {
	return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function bad() {
	return { ok: false, status: 400 }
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

/** insert or replace one v2 slot. seatId (room-ux spec §6.2) rides the slot so
 *  kick/revoke can delete it and GET surfaces it as pseudonymous metadata. */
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
