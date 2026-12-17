/**
 * Pure mapping from engine events to public workspace broadcasts
 * (start-anywhere spec §5.2). Zero obsidian imports.
 *
 * The event names are an EXTERNAL CONTRACT: subscribers (Templater,
 * dataviewjs, user scripts) bind to `apple-timer:<TimerEventType>` verbatim.
 * Renaming an engine event type breaks them — don't.
 */

import type { TimerEventType } from './types'

/** tick is the per-second heartbeat, not a state change — never broadcast */
export function shouldBroadcast(type: TimerEventType): boolean {
	return type !== 'tick'
}

export function broadcastName(type: TimerEventType): string {
	return `apple-timer:${type}`
}