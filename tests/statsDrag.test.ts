import { describe, expect, it } from 'vitest'
import { dragInsertBefore, dragShift, dragVirtualTarget } from '../src/ui/statsDrag'

describe('dragInsertBefore', () => {
	const rects = [{ top: 0, height: 40 }, { top: 40, height: 40 }, { top: 80, height: 60 }]
	it('pointer above a row midpoint inserts before that row; below all appends', () => {
		expect(dragInsertBefore(10, rects)).toBe(0)
		expect(dragInsertBefore(50, rects)).toBe(1)
		expect(dragInsertBefore(70, rects)).toBe(2)
		expect(dragInsertBefore(200, rects)).toBe(3)
	})
	it('variable heights use each row own midpoint', () => {
		expect(dragInsertBefore(100, rects)).toBe(2)
		expect(dragInsertBefore(120, rects)).toBe(3)
	})
})

describe('dragVirtualTarget', () => {
	it('converts insert-before to the post-removal landing index, clamped', () => {
		expect(dragVirtualTarget(0, 4, 5)).toBe(3)
		expect(dragVirtualTarget(4, 0, 5)).toBe(0)
		expect(dragVirtualTarget(2, 2, 5)).toBe(2)
		expect(dragVirtualTarget(0, 0, 5)).toBe(0)
		expect(dragVirtualTarget(4, 5, 5)).toBe(4)
	})
})

describe('dragShift', () => {
	it('rows between source and target shift by the dragged height', () => {
		expect(dragShift(0, 3, 1, 40)).toBe(-40)
		expect(dragShift(0, 3, 3, 40)).toBe(-40)
		expect(dragShift(0, 3, 4, 40)).toBe(0)
		expect(dragShift(0, 3, 0, 40)).toBe(0)
		expect(dragShift(4, 1, 1, 40)).toBe(40)
		expect(dragShift(4, 1, 3, 40)).toBe(40)
		expect(dragShift(4, 1, 0, 40)).toBe(0)
		expect(dragShift(4, 1, 4, 40)).toBe(0)
	})
	it('self drop moves nobody', () => {
		expect(dragShift(2, 2, 1, 40)).toBe(0)
		expect(dragShift(2, 2, 3, 40)).toBe(0)
	})
})