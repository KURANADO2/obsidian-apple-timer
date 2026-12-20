/**
 * A1 (P4 polish): flush must skip the CM dispatch when the EFFECTIVE badge
 * model is unchanged — dirty propagation widened to any .md edit, so every
 * note save used to rebuild decorations for nothing. readingPass/titlePass
 * are NOT short-circuited: estimate edits and style/switch toggles change
 * rendering without changing BadgeModel.
 *
 * Shell: empty markdown leaves make readingPass/titlePass/syncBodyClass/
 * watchPreviews no-ops; readingPass itself is mocked (vi.hoisted) so the
 * "not short-circuited" test can count calls. flush is private — driven
 * through a cast, same pattern as todayCounter.test.ts.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { BadgeRegistry } from '../src/ui/badgeRegistry'
import { DEFAULT_SETTINGS } from '../src/settings'
import type { Settings } from '../src/settings'
import type { IndexedRecord } from '../src/records/index'
import type { SessionRecord } from '../src/types'

const { readingPassMock } = vi.hoisted(() => ({ readingPassMock: vi.fn(async () => {}) }))
vi.mock('../src/ui/badgeReading', async (importOriginal) => ({
	...(await importOriginal<typeof import('../src/ui/badgeReading')>()),
	readingPass: readingPassMock,
}))

function rec(over: Partial<SessionRecord> = {}): IndexedRecord {
	return {
		kind: 'focus', title: '', startMs: 1_000, endMs: 2_000, durationMinutes: 25,
		status: 'done', interruptions: 0, taskPath: 'A.md', taskBlockId: 'apple-x', author: '',
		sourcePath: 'Apple/2026-12.md', ...over,
	}
}

function makeShell(records: IndexedRecord[]) {
	const settings: Settings = { ...DEFAULT_SETTINGS }
	const getAllRecords = vi.fn(async () => records)
	const reg = new BadgeRegistry({
		app: { workspace: { getLeavesOfType: () => [] } } as never,
		index: { getAllRecords } as never,
		getSettings: () => settings,
	})
	const view = { dispatch: vi.fn() }
	reg.add(view as never)
	return { reg, settings, getAllRecords, view, p: reg as unknown as Record<string, any> }
}

/** add() defers its dispatch via queueMicrotask — let it land before counting */
const tick = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve() }

beforeEach(() => { readingPassMock.mockClear() })

describe('BadgeRegistry.flush dispatch short-circuit (A1)', () => {
	test('unchanged model: second flush dispatches nothing', async () => {
		const { view, p } = makeShell([rec()])
		await tick()
		view.dispatch.mockClear()
		await p.flush()
		expect(view.dispatch).toHaveBeenCalledTimes(1) // first flush seeds the signature
		await p.flush()
		expect(view.dispatch).toHaveBeenCalledTimes(1) // unchanged → skipped
	})

	test('changed model dispatches again', async () => {
		const { view, p, getAllRecords } = makeShell([rec()])
		await tick()
		await p.flush()
		view.dispatch.mockClear()
		getAllRecords.mockResolvedValue([rec(), rec({ startMs: 3_000, endMs: 4_000 })])
		await p.flush()
		expect(view.dispatch).toHaveBeenCalledTimes(1)
	})

	test('toggle flip with unchanged model still dispatches (effective null)', async () => {
		const { view, p, settings } = makeShell([rec()])
		await tick()
		await p.flush()
		view.dispatch.mockClear()
		settings.showTaskApples = false
		await p.flush()
		expect(view.dispatch).toHaveBeenCalledTimes(1)
		expect(view.dispatch.mock.calls[0][0].effects.value).toBeNull()
	})

	test('style flip with unchanged model still dispatches (CM build reads taskAppleStyle)', async () => {
		const { view, p, settings } = makeShell([rec()])
		await tick()
		await p.flush()
		view.dispatch.mockClear()
		settings.taskAppleStyle = 'repeat'
		await p.flush()
		expect(view.dispatch).toHaveBeenCalledTimes(1)
	})

	test('readingPass is NOT short-circuited', async () => {
		const { p } = makeShell([rec()])
		await tick()
		await p.flush()
		await p.flush()
		expect(readingPassMock).toHaveBeenCalledTimes(2)
	})
})