import { afterEach, describe, expect, test, vi } from 'vitest'
import { SnapshotPersistence } from '../src/main'
import type { TimerSnapshot } from '../src/types'

function snap(over: Partial<TimerSnapshot> = {}): TimerSnapshot {
	return {
		phase: 'focus',
		running: true,
		endsAtMs: 1_000_000,
		remainingMs: null,
		startedAtMs: 0,
		cycleIndex: 0,
		cycleFallen: 0,
		title: 't',
		anchor: null,
		interruptions: 0,
		...over,
	}
}

function setup(initial: TimerSnapshot | null) {
	let current = initial
	const commits: (TimerSnapshot | null)[] = []
	const p = new SnapshotPersistence(
		() => current,
		async (s) => {
			commits.push(s)
		}
	)
	return {
		p,
		commits,
		set: (s: TimerSnapshot | null) => {
			current = s
		},
	}
}

afterEach(() => {
	vi.useRealTimers()
})

// realistic epoch base so `now - lastSaveMs(0)` clears the throttle on first save
const T = 1_700_000_000_000

describe('SnapshotPersistence', () => {
	test('suppresses every write while a restart ruling is pending — the expired snapshot must survive until the user rules (C1)', async () => {
		const { p, commits } = setup(null)
		p.rulingPending = true
		await p.save(false, T)
		await p.save(true, T + 4_000) // even a forced save must not clear the pending snapshot
		expect(commits).toEqual([])
	})

	test('after the ruling resolves, a forced save persists the current state', async () => {
		const { p, commits } = setup(null)
		p.rulingPending = true
		await p.save(false, T)
		p.rulingPending = false
		await p.save(true, T + 4_000)
		expect(commits).toEqual([null])
	})

	test('unchanged state is not rewritten (memoized — no churn on the iCloud-synced vault)', async () => {
		const s = snap()
		const { p, commits } = setup(s)
		await p.save(false, T)
		await p.save(false, T + 5_000)
		expect(commits).toEqual([s])
	})

	test('a change inside the 2s throttle window defers to a trailing write and is never lost', async () => {
		vi.useFakeTimers()
		const { p, commits, set } = setup(snap())
		await p.save(false, T)
		set(snap({ title: 'changed' }))
		await p.save(false, T + 500)
		expect(commits).toHaveLength(1)
		await vi.advanceTimersByTimeAsync(2_100)
		expect(commits).toHaveLength(2)
		expect(commits[1]).toMatchObject({ title: 'changed' })
	})

	test('force bypasses the throttle', async () => {
		const { p, commits, set } = setup(snap())
		await p.save(false, T)
		set(snap({ title: 'x' }))
		await p.save(true, T + 100)
		expect(commits).toHaveLength(2)
	})

	test('dispose cancels a scheduled trailing write', async () => {
		vi.useFakeTimers()
		const { p, commits, set } = setup(snap())
		await p.save(false, T)
		set(snap({ title: 'changed' }))
		await p.save(false, T + 500)
		p.dispose()
		await vi.advanceTimersByTimeAsync(2_100)
		expect(commits).toHaveLength(1)
	})
})
