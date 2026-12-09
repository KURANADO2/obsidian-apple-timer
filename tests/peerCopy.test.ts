import { describe, expect, test } from 'vitest'
import { WINDOW_MS } from '../src/presence/protocol'
import type { SettledRecordWire } from '../src/presence/protocol'
import { copyKey, executePlan, planCopies, pruneCopiedKeys, type CopyCandidate, type CopyPlanInput } from '../src/presence/peerCopy'

function wire(over: Partial<SettledRecordWire> = {}): SettledRecordWire {
	return { startMs: 1000, endMs: 2000, durMin: 25, status: 'done', kind: 'focus', ...over }
}

function cand(over: Partial<CopyCandidate> = {}): CopyCandidate {
	return { personId: 'p1', name: 'xiaoming', ageMs: 0, recs: [wire()], ...over }
}

function input(over: Partial<CopyPlanInput> = {}): CopyPlanInput {
	return {
		candidates: [cand()],
		copyPeerLogFrom: { p1: true },
		loggingEnabled: true,
		windowMs: WINDOW_MS,
		copiedKeys: [],
		...over,
	}
}

describe('planCopies gates (design §5.4)', () => {
	test('mutual opt-in copies the record with the display-name author fallback', () => {
		const plan = planCopies(input())
		expect(plan.records).toEqual([
			{
				kind: 'focus',
				title: '',
				startMs: 1000,
				endMs: 2000,
				durationMinutes: 25,
				status: 'done',
				interruptions: 0,
				taskPath: null,
				taskBlockId: null,
				author: 'xiaoming',
			},
		])
		expect(plan.newKeys).toEqual([copyKey('p1', 1000, 'focus')])
	})

	test('peer not checked in copyPeerLogFrom → nothing', () => {
		const plan = planCopies(input({ copyPeerLogFrom: {} }))
		expect(plan.records).toEqual([])
		expect(plan.newKeys).toEqual([])
	})

	test('slot older than the window → nothing; exactly at the window → copied', () => {
		expect(planCopies(input({ candidates: [cand({ ageMs: WINDOW_MS + 1 })] })).records).toEqual([])
		expect(planCopies(input({ candidates: [cand({ ageMs: WINDOW_MS })] })).records).toHaveLength(1)
	})

	test('logging off → nothing and no dedup keys burned', () => {
		const plan = planCopies(input({ loggingEnabled: false }))
		expect(plan.records).toEqual([])
		expect(plan.newKeys).toEqual([])
	})

	test('already-copied key → skipped without re-emitting', () => {
		const plan = planCopies(input({ copiedKeys: [copyKey('p1', 1000, 'focus')] }))
		expect(plan.records).toEqual([])
		expect(plan.newKeys).toEqual([])
	})

	test('rec.author wins over the display name when present', () => {
		const plan = planCopies(input({ candidates: [cand({ recs: [wire({ author: 'ming-log' })] })] }))
		expect(plan.records[0].author).toBe('ming-log')
	})

	test('break records copy with their own kind and key', () => {
		const plan = planCopies(input({ candidates: [cand({ recs: [wire({ kind: 'break', durMin: 5 })] })] }))
		expect(plan.records[0]).toMatchObject({ kind: 'break', durationMinutes: 5 })
		expect(plan.newKeys).toEqual([copyKey('p1', 1000, 'break')])
	})
})

describe('planCopies sanitization (design §5.4.7)', () => {
	test('hostile author cannot forge row structure', () => {
		const plan = planCopies(input({ candidates: [cand({ recs: [wire({ author: 'x) (status:: done' })] })] }))
		expect(plan.records[0].author).toBe('x） （status:  done')
	})

	test('hostile title is sanitized and flattened to one line', () => {
		const plan = planCopies(input({ candidates: [cand({ recs: [wire({ title: 'a::b (c)\nd' })] })] }))
		expect(plan.records[0].title).toBe('a: b （c） d')
	})
})

describe('executeCopyPlan key timing (design §5.4.3, review fix)', () => {
	function keysBox(initial: string[] = []) {
		const box: { v: string[]; get(): string[]; set(v: string[]): void } = {
			v: initial,
			get() {
				return box.v
			},
			set(v) {
				box.v = v
			},
		}
		return box
	}

	test('keys are claimed synchronously before any write resolves — an overlapping re-plan sees them', async () => {
		const plan = planCopies(input())
		const box = keysBox()
		let releaseWrite!: () => void
		const writeGate = new Promise<void>((r) => {
			releaseWrite = r
		})
		const writes: string[] = []
		const running = executePlan(plan, box, {
			write: async (r) => {
				writes.push(String(r.startMs))
				await writeGate
			},
			onWriteFail: () => {},
		})
		// while the first write is still in flight, a second planCopies over the
		// SAME candidate must see the claimed keys and produce nothing
		expect(planCopies(input({ copiedKeys: box.get() })).records).toEqual([])
		releaseWrite()
		await running
		expect(writes).toEqual(['1000'])
		expect(box.v).toEqual([copyKey('p1', 1000, 'focus')])
	})

	test('a failed write releases its key so the record can retry within the window', async () => {
		const plan = planCopies(input())
		const box = keysBox()
		await executePlan(plan, box, {
			write: async () => {
				throw new Error('vault locked')
			},
			onWriteFail: () => {},
		})
		expect(box.v).toEqual([])
		// the record is plannable again (window permitting)
		expect(planCopies(input({ copiedKeys: box.get() })).records).toHaveLength(1)
	})
})

describe('pruneCopiedKeys', () => {
	const NOW = 2_000_000_000_000

	test('drops keys whose embedded startMs is older than 7 days', () => {
		const old = copyKey('p', NOW - 8 * 86_400_000, 'focus')
		const fresh = copyKey('p', NOW - 86_400_000, 'focus')
		expect(pruneCopiedKeys([old, fresh], NOW)).toEqual([fresh])
	})

	test('caps at 500 keeping the newest', () => {
		const keys = Array.from({ length: 520 }, (_, i) => copyKey('p', NOW - i * 1000, 'focus'))
		const pruned = pruneCopiedKeys(keys, NOW)
		expect(pruned).toHaveLength(500)
		expect(pruned[0]).toBe(keys[0])
	})
})
