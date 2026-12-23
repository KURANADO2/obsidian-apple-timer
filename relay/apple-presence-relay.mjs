#!/usr/bin/env node
/**
 * apple-presence-relay.mjs — self-hosted presence relay for Apple Timer.
 *
 * Thin `node:http` shell around relay-core.mjs (all logic lives there and is
 * unit-tested). Zero npm dependencies, zero disk writes, memory-only state —
 * restarting the relay empties the room and clients rebuild it within one poll.
 *
 * Usage:
 *   node apple-presence-relay.mjs --gen-token      print a fresh 256-bit room token
 *   RELAY_TOKEN=<token> node apple-presence-relay.mjs
 *
 * Env:
 *   RELAY_TOKEN        required — room token; the process refuses to start without it
 *   RELAY_PORT         default 8787 (0 = OS-assigned, printed on the ready line)
 *   HOST               default 0.0.0.0 — bind a tailscale/lan IP for a smaller surface
 *   RELAY_SLOT_TTL_MS  default 86400000 (24h) — member-slot eviction age
 *   RELAY_LOG          default off — '1' logs one line per request to stdout
 *   RELAY_MODE         'plaintext' (default) | 'encrypted' — one room, one mode;
 *                      wrong-version requests get a loud empty 400 (E2E design §6.3)
 *
 * Privacy/security model: see relay/README.md. Unauthenticated or unknown
 * requests always get an empty 404 — the relay never admits it exists.
 */
import http from 'node:http'
import { randomBytes } from 'node:crypto'
import {
	RELAY_MAX_BODY_BYTES,
	evictStaleSlots,
	renderRoom,
	renderRoomV2,
	timingSafeEqualStr,
	upsertSlot,
	upsertSlotV2,
	validatePresenceMessage,
	validatePresenceMessageV2,
} from './relay-core.mjs'

const USAGE = `apple-presence-relay — self-hosted presence relay for Apple Timer

  node apple-presence-relay.mjs --gen-token        print a fresh 256-bit room token
  RELAY_TOKEN=<token> node apple-presence-relay.mjs

Env: RELAY_TOKEN (required), RELAY_PORT (8787), HOST (0.0.0.0),
     RELAY_SLOT_TTL_MS (86400000), RELAY_LOG ('1' = one stdout line per request)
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
if (!TOKEN) {
	console.error('RELAY_TOKEN is required — refusing to start a wide-open room.')
	console.error('Generate one with: node apple-presence-relay.mjs --gen-token')
	process.exit(1)
}

const PORT = Number(process.env.RELAY_PORT ?? 8787)
const HOST = process.env.HOST ?? '0.0.0.0'
const SLOT_TTL_MS = Number(process.env.RELAY_SLOT_TTL_MS ?? 86_400_000)
const LOG = process.env.RELAY_LOG === '1'
const ME_PARAM_MAX = 128

// Room mode (design 2026-12-23 §6.3): one process = one room = one mode.
// Deterministic env choice, never first-writer-locks: after a restart a
// lagging old client could otherwise flip the room back to plaintext and
// lock out upgraded members. Version mismatch is a LOUD 400 (auth already
// passed), distinct from the empty 404 silence for unauthenticated callers.
const MODE = process.env.RELAY_MODE ?? 'plaintext'
if (MODE !== 'plaintext' && MODE !== 'encrypted') {
	console.error(`RELAY_MODE must be 'plaintext' or 'encrypted' (got '${MODE}') — refusing to start.`)
	process.exit(1)
}

/** the only state: Map<slotId, Slot>, pure memory, dies with the process */
const room = new Map()

function deny(res) {
	// 404 silence: no body, no headers beyond the minimum — port scanners and
	// wrong-token clients learn nothing, not even that a service is here
	res.writeHead(404, { 'Content-Length': '0' })
	res.end()
}

function sendJson(res, status, obj) {
	const body = JSON.stringify(obj)
	res.writeHead(status, {
		'Content-Type': 'application/json',
		'Content-Length': String(Buffer.byteLength(body)),
	})
	res.end(body)
}

const server = http.createServer((req, res) => {
	let url
	try {
		url = new URL(req.url ?? '/', 'http://relay.local')
	} catch {
		// a malformed request target (e.g. absolute-form with a broken IPv6
		// literal) must not take the process down: same silence as everything
		// else unauthorized, and the relay keeps serving the room
		if (LOG) console.log(`${new Date().toISOString()} ${req.method} <unparseable-target> 404`)
		deny(res)
		return
	}
	const log = (status) => {
		if (LOG) console.log(`${new Date().toISOString()} ${req.method} ${url.pathname} ${status}`)
	}

	// auth first: wrong or missing token is indistinguishable from unknown path
	const auth = req.headers.authorization
	if (
		typeof auth !== 'string'
		|| !auth.startsWith('Bearer ')
		|| !timingSafeEqualStr(auth.slice('Bearer '.length), TOKEN)
	) {
		log(404)
		deny(res)
		return
	}

	if (url.pathname === '/apple-presence/v1/presence' && req.method === 'POST') {
		if (MODE !== 'plaintext') {
			log(400)
			res.writeHead(400, { 'Content-Length': '0' })
			res.end()
			return
		}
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
		req.on('error', () => { /* client vanished mid-upload — nothing to clean up */ })
		req.on('end', () => {
			if (res.writableEnded) return
			let parsed
			try {
				parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
			} catch {
				log(400)
				res.writeHead(400, { 'Content-Length': '0' })
				res.end()
				return
			}
			const result = validatePresenceMessage(parsed)
			if (!result.ok) {
				log(result.status)
				res.writeHead(result.status, { 'Content-Length': '0' })
				res.end()
				return
			}
			upsertSlot(room, result.message, Date.now())
			log(200)
			sendJson(res, 200, {})
		})
		return
	}

	if (url.pathname === '/apple-presence/v1/room' && req.method === 'GET') {
		if (MODE !== 'plaintext') {
			log(400)
			res.writeHead(400, { 'Content-Length': '0' })
			res.end()
			return
		}
		const now = Date.now()
		evictStaleSlots(room, now, SLOT_TTL_MS)
		const rawMe = url.searchParams.get('me')
		// absent or oversized `me` → null → every private entry is stripped
		const me = rawMe !== null && rawMe.length >= 1 && rawMe.length <= ME_PARAM_MAX ? rawMe : null
		log(200)
		sendJson(res, 200, renderRoom(room, now, me))
		return
	}

	// ---- v2 (E2E): ciphertext mailbox, no me param, content-blind ----

	if (url.pathname === '/apple-presence/v2/presence' && req.method === 'POST') {
		if (MODE !== 'encrypted') {
			log(400)
			res.writeHead(400, { 'Content-Length': '0' })
			res.end()
			return
		}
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
		req.on('error', () => { /* client vanished mid-upload — nothing to clean up */ })
		req.on('end', () => {
			if (res.writableEnded) return
			let parsed
			try {
				parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
			} catch {
				log(400)
				res.writeHead(400, { 'Content-Length': '0' })
				res.end()
				return
			}
			const result = validatePresenceMessageV2(parsed)
			if (!result.ok) {
				log(result.status)
				res.writeHead(result.status, { 'Content-Length': '0' })
				res.end()
				return
			}
			upsertSlotV2(room, result.message, Date.now())
			log(200)
			sendJson(res, 200, {})
		})
		return
	}

	if (url.pathname === '/apple-presence/v2/room' && req.method === 'GET') {
		if (MODE !== 'encrypted') {
			log(400)
			res.writeHead(400, { 'Content-Length': '0' })
			res.end()
			return
		}
		const now = Date.now()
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
