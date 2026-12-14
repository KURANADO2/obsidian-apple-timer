import { describe, expect, test } from 'vitest'
import type { TimerSnapshot } from '../src/types'

describe('toolchain smoke', () => {
	test('vitest resolves TS imports and shared types are usable', () => {
		const snapshot: TimerSnapshot = {
			phase: 'idle',
			running: false,
			endsAtMs: null,
			remainingMs: null,
			startedAtMs: null,
			cycleIndex: 0,
			cycleFallen: 0,
			title: '',
			anchor: null,
			interruptions: 0,
		}
		expect(snapshot.phase).toBe('idle')
	})
})
