import { spawn, type ChildProcess } from 'node:child_process'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

/**
 * Integration tests against a REAL relay process (design §13.2):
 * 404 silence, per-me private filtering, 413/400 boundaries, TTL eviction,
 * --gen-token, and refusing to start without RELAY_TOKEN.
 */

const RELAY_PATH = fileURLToPath(new URL('../relay/apple-presence-relay.mjs', import.meta.url))
const TOKEN = 'test-token'

let proc: ChildProcess
let base: string

function startRelay(env: Record<string, string>): ChildProcess {
	return spawn(process.execPath, [RELAY_PATH], {
		env: { PATH: process.env.PATH ?? '', ...env },
		stdio: ['ignore', 'pipe', 'pipe'],
	})
}

/** resolve with the base URL once the relay prints its single ready line */
function waitReady(child: ChildProcess, timeoutMs = 5000): Promise<string> {
	return new Promise((resolve, reject) => {
		let buf = ''
		const timer = setTimeout(() => reject(new Error(`relay not ready in ${timeoutMs}ms; stdout so far: ${buf}`)), timeoutMs)
		child.stdout?.on('data', (chunk) => {
			buf += String(chunk)
			const m = /listening on .+:(\d+)/.exec(buf)
			if (m) {
				clearTimeout(timer)
				resolve(`http://127.0.0.1:${m[1]}`)
			}
		})
		child.on('exit', (code) => reject(new Error(`relay exited early, code=${code}, stdout: ${buf}`)))
	})
}

function validMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		v: 1,
		id: 'person1.dev1',
		personId: 'person1',
		device: 'desktop',
		name: 'jing',
		phase: 'focus',
		running: true,
		remainingMs: 754000,
		cycleIndex: 2,
		today: { count: 5, minutes: 125 },
		...overrides,
	}
}

function authHeaders(token = TOKEN): Record<string, string> {
	return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

beforeAll(async () => {
	proc = startRelay({ RELAY_TOKEN: TOKEN, RELAY_PORT: '0' })
	base = await waitReady(proc)
})

afterAll(() => {
	proc?.kill()
})

describe('404 silence (unauthenticated callers learn nothing)', () => {
	test('unknown path with a valid token → 404 empty', async () => {
		const res = await fetch(`${base}/nope`, { headers: authHeaders() })
		expect(res.status).toBe(404)
		expect(await res.text()).toBe('')
	})
	test('wrong method on a known path → 404 empty', async () => {
		const res = await fetch(`${base}/apple-presence/v1/room`, { method: 'POST', headers: authHeaders(), body: '{}' })
		expect(res.status).toBe(404)
		expect(await res.text()).toBe('')
	})
	test('wrong token on a known path → 404 empty', async () => {
		const res = await fetch(`${base}/apple-presence/v1/room`, { headers: authHeaders('wrong-token') })
		expect(res.status).toBe(404)
		expect(await res.text()).toBe('')
	})
	test('missing Authorization header → 404 empty', async () => {
		const res = await fetch(`${base}/apple-presence/v1/room`)
		expect(res.status).toBe(404)
		expect(await res.text()).toBe('')
	})
})

describe('normal flow', () => {
	test('valid POST → 200, then GET shows the slot', async () => {
		const post = await fetch(`${base}/apple-presence/v1/presence`, {
			method: 'POST',
			headers: authHeaders(),
			body: JSON.stringify(validMessage({ id: 'flow.dev1', personId: 'flow' })),
		})
		expect(post.status).toBe(200)

		const get = await fetch(`${base}/apple-presence/v1/room?me=flow`, { headers: authHeaders() })
		expect(get.status).toBe(200)
		const room = await get.json()
		expect(room.v).toBe(1)
		expect(typeof room.relayNow).toBe('number')
		expect(room.relayNow).toBeGreaterThan(0)
		const member = room.members.find((m: { id: string }) => m.id === 'flow.dev1')
		expect(member).toBeTruthy()
		expect(member.presence.phase).toBe('focus')
	})
})

describe('private filtering by ?me=', () => {
	test('me=peer-a → only the peer-a entry, flattened', async () => {
		await fetch(`${base}/apple-presence/v1/presence`, {
			method: 'POST',
			headers: authHeaders(),
			body: JSON.stringify(
				validMessage({
					id: 'priv.dev1',
					personId: 'priv',
					private: { 'peer-a': { title: 'for-a' }, 'peer-b': { title: 'for-b' } },
				})
			),
		})
		const room = await (await fetch(`${base}/apple-presence/v1/room?me=peer-a`, { headers: authHeaders() })).json()
		const member = room.members.find((m: { id: string }) => m.id === 'priv.dev1')
		expect(member.private).toEqual({ title: 'for-a' })
	})
	test('no me → every private stripped', async () => {
		const room = await (await fetch(`${base}/apple-presence/v1/room`, { headers: authHeaders() })).json()
		const member = room.members.find((m: { id: string }) => m.id === 'priv.dev1')
		expect('private' in member).toBe(false)
	})
	test('me=peer-c (impersonation / not addressed) → private stripped', async () => {
		const room = await (await fetch(`${base}/apple-presence/v1/room?me=peer-c`, { headers: authHeaders() })).json()
		const member = room.members.find((m: { id: string }) => m.id === 'priv.dev1')
		expect('private' in member).toBe(false)
	})
	test('recs ride the per-me flattening end to end', async () => {
		const recs = [{ startMs: 5, endMs: 6, durMin: 25, status: 'done', kind: 'focus' }]
		await fetch(`${base}/apple-presence/v1/presence`, {
			method: 'POST',
			headers: authHeaders(),
			body: JSON.stringify(validMessage({ id: 'recs.dev1', personId: 'recs', private: { 'peer-a': { recs } } })),
		})
		const room = await (await fetch(`${base}/apple-presence/v1/room?me=peer-a`, { headers: authHeaders() })).json()
		const member = room.members.find((m: { id: string }) => m.id === 'recs.dev1')
		expect(member.private.recs).toEqual(recs)
	})
	test('oversized me (>128 chars) is treated as absent', async () => {
		const room = await (await fetch(`${base}/apple-presence/v1/room?me=${'x'.repeat(129)}`, { headers: authHeaders() })).json()
		const member = room.members.find((m: { id: string }) => m.id === 'priv.dev1')
		expect('private' in member).toBe(false)
	})
})

describe('request boundaries', () => {
	test('a raw malformed request line (unauthenticated) must not kill the relay', async () => {
		// absolute-form request target with an invalid IPv6 literal makes
		// `new URL(req.url)` throw — the handler used to die with the process
		const port = Number(new URL(base).port)
		const raw = 'GET http://[invalid HTTP/1.1\r\nHost: x\r\n\r\n'
		await new Promise<void>((resolve) => {
			const sock = connect(port, '127.0.0.1', () => {
				sock.write(raw)
			})
			sock.on('close', () => resolve())
			sock.on('error', () => resolve())
			setTimeout(resolve, 500)
		})
		// relay must still serve authenticated traffic afterwards
		const res = await fetch(`${base}/apple-presence/v1/room`, { headers: authHeaders() })
		expect(res.status).toBe(200)
	})
	test('body over 64KB → 413', async () => {
		const huge = validMessage({ id: 'big.dev1', personId: 'big', name: 'n'.repeat(70000) })
		const body = JSON.stringify(huge)
		expect(body.length).toBeGreaterThan(65536)
		const res = await fetch(`${base}/apple-presence/v1/presence`, {
			method: 'POST',
			headers: authHeaders(),
			body,
		})
		expect(res.status).toBe(413)
	})
	test('malformed JSON → 400', async () => {
		const res = await fetch(`${base}/apple-presence/v1/presence`, {
			method: 'POST',
			headers: authHeaders(),
			body: '{bad json',
		})
		expect(res.status).toBe(400)
	})
	test('unknown protocol version → 400', async () => {
		const res = await fetch(`${base}/apple-presence/v1/presence`, {
			method: 'POST',
			headers: authHeaders(),
			body: JSON.stringify(validMessage({ v: 2 })),
		})
		expect(res.status).toBe(400)
	})
})

describe('slot eviction (short-TTL relay instance)', () => {
	test('slot disappears from GET after the TTL passes', async () => {
		const shortProc = startRelay({ RELAY_TOKEN: TOKEN, RELAY_PORT: '0', RELAY_SLOT_TTL_MS: '300' })
		const shortBase = await waitReady(shortProc)
		try {
			await fetch(`${shortBase}/apple-presence/v1/presence`, {
				method: 'POST',
				headers: authHeaders(),
				body: JSON.stringify(validMessage({ id: 'evict.dev1', personId: 'evict' })),
			})
			const before = await (await fetch(`${shortBase}/apple-presence/v1/room?me=evict`, { headers: authHeaders() })).json()
			expect(before.members.some((m: { id: string }) => m.id === 'evict.dev1')).toBe(true)

			await new Promise((r) => setTimeout(r, 450))
			const after = await (await fetch(`${shortBase}/apple-presence/v1/room?me=evict`, { headers: authHeaders() })).json()
			expect(after.members.some((m: { id: string }) => m.id === 'evict.dev1')).toBe(false)
		} finally {
			shortProc.kill()
		}
	})
})

describe('CLI', () => {
	test('--gen-token prints a 256-bit hex token and exits', async () => {
		const child = spawn(process.execPath, [RELAY_PATH, '--gen-token'], {
			env: { PATH: process.env.PATH ?? '' },
		})
		const out = await new Promise<string>((resolve) => {
			let buf = ''
			child.stdout?.on('data', (c) => { buf += String(c) })
			child.on('exit', () => resolve(buf.trim()))
		})
		expect(out).toMatch(/^[0-9a-f]{64}$/)
	})
	test('missing RELAY_TOKEN refuses to start', async () => {
		const child = startRelay({ RELAY_PORT: '0' }) // no RELAY_TOKEN in env
		const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
			let err = ''
			child.stderr?.on('data', (c) => { err += String(c) })
			child.on('exit', (code) => resolve({ code, stderr: err }))
		})
		expect(result.code).toBe(1)
		expect(result.stderr).toContain('RELAY_TOKEN')
	})
})

describe('sync-focus public fields end to end (design 2026-12-18 §7)', () => {
	test('invite/joined/synced ride POST → GET without me (public channel)', async () => {
		const invite = { id: 'sync.dev1-1', startAtMs: Date.now() + 300000, focusMs: 1500000 }
		const post = await fetch(`${base}/apple-presence/v1/presence`, {
			method: 'POST',
			headers: authHeaders(),
			body: JSON.stringify(validMessage({ id: 'sync.dev1', personId: 'sync', invite, joined: 'other-1', synced: 'other-2' })),
		})
		expect(post.status).toBe(200)
		const room = await (await fetch(`${base}/apple-presence/v1/room`, { headers: authHeaders() })).json()
		const member = room.members.find((m: { id: string }) => m.id === 'sync.dev1')
		expect(member.presence.invite).toEqual(invite)
		expect(member.presence.joined).toBe('other-1')
		expect(member.presence.synced).toBe('other-2')
		expect('private' in member).toBe(false)
	})
	test('malformed invite dropped by relay, slot still served (Review Focus 2)', async () => {
		const post = await fetch(`${base}/apple-presence/v1/presence`, {
			method: 'POST',
			headers: authHeaders(),
			body: JSON.stringify(validMessage({ id: 'badinv.dev1', personId: 'badinv', invite: { id: 'x', startAtMs: 1, focusMs: -5 } })),
		})
		expect(post.status).toBe(200)
		const room = await (await fetch(`${base}/apple-presence/v1/room`, { headers: authHeaders() })).json()
		const member = room.members.find((m: { id: string }) => m.id === 'badinv.dev1')
		expect(member).toBeTruthy()
		expect(member.presence.invite).toBeUndefined()
	})
})
