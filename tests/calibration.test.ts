import { describe, expect, test } from 'vitest'
import { buildCalibrationModel, CALIBRATION_THRESHOLD } from '../src/records/calibration'
import type { TaskFact } from '../src/records/taskFacts'
import type { SessionRecord } from '../src/types'

const row = (over: Partial<SessionRecord> = {}): SessionRecord => ({
	kind: 'focus', title: '', startMs: 0, endMs: 0, durationMinutes: 25,
	status: 'done', interruptions: 0, taskPath: null, taskBlockId: null, author: '', ...over,
})

const fact = (over: Partial<TaskFact> = {}): TaskFact => ({
	path: 'A.md', blockId: 'apple-a', est: 2, checked: true, ...over,
})

/** n own done focus sessions anchored to one task */
const sessions = (n: number, blockId = 'apple-a', path = 'A.md', over: Partial<SessionRecord> = {}): SessionRecord[] =>
	Array.from({ length: n }, () => row({ taskPath: path, taskBlockId: blockId, ...over }))

describe('buildCalibrationModel', () => {
	test('threshold constant is 20', () => {
		expect(CALIBRATION_THRESHOLD).toBe(20)
	})

	test('unchecked facts stay out of the sample', () => {
		const facts = [fact(), fact({ blockId: 'apple-b', est: 5, checked: false })]
		const m = buildCalibrationModel(sessions(20), facts, 'me')
		expect(m.taskCount).toBe(1)
		expect(m.totalEst).toBe(2)
		expect(m.totalActual).toBe(20)
	})

	test('peer, abandoned and break rows never count as actual', () => {
		const records = [
			...sessions(20),
			...sessions(5, 'apple-a', 'A.md', { author: 'someone-else' }),
			...sessions(3, 'apple-a', 'A.md', { status: 'abandoned' }),
			...sessions(2, 'apple-a', 'A.md', { kind: 'break' }),
		]
		const m = buildCalibrationModel(records, [fact()], 'me')
		expect(m.totalActual).toBe(20)
		expect(m.ready).toBe(true)
	})

	test('19 actual sessions → progress with 1 to go', () => {
		const m = buildCalibrationModel(sessions(19), [fact()], 'me')
		expect(m.ready).toBe(false)
		expect(m.remaining).toBe(1)
		expect(m.headline).toBe('Calibration needs 20 tracked sessions on checked, estimated tasks — 1 to go')
	})

	test('20 actual sessions → ready, remaining 0', () => {
		const m = buildCalibrationModel(sessions(20), [fact()], 'me')
		expect(m.ready).toBe(true)
		expect(m.remaining).toBe(0)
	})

	test('optimistic headline shows the ratio itself', () => {
		// 8 tasks, est total 20, actual total 32 → 1.6×
		const ests = [3, 3, 3, 3, 2, 2, 2, 2]
		const facts = ests.map((est, i) => fact({ blockId: `apple-${i}`, est }))
		const records = facts.flatMap((f) => sessions(4, f.blockId))
		const m = buildCalibrationModel(records, facts, 'me')
		expect(m.totalEst).toBe(20)
		expect(m.totalActual).toBe(32)
		expect(m.headline).toBe('Your estimates run 1.6× optimistic — tasks take about 1.6× the apples you plan')
		expect(m.detail).toBe('8 tasks · estimated 20 🍎 · actual 32 🍎')
	})

	test('conservative headline shows the reciprocal, rounded after inversion', () => {
		// est 267, actual 200 → ratio 0.749… → reciprocal 1.335 → 1.3 (not 1.4)
		const m = buildCalibrationModel(sessions(200), [fact({ est: 267 })], 'me')
		expect(m.headline).toBe('Your estimates run 1.3× conservative — you plan about 1.3× the apples tasks take')
	})

	test('ratio rounding to 1.0 → well calibrated', () => {
		// est 21, actual 20 → 0.952 rounds to 1.0
		const m = buildCalibrationModel(sessions(20), [fact({ est: 21 })], 'me')
		expect(m.headline).toBe('Your estimates are well calibrated — planned and actual apples match')
	})

	test('integer ratios display with one decimal', () => {
		const m = buildCalibrationModel(sessions(30), [fact({ est: 10 })], 'me')
		expect(m.headline).toBe('Your estimates run 3.0× optimistic — tasks take about 3.0× the apples you plan')
	})

	test('no facts → empty state', () => {
		const m = buildCalibrationModel([], [], 'me')
		expect(m.empty).toBe(true)
		expect(m.headline).toBe('No estimated tasks yet — right-click a task and pick an estimate')
		expect(m.detail).toBe('')
	})

	test('sample with zero actual → full 20 to go, not empty', () => {
		const m = buildCalibrationModel([], [fact({ est: 5 })], 'me')
		expect(m.empty).toBe(false)
		expect(m.ready).toBe(false)
		expect(m.remaining).toBe(20)
		expect(m.taskCount).toBe(1)
		expect(m.totalEst).toBe(5)
		expect(m.totalActual).toBe(0)
		expect(m.headline).toBe('Calibration needs 20 tracked sessions on checked, estimated tasks — 20 to go')
	})

	test('single-task detail uses the singular', () => {
		const m = buildCalibrationModel(sessions(20), [fact({ est: 2 })], 'me')
		expect(m.detail).toBe('1 task · estimated 2 🍎 · actual 20 🍎')
	})

	test('unchecked-only facts → empty state too', () => {
		const m = buildCalibrationModel(sessions(20), [fact({ checked: false })], 'me')
		expect(m.empty).toBe(true)
	})
})