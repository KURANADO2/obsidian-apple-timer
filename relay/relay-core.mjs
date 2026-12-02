/**
 * relay-core.mjs — pure-function core of the self-hosted Apple Timer presence relay.
 *
 * Zero npm dependencies (node:crypto only). This file is imported directly by
 * vitest (tests/relayCore.test.ts) and by the HTTP shell (apple-presence-relay.mjs).
 *
 * Shared constants with the plugin client (src/presence/protocol.ts) — keep in sync:
 * name ≤40 both ends; private title/task: client cuts at 80, relay defends at 200;
 * body limit 64KB (tests/relayIntegration.test.ts cross-checks these values).
 */
import { createHash, timingSafeEqual } from 'node:crypto'

export const RELAY_MAX_BODY_BYTES = 65536

const NAME_MAX = 40
const PRIVATE_TEXT_MAX = 200
const PERSON_ID_MAX = 128
const SLOT_ID_MAX = 256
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
