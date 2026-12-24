import { describe, expect, test, vi, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const { fileSeatStore } = await import(fileURLToPath(new URL('../relay/seat-store.mjs', import.meta.url)))

const dirs: string[] = []
function tmpFile(): string {
	const d = mkdtempSync(join(tmpdir(), 'at-seat-'))
	dirs.push(d)
	return join(d, 'seats.json')
}
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
	vi.restoreAllMocks()
})

const seat = { seatId: 'abcd1234abcd1234', secretHash: 'hash', personId: 'alice', revoked: false }

describe('fileSeatStore', () => {
	test('save → load round-trips seats and bans', () => {
		const path = tmpFile()
		const store = fileSeatStore(path)
		store.save({ seats: [seat], bans: ['bob'] })
		expect(store.load()).toEqual({ seats: [seat], bans: ['bob'] })
	})
	test('missing file loads empty state without warning', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const store = fileSeatStore(tmpFile())
		expect(store.load()).toEqual({ seats: [], bans: [] })
		expect(warn).not.toHaveBeenCalled()
	})
	test('corrupt file loads empty state and warns once', () => {
		const path = tmpFile()
		writeFileSync(path, '{not json')
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const store = fileSeatStore(path)
		expect(store.load()).toEqual({ seats: [], bans: [] })
		expect(warn).toHaveBeenCalledTimes(1)
	})
	test('valid JSON with a bad seat element degrades to empty roster + warn (no crash)', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		for (const bad of ['{"seats":[null],"bans":[]}', '{"seats":[{"seatId":123}],"bans":[]}', '{"seats":[{"seatId":"s"}],"bans":[]}']) {
			const path = tmpFile()
			writeFileSync(path, bad)
			expect(fileSeatStore(path).load()).toEqual({ seats: [], bans: [] })
		}
		expect(warn).toHaveBeenCalled()
	})
	test('save is atomic: no leftover temp files in the directory', () => {
		const path = tmpFile()
		const store = fileSeatStore(path)
		store.save({ seats: [seat], bans: [] })
		const dir = join(path, '..')
		expect(readdirSync(dir)).toEqual(['seats.json'])
	})
	test('content redline: unknown seat fields are stripped from the file', () => {
		const path = tmpFile()
		const store = fileSeatStore(path)
		store.save({ seats: [{ ...seat, name: 'Alice', title: 'secret task', seenAt: 123 }], bans: [] })
		const onDisk = JSON.parse(readFileSync(path, 'utf8'))
		expect(onDisk.seats[0]).toEqual({ seatId: seat.seatId, secretHash: 'hash', personId: 'alice', revoked: false })
		expect(readFileSync(path, 'utf8')).not.toContain('secret task')
	})
	test('save creates parent directories recursively', () => {
		const base = mkdtempSync(join(tmpdir(), 'at-seat-'))
		dirs.push(base)
		const path = join(base, 'nested', 'deep', 'seats.json')
		const store = fileSeatStore(path)
		store.save({ seats: [], bans: [] })
		expect(existsSync(path)).toBe(true)
	})
})