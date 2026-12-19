/**
 * EstimateModal validation (est①, followup 2026-12-15): a huge integer such
 * as 1e21 passes Number.isInteger but serializes as "1e+21", which the est
 * field parser cannot read back — a dead field. The modal must reject values
 * beyond MAX_SAFE_INTEGER (whose decimal string never uses exponential form).
 */
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { EstimateModal } from '../src/ui/estimateModal'
import { Notice } from './obsidian-stub'

function makeModal() {
	const results: (number | null)[] = []
	const modal = new EstimateModal({} as never, null, (n) => { results.push(n) })
	return { modal, results, commit: (raw: string) => (modal as unknown as Record<string, any>).commit(raw) }
}

beforeEach(() => {
	Notice.messages.length = 0
})

describe('EstimateModal.commit validation', () => {
	test('empty input clears the estimate (null)', () => {
		const { results, commit } = makeModal()
		commit('   ')
		expect(results).toEqual([null])
	})

	test('a normal whole number is accepted', () => {
		const { results, commit } = makeModal()
		commit('5')
		expect(results).toEqual([5])
	})

	test('MAX_SAFE_INTEGER is accepted and serializes without exponential notation', () => {
		const { results, commit } = makeModal()
		commit(String(Number.MAX_SAFE_INTEGER))
		expect(results).toEqual([Number.MAX_SAFE_INTEGER])
		expect(String(results[0])).not.toContain('e')
	})

	test('est①: 1e21 is rejected — it would write the dead field "1e+21"', () => {
		const { results, commit } = makeModal()
		commit('1e21')
		expect(results).toEqual([])
		expect(Notice.messages.length).toBe(1)
	})

	test('est①: an integer beyond MAX_SAFE_INTEGER is rejected', () => {
		const { results, commit } = makeModal()
		commit('9007199254740992') // MAX_SAFE_INTEGER + 1
		expect(results).toEqual([])
		expect(Notice.messages.length).toBe(1)
	})

	test('non-integer, zero and negative are rejected', () => {
		for (const bad of ['2.5', '0', '-3', 'abc']) {
			const { results, commit } = makeModal()
			commit(bad)
			expect(results).toEqual([])
		}
	})
})