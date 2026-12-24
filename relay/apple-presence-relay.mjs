#!/usr/bin/env node
/**
 * apple-presence-relay.mjs — self-hosted presence relay for Apple Timer.
 *
 * Thin `node:http` shell around relay-core.mjs (all logic lives there and is
 * unit-tested). Zero npm dependencies. Encrypted-only (room-ux design 2026-12-24):
 * the v1 plaintext protocol and RELAY_MODE are gone. Presence state is pure memory
 * (restarting empties the room, clients rebuild within one poll); the seat roster
 * persists to a small file so kicked members do not resurrect on restart.
 *
 * Usage:
 *   node apple-presence-relay.mjs --gen-token      print a fresh 256-bit token
 *   RELAY_TOKEN=<room> RELAY_OWNER_TOKEN=<owner> node apple-presence-relay.mjs
 *
 * Env:
 *   RELAY_TOKEN        required — room token (Bearer on presence/room paths)
 *   RELAY_OWNER_TOKEN  required — owner token (Bearer on admin paths; signs seat tickets)
 *   RELAY_PORT         default 8787 (0 = OS-assigned, printed on the ready line)
 *   HOST               default 0.0.0.0
 *   RELAY_SLOT_TTL_MS  default 86400000 (24h) — member-slot eviction age
 *   RELAY_STATE_FILE   default /var/lib/apple-presence-relay/seats.json — seat roster
 *   RELAY_LOG          default off — '1' logs one line per request to stdout
 *
 * Privacy/security model: see relay/README.md. Unauthenticated or unknown
 * requests always get an empty 404 — the relay never admits it exists. Credential
 * failures on authenticated room requests get a 403: revoked carries a body
 * marker, everything else is an empty 403 (silence discipline).
 */
import http from 'node:http'
import { randomBytes } from 'node:crypto'
import {
	RELAY_MAX_BODY_BYTES,
	SeatRegistry,
	deleteSlotsByPersonId,
	deleteSlotsBySeatId,
	evictStaleSlots,
	renderRoomV2,
	timingSafeEqualStr,
	upsertSlotV2,
	validatePresenceMessageV2,
} from './relay-core.mjs'
import { fileSeatStore } from './seat-store.mjs'

const USAGE = `apple-presence-relay — self-hosted presence relay for Apple Timer (encrypted-only)

  node apple-presence-relay.mjs --gen-token        print a fresh 256-bit token
  RELAY_TOKEN=<room> RELAY_OWNER_TOKEN=<owner> node apple-presence-relay.mjs

Env: RELAY_TOKEN + RELAY_OWNER_TOKEN (required), RELAY_PORT (8787), HOST (0.0.0.0),
     RELAY_SLOT_TTL_MS (86400000), RELAY_STATE_FILE, RELAY_LOG ('1' = per-request log)
See relay/README.md for deployment and the security model.`

if (process.argv.includes('--gen-token')) {
	console.log(randomBytes(32).toString('hex'))
	process.exit(0)
}
if (process.argv.includes('--help')) {
	console.log(USAGE)
	process.exit(0)
}

const TOKEN = process.env.RELAY_TOKEN
const OWNER_TOKEN = process.env.RELAY_OWNER_TOKEN
if (!TOKEN || !OWNER_TOKEN) {
	console.error('RELAY_TOKEN and RELAY_OWNER_TOKEN are both required — refusing to start.')
	console.error('Generate them with: node apple-presence-relay.mjs --gen-token (run twice)')
	process.exit(1)
}

const PORT = Number(process.env.RELAY_PORT ?? 8787)
const HOST = process.env.HOST ?? '0.0.0.0'
const SLOT_TTL_MS = Number(process.env.RELAY_SLOT_TTL_MS ?? 86_400_000)
const STATE_FILE = process.env.RELAY_STATE_FILE ?? '/var/lib/apple-presence-relay/seats.json'
const LOG = process.env.RELAY_LOG === '1'

/** seat roster: small-file persistence, loaded once at startup (room-ux spec §6.3) */
const registry = new SeatRegistry(fileSeatStore(STATE_FILE))
/** presence state: Map<slotId, Slot>, pure memory, dies with the process */
const room = new Map()

function deny(res) {
	res.writeHead(404, { 'Content-Length': '0' })
	res.end()
}
function emptyStatus(res, status) {
	res.writeHead(status, { 'Content-Length': '0' })
	res.end()
}
function sendJson(res, status, obj) {
	const body = JSON.stringify(obj)
	res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) })
	res.end(body)
}
/** 403 split (room-ux spec §6.2, kick model B): revoked carries a marker; other credential failures stay empty.
 *  The marker rides BOTH the JSON body (fetch clients) and an X-Seat-Error header — Obsidian's
 *  requestUrl throws on non-2xx and exposes headers but not the body, so the plugin reads the header. */
function forbidden(res, error) {
	if (error === 'revoked') {
		const body = JSON.stringify({ error })
		res.writeHead(403, {
			'Content-Type': 'application/json',
			'Content-Length': String(Buffer.byteLength(body)),
			'X-Seat-Error': error,
		})
		res.end(body)
	} else {
		emptyStatus(res, 403)
	}
}

function seatFromHeaders(req) {
	return {
		seatId: req.headers['x-seat-id'],
		seatSecret: req.headers['x-seat-secret'],
		ticket: req.headers['x-seat-ticket'],
	}
}

/** read + JSON-parse a request body with the 64KB cap; calls back with parsed object or null (already responded) */
function readJsonBody(req, res, log, cb) {
	let size = 0
	const chunks = []
	req.on('data', (chunk) => {
		if (res.writableEnded) return
		size += chunk.length
		if (size > RELAY_MAX_BODY_BYTES) {
			log(413)
			res.writeHead(413, { 'Content-Length': '0', Connection: 'close' })
			res.end()
			req.destroy()
			return
		}
		chunks.push(chunk)
	})
	req.on('error', () => { /* client vanished mid-upload */ })
	req.on('end', () => {
		if (res.writableEnded) return
		let parsed
		try {
			parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
		} catch {
			log(400)
			emptyStatus(res, 400)
			return
		}
		cb(parsed)
	})
}

const server = http.createServer((req, res) => {
	let url
	try {
		url = new URL(req.url ?? '/', 'http://relay.local')
	} catch {
		if (LOG) console.log(`${new Date().toISOString()} ${req.method} <unparseable-target> 404`)
		deny(res)
		return
	}
	const log = (status) => {
		if (LOG) console.log(`${new Date().toISOString()} ${req.method} ${url.pathname} ${status}`)
	}

	// path-aware auth: admin paths take the ownerToken, room paths take the roomToken.
	// Wrong/missing token is indistinguishable from an unknown path (empty 404).
	const isAdmin = url.pathname.startsWith('/apple-presence/v2/admin/')
	const expected = isAdmin ? OWNER_TOKEN : TOKEN
	const auth = req.headers.authorization
	if (typeof auth !== 'string' || !auth.startsWith('Bearer ') || !timingSafeEqualStr(auth.slice('Bearer '.length), expected)) {
		log(404)
		deny(res)
		return
	}

	// ---- admin endpoints (ownerToken) ----
	if (isAdmin) {
		if (url.pathname === '/apple-presence/v2/admin/seats' && req.method === 'GET') {
			log(200)
			sendJson(res, 200, registry.list())
			return
		}
		// only kick/revoke are admin POST paths; anything else (e.g. the removed
		// model-A unban) falls through to the silent 404 like an unknown path
		if (req.method === 'POST' && (url.pathname === '/apple-presence/v2/admin/kick' || url.pathname === '/apple-presence/v2/admin/revoke')) {
			readJsonBody(req, res, log, (body) => {
				if (url.pathname === '/apple-presence/v2/admin/kick' && typeof body?.personId === 'string') {
					registry.kick(body.personId)
					deleteSlotsByPersonId(room, body.personId)
					log(200)
					sendJson(res, 200, {})
					return
				}
				if (url.pathname === '/apple-presence/v2/admin/revoke' && typeof body?.seatId === 'string') {
					registry.revokeSeat(body.seatId)
					deleteSlotsBySeatId(room, body.seatId)
					log(200)
					sendJson(res, 200, {})
					return
				}
				log(400)
				emptyStatus(res, 400)
			})
			return
		}
		log(404)
		deny(res)
		return
	}

	// ---- room endpoints (roomToken + seat credential) ----
	if (url.pathname === '/apple-presence/v2/presence' && req.method === 'POST') {
		readJsonBody(req, res, log, (parsed) => {
			const result = validatePresenceMessageV2(parsed)
			if (!result.ok) {
				log(result.status)
				emptyStatus(res, result.status)
				return
			}
			const now = Date.now()
			const verdict = registry.authorize(seatFromHeaders(req), OWNER_TOKEN, now, result.message.personId)
			if (!verdict.ok) {
				log(403)
				forbidden(res, verdict.error)
				return
			}
			upsertSlotV2(room, result.message, now, verdict.seatId)
			log(200)
			sendJson(res, 200, {})
		})
		return
	}

	if (url.pathname === '/apple-presence/v2/room' && req.method === 'GET') {
		const now = Date.now()
		const verdict = registry.authorize(seatFromHeaders(req), OWNER_TOKEN, now)
		if (!verdict.ok) {
			log(403)
			forbidden(res, verdict.error)
			return
		}
		evictStaleSlots(room, now, SLOT_TTL_MS)
		log(200)
		sendJson(res, 200, renderRoomV2(room, now))
		return
	}

	log(404)
	deny(res)
})

server.listen(PORT, HOST, () => {
	const address = server.address()
	const actualPort = typeof address === 'object' && address ? address.port : PORT
	console.log(`apple-presence relay listening on ${HOST}:${actualPort}`)
})