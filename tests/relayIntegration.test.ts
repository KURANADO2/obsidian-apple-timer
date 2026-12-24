import { spawn, type ChildProcess } from 'node:child_process'
import { connect } from 'node:net'
import { statSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHmac, createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

/**
 * Integration tests against a REAL seat-authenticated relay process
 * (room-ux design 2026-12-24 §6.2/§6.4/§8): 404 silence, seat auth matrix,
 * TOFU + personId binding, kick closed loop, 403 revoked/banned vs empty split,
 * admin ownerToken auth, rebuild revocation, polling zero-disk, v1 routes gone.
 */

const RELAY_PATH = fileURLToPath(new URL('../relay/apple-presence-relay.mjs', import.meta.url))
const TOKEN = 'test-room-token'
const OWNER = 'test-owner-token'

const tmpDirs: string[] = []
function tmpState(): string {
	const d = mkdtempSync(join(tmpdir(), 'at-relay-'))
	tmpDirs.push(d)
	return join(d, 'seats.json')
}

let proc: ChildProcess
let base: string
let stateFile: string

function startRelay(env: Record<string, string>): ChildProcess {
	return spawn(process.execPath, [RELAY_PATH], {
		env: { PATH: process.env.PATH ?? '', ...env },
		stdio: ['ignore', 'pipe', 'pipe'],
	})
}

function waitReady(child: ChildProcess, timeoutMs = 5000): Promise<string> {
	return new Promise((resolve, reject) => {
		let buf = ''
		const timer = setTimeout(() => reject(new Error(`relay not ready in ${timeoutMs}ms; stdout: ${buf}`)), timeoutMs)
		child.stdout?.on('data', (chunk) => {
			buf += String(chunk)
			const m = /listening on .+:(\d+)/.exec(buf)
			if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`) }
		})
		child.on('exit', (code) => reject(new Error(`relay exited early, code=${code}, stdout: ${buf}`)))
	})
}

function makeTicket(seatId: string, seatSecret: string, issuedAt: number, owner = OWNER): string {
	const secretHash = createHash('sha256').update(seatSecret).digest('hex')
	const mac = createHmac('sha256', owner).update(`${seatId}|${secretHash}|${issuedAt}`).digest('hex')
	return `${issuedAt}.${mac}`
}

function seatHeaders(seatId: string, seatSecret: string, ticket: string): Record<string, string> {
	return { 'X-Seat-Id': seatId, 'X-Seat-Secret': seatSecret, 'X-Seat-Ticket': ticket }
}
function authHeaders(token = TOKEN): Record<string, string> {
	return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}
function v2Msg(personId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return { v: 2, id: `${personId}.d1`, personId, device: 'desktop', payload: 'AAAAAAAAAAAAAAAAAAAA', ...overrides }
}
function freshSeat(personId: string) {
	const seatId = createHash('sha256').update(personId + Math.random()).digest('hex').slice(0, 16)
	const seatSecret = createHash('sha256').update('secret' + Math.random()).digest('base64url').slice(0, 43)
	return { seatId, seatSecret, ticket: makeTicket(seatId, seatSecret, Date.now()) }
}

async function postPresence(b: string, personId: string, seat: { seatId: string; seatSecret: string; ticket: string }, token = TOKEN) {
	return fetch(`${b}/apple-presence/v2/presence`, {
		method: 'POST',
		headers: { ...authHeaders(token), ...seatHeaders(seat.seatId, seat.seatSecret, seat.ticket) },
		body: JSON.stringify(v2Msg(personId)),
	})
}
async function getRoom(b: string, seat: { seatId: string; seatSecret: string; ticket: string }, token = TOKEN) {
	return fetch(`${b}/apple-presence/v2/room`, { headers: { ...authHeaders(token), ...seatHeaders(seat.seatId, seat.seatSecret, seat.ticket) } })
}
async function admin(b: string, action: string, body: Record<string, unknown> | null, owner = OWNER) {
	const url = `${b}/apple-presence/v2/admin/${action}`
	if (body === null) return fetch(url, { headers: { Authorization: `Bearer ${owner}` } })
	return fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

beforeAll(async () => {
	stateFile = tmpState()
	proc = startRelay({ RELAY_TOKEN: TOKEN, RELAY_OWNER_TOKEN: OWNER, RELAY_PORT: '0', RELAY_STATE_FILE: stateFile })
	base = await waitReady(proc)
})
afterAll(() => {
	proc?.kill()
	for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('404 silence', () => {
	test('unknown path / wrong token / missing auth → empty 404', async () => {
		expect((await fetch(`${base}/nope`, { headers: authHeaders() })).status).toBe(404)
		const wrong = await fetch(`${base}/apple-presence/v2/room`, { headers: authHeaders('wrong') })
		expect(wrong.status).toBe(404)
		expect(await wrong.text()).toBe('')
		expect((await fetch(`${base}/apple-presence/v2/room`)).status).toBe(404)
	})
	test('v1 routes are gone → empty 404 even with a valid token', async () => {
		for (const path of ['/apple-presence/v1/room', '/apple-presence/v1/presence']) {
			const isPost = path.endsWith('presence')
			const res = await fetch(`${base}${path}`, { method: isPost ? 'POST' : 'GET', headers: authHeaders(), ...(isPost ? { body: '{}' } : {}) })
			expect(res.status).toBe(404)
			expect(await res.text()).toBe('')
		}
	})
	test('a raw malformed request line must not kill the relay', async () => {
		const port = Number(new URL(base).port)
		await new Promise<void>((resolve) => {
			const sock = connect(port, '127.0.0.1', () => sock.write('GET http://[invalid HTTP/1.1\r\nHost: x\r\n\r\n'))
			sock.on('close', () => resolve())
			sock.on('error', () => resolve())
			setTimeout(resolve, 500)
		})
		const seat = freshSeat('survivor')
		expect((await postPresence(base, 'survivor', seat)).status).toBe(200)
	})
})

describe('seat auth matrix', () => {
	test('valid seat POST → 200, GET shows the slot with seatId', async () => {
		const seat = freshSeat('alice')
		expect((await postPresence(base, 'alice', seat)).status).toBe(200)
		const room = await (await getRoom(base, seat)).json()
		const m = room.members.find((x: { personId: string }) => x.personId === 'alice')
		expect(m.seatId).toBe(seat.seatId)
		expect(m.payload).toBe('AAAAAAAAAAAAAAAAAAAA')
	})
	test('missing seat headers → empty 403', async () => {
		const res = await fetch(`${base}/apple-presence/v2/room`, { headers: authHeaders() })
		expect(res.status).toBe(403)
		expect(await res.text()).toBe('')
	})
	test('wrong secret → empty 403', async () => {
		const seat = freshSeat('bob')
		await postPresence(base, 'bob', seat)
		const res = await getRoom(base, { ...seat, seatSecret: 'wrong' })
		expect(res.status).toBe(403)
		expect(await res.text()).toBe('')
	})
	test('unknown seat with invalid ticket → empty 403', async () => {
		const seat = freshSeat('carol')
		const bad = { ...seat, ticket: makeTicket(seat.seatId, seat.seatSecret, Date.now(), 'wrong-owner') }
		const res = await postPresence(base, 'carol', bad)
		expect(res.status).toBe(403)
		expect(await res.text()).toBe('')
	})
	test('expired ticket → empty 403', async () => {
		const seat = freshSeat('dave')
		const old = { ...seat, ticket: makeTicket(seat.seatId, seat.seatSecret, Date.now() - 8 * 86400000) }
		expect((await postPresence(base, 'dave', old)).status).toBe(403)
	})
	test('personId binding: same seat cannot broadcast as another identity', async () => {
		const seat = freshSeat('erin')
		await postPresence(base, 'erin', seat)
		const res = await fetch(`${base}/apple-presence/v2/presence`, {
			method: 'POST',
			headers: { ...authHeaders(), ...seatHeaders(seat.seatId, seat.seatSecret, seat.ticket) },
			body: JSON.stringify(v2Msg('erin-imposter')),
		})
		expect(res.status).toBe(403)
		expect(await res.text()).toBe('')
	})
	test('oversized body 413, bad envelope 400, relay keeps serving', async () => {
		const seat = freshSeat('big')
		const big = await fetch(`${base}/apple-presence/v2/presence`, { method: 'POST', headers: { ...authHeaders(), ...seatHeaders(seat.seatId, seat.seatSecret, seat.ticket) }, body: 'x'.repeat(65537) })
		expect(big.status).toBe(413)
		const bad = await fetch(`${base}/apple-presence/v2/presence`, { method: 'POST', headers: { ...authHeaders(), ...seatHeaders(seat.seatId, seat.seatSecret, seat.ticket) }, body: JSON.stringify(v2Msg('big', { payload: 'has+plus' })) })
		expect(bad.status).toBe(400)
		expect((await postPresence(base, 'big', seat)).status).toBe(200)
	})
})

describe('403 X-Seat-Error header mirror (requestUrl exposes headers, not body)', () => {
	test('revoked/banned 403 carries X-Seat-Error; empty 403 does not', async () => {
		const seat = freshSeat('hdr')
		await postPresence(base, 'hdr', seat)
		await admin(base, 'kick', { personId: 'hdr' })
		const revoked = await getRoom(base, seat)
		expect(revoked.status).toBe(403)
		expect(revoked.headers.get('x-seat-error')).toBe('revoked')
		// a fresh unknown seat with a bad ticket → empty 403, no header
		const bad = freshSeat('hdr2')
		const res = await postPresence(base, 'hdr2', { ...bad, ticket: makeTicket(bad.seatId, bad.seatSecret, Date.now(), 'wrong-owner') })
		expect(res.status).toBe(403)
		expect(res.headers.get('x-seat-error')).toBeNull()
	})
})

describe('admin auth (ownerToken, silence on failure)', () => {
	test('roomToken on admin path → empty 404; ownerToken on room path → empty 404', async () => {
		const a = await fetch(`${base}/apple-presence/v2/admin/seats`, { headers: { Authorization: `Bearer ${TOKEN}` } })
		expect(a.status).toBe(404)
		expect(await a.text()).toBe('')
		const seat = freshSeat('frank')
		const r = await fetch(`${base}/apple-presence/v2/room`, { headers: { Authorization: `Bearer ${OWNER}`, ...seatHeaders(seat.seatId, seat.seatSecret, seat.ticket) } })
		expect(r.status).toBe(404)
	})
	test('wrong ownerToken → empty 404', async () => {
		const res = await admin(base, 'seats', null, 'wrong-owner')
		expect(res.status).toBe(404)
	})
	test('admin/seats returns roster + bans', async () => {
		const seat = freshSeat('grace')
		await postPresence(base, 'grace', seat)
		const list = await (await admin(base, 'seats', null)).json()
		expect(list.seats.some((s: { seatId: string }) => s.seatId === seat.seatId)).toBe(true)
		expect(Array.isArray(list.bans)).toBe(true)
	})
})

describe('kick closed loop', () => {
	test('kick revokes + bans + deletes slots; victim 403 revoked; peer unaffected', async () => {
		const a = freshSeat('victim')
		const b = freshSeat('peer')
		await postPresence(base, 'victim', a)
		await postPresence(base, 'peer', b)
		expect((await admin(base, 'kick', { personId: 'victim' })).status).toBe(200)
		// victim GET/POST → 403 revoked (body marker)
		const gv = await getRoom(base, a)
		expect(gv.status).toBe(403)
		expect(await gv.json()).toEqual({ error: 'revoked' })
		const pv = await postPresence(base, 'victim', a)
		expect(pv.status).toBe(403)
		expect(await pv.json()).toEqual({ error: 'revoked' })
		// victim slot gone from peer's view
		const room = await (await getRoom(base, b)).json()
		expect(room.members.some((m: { personId: string }) => m.personId === 'victim')).toBe(false)
		expect(room.members.some((m: { personId: string }) => m.personId === 'peer')).toBe(true)
	})
	test('kicked identity cannot bind a spare seat (banned); self-made seat without ticket rejected', async () => {
		const spare = freshSeat('victim') // new seatId, same personId, valid owner ticket
		const res = await postPresence(base, 'victim', spare)
		expect(res.status).toBe(403)
		expect(await res.json()).toEqual({ error: 'banned' })
		// self-made seat with NO valid ticket → empty 403
		const fake = { seatId: 'ffffffffffffffff', seatSecret: 'selfmade', ticket: '0.00' }
		const r2 = await postPresence(base, 'victim', fake)
		expect(r2.status).toBe(403)
		expect(await r2.text()).toBe('')
	})
	test('kick is idempotent → 200', async () => {
		expect((await admin(base, 'kick', { personId: 'victim' })).status).toBe(200)
	})
	test('unban then a fresh seat can register again', async () => {
		expect((await admin(base, 'unban', { personId: 'victim' })).status).toBe(200)
		const seat = freshSeat('victim')
		expect((await postPresence(base, 'victim', seat)).status).toBe(200)
	})
})

describe('rebuild revocation', () => {
	test('revoking every seat invalidates old invites; owner can still re-invite', async () => {
		const old = freshSeat('rebuild-me')
		await postPresence(base, 'rebuild-me', old)
		const list = await (await admin(base, 'seats', null)).json()
		for (const s of list.seats) {
			if (!s.revoked) expect((await admin(base, 'revoke', { seatId: s.seatId })).status).toBe(200)
		}
		// old seat now revoked
		const res = await postPresence(base, 'rebuild-me', old)
		expect(res.status).toBe(403)
		expect(await res.json()).toEqual({ error: 'revoked' })
		// a brand-new seat signed by the owner still registers (re-invite)
		const fresh = freshSeat('rebuild-me')
		expect((await postPresence(base, 'rebuild-me', fresh)).status).toBe(200)
	})
	test('revoke deletes the seat slot immediately', async () => {
		const s = freshSeat('revoke-slot')
		const watcher = freshSeat('watcher')
		await postPresence(base, 'revoke-slot', s)
		await postPresence(base, 'watcher', watcher)
		await admin(base, 'revoke', { seatId: s.seatId })
		const room = await (await getRoom(base, watcher)).json()
		expect(room.members.some((m: { personId: string }) => m.personId === 'revoke-slot')).toBe(false)
	})
})

describe('polling zero disk', () => {
	test('GET/POST polling does not rewrite the seat file', async () => {
		const seat = freshSeat('poller')
		await postPresence(base, 'poller', seat) // registration writes once
		const before = statSync(stateFile).mtimeMs
		for (let i = 0; i < 5; i++) {
			await getRoom(base, seat)
			await postPresence(base, 'poller', seat)
		}
		await new Promise((r) => setTimeout(r, 20))
		expect(statSync(stateFile).mtimeMs).toBe(before)
	})
})

describe('CLI / startup', () => {
	test('--gen-token prints a 256-bit hex token', async () => {
		const child = spawn(process.execPath, [RELAY_PATH, '--gen-token'], { env: { PATH: process.env.PATH ?? '' } })
		const out = await new Promise<string>((resolve) => {
			let buf = ''
			child.stdout?.on('data', (c) => { buf += String(c) })
			child.on('exit', () => resolve(buf.trim()))
		})
		expect(out).toMatch(/^[0-9a-f]{64}$/)
	})
	test('missing RELAY_TOKEN or RELAY_OWNER_TOKEN refuses to start', async () => {
		const missingCases: Array<Record<string, string>> = [
			{ RELAY_OWNER_TOKEN: OWNER, RELAY_PORT: '0' },
			{ RELAY_TOKEN: TOKEN, RELAY_PORT: '0' },
		]
		for (const env of missingCases) {
			const child = startRelay(env)
			const code = await new Promise<number | null>((resolve) => child.on('exit', resolve))
			expect(code).toBe(1)
		}
	})
})