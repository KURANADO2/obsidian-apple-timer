import { describe, expect, test } from 'vitest'
import { ReplayGuard } from '../src/presence/replayGuard'

describe('ReplayGuard', () => {
	test('first sight accepts; same-boot strict regression rejects', () => {
		const g = new ReplayGuard()
		expect(g.accept('s1', 'bootA', 5)).toBe(true)
		expect(g.accept('s1', 'bootA', 4)).toBe(false)
		expect(g.accept('s1', 'bootA', 6)).toBe(true)
	})
	test('equal seq accepts — the relay re-serves the last slot verbatim (static/background peer must go stale, not vanish)', () => {
		const g = new ReplayGuard()
		expect(g.accept('s1', 'bootA', 5)).toBe(true)
		expect(g.accept('s1', 'bootA', 5)).toBe(true)
		expect(g.accept('s1', 'bootA', 5)).toBe(true)
		// a real regression after the re-serves still rejects
		expect(g.accept('s1', 'bootA', 4)).toBe(false)
	})
	test('new boot accepts and resets the watermark (hot restart)', () => {
		const g = new ReplayGuard()
		expect(g.accept('s1', 'bootA', 999)).toBe(true)
		expect(g.accept('s1', 'bootB', 0)).toBe(true)
		expect(g.accept('s1', 'bootB', 1)).toBe(true)
		// a replayed OLD boot after a new one is still a different boot → accepted
		// as a session change; the bounded cross-session replay boundary is
		// documented in spec §10.6, not enforced here
		expect(g.accept('s1', 'bootA', 0)).toBe(true)
	})
	test('slots are independent', () => {
		const g = new ReplayGuard()
		expect(g.accept('s1', 'bootA', 100)).toBe(true)
		expect(g.accept('s2', 'bootA', 0)).toBe(true)
		expect(g.accept('s2', 'bootA', 1)).toBe(true)
		expect(g.accept('s1', 'bootA', 99)).toBe(false)
	})
	test('rejected replay does not lower the watermark', () => {
		const g = new ReplayGuard()
		g.accept('s1', 'bootA', 10)
		expect(g.accept('s1', 'bootA', 3)).toBe(false)
		expect(g.accept('s1', 'bootA', 11)).toBe(true)
	})
})