import { describe, expect, test } from 'vitest'
import { broadcastName, shouldBroadcast } from '../src/broadcast'
import type { TimerEventType } from '../src/types'

const ALL: TimerEventType[] = [
	'focus-started', 'focus-completed', 'focus-abandoned',
	'break-started', 'break-completed', 'break-skipped',
	'paused', 'resumed', 'interruption', 'interruption-noted', 'duration-edited',
]

describe('shouldBroadcast', () => {
	test.each(ALL)('%s → true', (t) => {
		expect(shouldBroadcast(t)).toBe(true)
	})
	test('tick is never broadcast (per-second heartbeat, not a state change)', () => {
		expect(shouldBroadcast('tick')).toBe(false)
	})
})

describe('broadcastName', () => {
	test('prefixes the engine event name verbatim', () => {
		expect(broadcastName('focus-completed')).toBe('apple-timer:focus-completed')
		expect(broadcastName('duration-edited')).toBe('apple-timer:duration-edited')
	})
})