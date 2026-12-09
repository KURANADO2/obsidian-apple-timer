import { describe, expect, test, vi } from 'vitest'
import type { App } from 'obsidian'
import { SoundPlayer } from '../src/sound/sound'

function makePlayer(): SoundPlayer {
	return new SoundPlayer({} as App)
}

function activeMasterOf(player: SoundPlayer): unknown {
	return (player as unknown as { activeMaster: unknown }).activeMaster
}

function setActiveMaster(player: SoundPlayer, node: unknown): void {
	;(player as unknown as { activeMaster: unknown }).activeMaster = node
}

describe('SoundPlayer.stop', () => {
	test('disconnects the active master so pre-scheduled rounds go silent (review Important 2)', () => {
		const player = makePlayer()
		const disconnect = vi.fn()
		setActiveMaster(player, { disconnect })
		player.stop()
		expect(disconnect).toHaveBeenCalledTimes(1)
		expect(activeMasterOf(player)).toBeNull()
	})
	test('is a safe no-op when nothing is playing', () => {
		expect(() => makePlayer().stop()).not.toThrow()
	})
})
